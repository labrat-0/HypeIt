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
const PRO_WHITELIST = (process.env.PRO_WHITELIST || "test_@ratbyte.dev").split(",").map(e => e.trim().toLowerCase());

export const billingEnabled = Boolean(API_KEY && PRODUCT_ID);
export const webhookEnabled = Boolean(WEBHOOK_SECRET);

export function isEmailWhitelisted(email) {
  return PRO_WHITELIST.includes(email.trim().toLowerCase());
}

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

// Sync a subscription webhook to the subscriptions row, keyed by metadata.user_id.
// Only allows pro activation for whitelisted emails.
export async function applySubscriptionEvent(event, userEmail) {
  const data = event?.data || {};
  const userId = data.metadata?.user_id;
  if (!userId) return; // not one of ours / no mapping

  let status;
  if (ACTIVE.has(event.type)) {
    // Only activate pro for whitelisted emails; others get cancelled
    status = userEmail && isEmailWhitelisted(userEmail) ? "active" : "cancelled";
  } else if (ENDED.has(event.type)) {
    status = "cancelled";
  } else if (event.type === "subscription.on_hold") {
    status = "on_hold";
  } else {
    status = data.status || "none";
  }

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
    [
      userId,
      status,
      data.customer?.customer_id || data.customer_id || null,
      data.subscription_id || null,
      data.next_billing_date || null,
    ]
  );
}
