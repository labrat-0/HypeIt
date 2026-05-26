// Dodo Payments: hosted-checkout creation + webhook handling. Checkout is one
// POST to the Dodo API; webhooks use the Standard Webhooks signature scheme
// (HMAC-SHA256 over "id.timestamp.body"). We hand-roll verification to avoid a
// dependency — same pattern as auth.mjs's crypto use. Plan is derived at read
// time in auth.sessionUser from status + current_period_end, so here we only
// persist the latest known subscription state.

import { createHmac, timingSafeEqual } from "node:crypto";
import { query } from "./db.mjs";

const DODO_BASE = process.env.DODO_BASE_URL || "https://test.dodopayments.com";
const API_KEY = process.env.DODO_API_KEY;
const PRODUCT_ID = process.env.DODO_PRODUCT_ID;
const WEBHOOK_SECRET = process.env.DODO_WEBHOOK_SECRET;

export const billingEnabled = Boolean(API_KEY && PRODUCT_ID);
export const webhookEnabled = Boolean(WEBHOOK_SECRET);

// Create a hosted checkout session for a user. metadata.user_id lets the webhook
// map the resulting subscription back to our user. Returns the checkout URL.
export async function createCheckout(user, returnUrl) {
  const res = await fetch(`${DODO_BASE}/checkouts`, {
    method: "POST",
    headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      product_cart: [{ product_id: PRODUCT_ID, quantity: 1 }],
      customer: { email: user.email },
      return_url: returnUrl,
      metadata: { user_id: user.id },
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || `dodo ${res.status}`);
  if (!body.checkout_url) throw new Error("no checkout_url in dodo response");
  return body.checkout_url;
}

// Verify a Standard Webhooks signature. Secret is "whsec_<base64>"; the signed
// content is `${id}.${timestamp}.${rawBody}`; the webhook-signature header is a
// space-separated list of "v1,<base64sig>". Rejects timestamps skewed >5 min.
export function verifyWebhook(rawBody, headers) {
  const id = headers["webhook-id"];
  const ts = headers["webhook-timestamp"];
  const sigHeader = headers["webhook-signature"];
  if (!WEBHOOK_SECRET || !id || !ts || !sigHeader) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = Buffer.from(WEBHOOK_SECRET.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${ts}.${rawBody}`).digest("base64");
  const exp = Buffer.from(expected);
  return sigHeader.split(" ").some((part) => {
    const sig = Buffer.from(part.split(",")[1] || "");
    return sig.length === exp.length && timingSafeEqual(sig, exp);
  });
}

const ACTIVE = new Set(["subscription.active", "subscription.renewed"]);
const ENDED = new Set(["subscription.cancelled", "subscription.expired", "subscription.failed"]);

// Upsert the subscriptions row for a user. Single writer used by both the
// webhook and the email-reconcile path.
export async function setSubscription(userId, { status, customerId, subscriptionId, periodEnd }) {
  await query(
    `INSERT INTO subscriptions
       (user_id, status, plan, dodo_customer_id, dodo_subscription_id, current_period_end, updated_at)
     VALUES ($1, $2, 'pro', $3, $4, $5, now())
     ON CONFLICT (user_id) DO UPDATE SET
       status               = EXCLUDED.status,
       dodo_customer_id     = COALESCE(EXCLUDED.dodo_customer_id, subscriptions.dodo_customer_id),
       dodo_subscription_id = COALESCE(EXCLUDED.dodo_subscription_id, subscriptions.dodo_subscription_id),
       current_period_end   = EXCLUDED.current_period_end,
       updated_at           = now()`,
    [userId, status, customerId || null, subscriptionId || null, periodEnd || null]
  );
}

// Sync a subscription webhook to the subscriptions row. userId is resolved by
// the caller (metadata.user_id, or by customer email when metadata is absent —
// direct payment-link checkouts carry no metadata).
export async function applySubscriptionEvent(event, userId) {
  if (!userId) return; // no user mapping — nothing to update
  const data = event?.data || {};

  let status;
  if (ACTIVE.has(event.type)) {
    status = "active";
  } else if (ENDED.has(event.type)) {
    status = "cancelled";
  } else if (event.type === "subscription.on_hold") {
    status = "on_hold";
  } else {
    status = data.status || "none";
  }

  await setSubscription(userId, {
    status,
    customerId: data.customer?.customer_id || data.customer_id || null,
    subscriptionId: data.subscription_id || null,
    periodEnd: data.next_billing_date || null,
  });
}

// Pull-based reconciliation: find an active Dodo subscription for an email and
// return its details, or null. Email is the reliable key — direct payment-link
// purchases never set metadata.user_id, so the webhook alone can't map them.
export async function reconcileByEmail(email) {
  if (!billingEnabled || !email) return null;
  const auth = { headers: { Authorization: `Bearer ${API_KEY}` } };
  const cRes = await fetch(`${DODO_BASE}/customers?email=${encodeURIComponent(email)}`, auth);
  const cBody = await cRes.json().catch(() => ({}));
  if (!cRes.ok) throw new Error(cBody.message || `dodo customers ${cRes.status}`);
  const customers = cBody.items || cBody.data || [];

  for (const c of customers) {
    const cid = c.customer_id;
    if (!cid) continue;
    const sRes = await fetch(`${DODO_BASE}/subscriptions?customer_id=${encodeURIComponent(cid)}`, auth);
    const sBody = await sRes.json().catch(() => ({}));
    if (!sRes.ok) continue;
    const subs = sBody.items || sBody.data || [];
    const active = subs.find((s) => s.status === "active");
    if (active) {
      return {
        customerId: cid,
        subscriptionId: active.subscription_id || null,
        periodEnd: active.next_billing_date || null,
      };
    }
  }
  return null;
}
