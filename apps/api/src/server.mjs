// HypeIt public API: capture broker, auth/session handling, Dodo checkout, and
// the server-side export gate.
//
//   POST /captures { url }        -> { id, status: "pending" }   (async; kicks scraper)
//   GET  /captures/:id            -> { id, status, result? , error? }
//   POST /exports { ... }         -> { plan: "pro" } or 401/402
//   GET  /health                  -> { ok: true }
//
// Capture jobs live in-memory (single machine) and self-expire so the map
// can't grow unbounded.

import express from "express";
import cors from "cors";
import { randomUUID } from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import { dbEnabled, migrate, query } from "./db.mjs";
import { upsertUser, createMagicToken, consumeMagicToken, createSession, destroySession, sessionUser, sendMagicLink } from "./auth.mjs";
import { billingEnabled, webhookEnabled, createCheckout, verifyWebhook, applySubscriptionEvent, reconcileByEmail, setSubscription } from "./billing.mjs";

const PORT = process.env.PORT || 3000;
const SCRAPER_URL = process.env.SCRAPER_URL || "http://localhost:8080";
const IS_PROD = process.env.NODE_ENV === "production";
// Comma-separated allow-list; "*" allows all for local dev only.
const WEB_ORIGIN = process.env.WEB_ORIGIN || (IS_PROD ? "https://hypeit-web.fly.dev" : "*");
const ORIGINS = WEB_ORIGIN === "*" ? "*" : WEB_ORIGIN.split(",").map((o) => o.trim());
// Base URL for magic links — first concrete origin, or PUBLIC_WEB_URL override.
const WEB_BASE = process.env.PUBLIC_WEB_URL || (ORIGINS !== "*" ? ORIGINS[0] : "http://localhost:5173");
// Return the magic link in the response (test/dev only — never enable in prod).
const DEV_AUTH = process.env.DEV_AUTH === "true";
const JOB_TTL_MS = 10 * 60 * 1000;
const ALLOW_PRIVATE_CAPTURE = process.env.ALLOW_PRIVATE_CAPTURE === "true";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(securityHeaders);
app.use(cors({
  origin(origin, cb) {
    if (!origin || ORIGINS === "*" || ORIGINS.includes(origin)) return cb(null, true);
    cb(null, false);
  },
}));
// Keep the raw body around so the Dodo webhook route can verify its signature
// (Standard Webhooks signs the exact bytes, not the re-serialized JSON).
app.use(express.json({ limit: "16kb", verify: (req, _res, buf) => { req.rawBody = buf; } }));

// Auth endpoints require Postgres; without DATABASE_URL the surface is disabled.
function requireDb(_req, res, next) {
  if (!dbEnabled) return res.status(503).json({ error: "auth not configured" });
  next();
}

function securityHeaders(_req, res, next) {
  res.set({
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Cross-Origin-Resource-Policy": "same-site",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  next();
}

function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const cur = hits.get(key);
    if (!cur || cur.reset <= now) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    cur.count++;
    if (cur.count > max) return res.status(429).json({ error: "too many requests" });
    next();
  };
}

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
const captureLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });

/** @type {Map<string, {status:string, result?:object, error?:string}>} */
const jobs = new Map();
function expire(id) {
  setTimeout(() => jobs.delete(id), JOB_TTL_MS).unref();
}

app.get("/health", (_req, res) => res.json({ ok: true, jobs: jobs.size, auth: dbEnabled }));

// ---- Auth (magic link, Bearer-token sessions) ----

// Request a sign-in link. Always responds 202 (don't leak whether the email
// exists). devLink is included only when DEV_AUTH is on (test mode, no email).
app.post("/auth/request", authLimiter, requireDb, async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "valid email required" });
  try {
    await upsertUser(email);
    const token = await createMagicToken(email);
    const link = `${WEB_BASE}/studio?token=${token}`;
    await sendMagicLink(email, link);
    res.status(202).json({ ok: true, ...(DEV_AUTH ? { devLink: link } : {}) });
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

// Exchange a magic token for a session token (returned once, stored client-side).
app.post("/auth/verify", authLimiter, requireDb, async (req, res) => {
  const token = String(req.body?.token || "");
  if (!token) return res.status(400).json({ error: "token required" });
  try {
    const email = await consumeMagicToken(token);
    if (!email) return res.status(401).json({ error: "invalid or expired link" });
    const user = await upsertUser(email);
    const sessionToken = await createSession(user.id);
    res.json({ token: sessionToken, email: user.email, plan: "free" });
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

app.post("/auth/logout", requireDb, async (req, res) => {
  const h = req.headers.authorization || "";
  if (h.startsWith("Bearer ")) await destroySession(h.slice(7).trim()).catch(() => {});
  res.json({ ok: true });
});

// Current user + plan. 401 when unauthenticated.
app.get("/me", requireDb, async (req, res) => {
  try {
    const user = await sessionUser(req);
    if (!user) return res.status(401).json({ error: "not signed in" });
    res.json({ email: user.email, plan: user.plan });
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

// ---- Billing (Dodo checkout + webhook) ----

// Start an upgrade: create a Dodo checkout session for the signed-in user.
app.post("/checkout", authLimiter, requireDb, async (req, res) => {
  if (!billingEnabled) return res.status(503).json({ error: "billing not configured" });
  try {
    const user = await sessionUser(req);
    if (!user) return res.status(401).json({ error: "not signed in" });
    if (user.plan === "pro") return res.status(409).json({ error: "already pro" });
    const url = await createCheckout(user, `${WEB_BASE}/studio?upgraded=1`);
    res.json({ url });
  } catch (err) {
    res.status(502).json({ error: String(err.message || err) });
  }
});

// Reconcile the signed-in user against Dodo by email and grant Pro if an active
// subscription exists. Self-heals missed/raced webhooks and direct payment-link
// purchases (which carry no metadata.user_id). Returns the resulting plan.
app.post("/billing/sync", authLimiter, requireDb, async (req, res) => {
  if (!billingEnabled) return res.status(503).json({ error: "billing not configured" });
  try {
    const user = await sessionUser(req);
    if (!user) return res.status(401).json({ error: "not signed in" });
    if (user.plan === "pro") return res.json({ plan: "pro", synced: false });
    const sub = await reconcileByEmail(user.email);
    if (!sub) return res.json({ plan: "free", synced: false });
    await setSubscription(user.id, { status: "active", ...sub });
    res.json({ plan: "pro", synced: true });
  } catch (err) {
    res.status(502).json({ error: String(err.message || err) });
  }
});

// Dodo webhook receiver. Verifies the Standard Webhooks signature against the
// raw body, then syncs subscription state. 400 on bad signature; otherwise 2xx
// so Dodo doesn't retry handled events. User is resolved by metadata.user_id, or
// by customer email when metadata is absent (direct payment-link checkouts).
app.post("/webhooks/dodo", requireDb, async (req, res) => {
  if (!webhookEnabled) return res.status(503).json({ error: "webhook not configured" });
  if (!verifyWebhook(req.rawBody, req.headers)) return res.status(400).json({ error: "bad signature" });
  try {
    const event = req.body;
    if (typeof event?.type === "string" && event.type.startsWith("subscription.")) {
      let userId = event?.data?.metadata?.user_id || null;
      if (!userId) {
        const email = event?.data?.customer?.email;
        if (email) {
          const { rows } = await query(`SELECT id FROM users WHERE lower(email) = lower($1)`, [email]);
          userId = rows[0]?.id || null;
        }
      }
      await applySubscriptionEvent(event, userId);
    }
    res.json({ ok: true });
  } catch (err) {
    console.error("dodo webhook:", err.message || err);
    res.status(500).json({ error: "webhook error" });
  }
});

app.post("/captures", captureLimiter, async (req, res) => {
  const { url } = req.body || {};
  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: "url must be an http(s) URL" });
  }
  let target;
  try { target = new URL(url); } catch { return res.status(400).json({ error: "bad url" }); }
  if (!ALLOW_PRIVATE_CAPTURE && !(await hostIsPublic(target.hostname))) {
    return res.status(400).json({ error: "url must be publicly reachable" });
  }
  const id = randomUUID();
  jobs.set(id, { status: "pending" });
  expire(id);

  // Fire-and-forget; client polls GET /captures/:id.
  (async () => {
    try {
      const r = await fetch(`${SCRAPER_URL}/capture`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
        signal: AbortSignal.timeout(300_000), // queued multi-URL batches (serial scraper, ~55s/job) — 4th URL waits behind 3
      });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || `scraper ${r.status}`);
      jobs.set(id, { status: "done", result: body });
    } catch (err) {
      jobs.set(id, { status: "error", error: String(err.message || err) });
    }
  })();

  res.status(202).json({ id, status: "pending" });
});

app.get("/captures/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: "unknown or expired job" });
  res.json({ id: req.params.id, ...job });
});

// SSRF guard: reject hosts that resolve to private/loopback/link-local ranges.
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || a >= 224 ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  const x = ip.toLowerCase();
  return x === "::1" || x === "::" || x.startsWith("fe80") || x.startsWith("fc") || x.startsWith("fd");
}
async function hostIsPublic(hostname) {
  try {
    const addrs = await dns.lookup(hostname, { all: true });
    return addrs.length > 0 && !addrs.some((a) => isPrivateIp(a.address));
  } catch {
    return false;
  }
}

// Image proxy: fetch a scraped favicon/logo server-side and return it as a
// same-origin data URL so the client canvas isn't tainted (export stays valid).
app.get("/favicon", captureLimiter, async (req, res) => {
  const target = req.query.url;
  if (typeof target !== "string" || !/^https?:\/\//i.test(target)) {
    return res.status(400).json({ error: "url must be an http(s) URL" });
  }
  let u;
  try { u = new URL(target); } catch { return res.status(400).json({ error: "bad url" }); }
  if (!(await hostIsPublic(u.hostname))) return res.status(400).json({ error: "blocked host" });

  try {
    const r = await fetch(target, { signal: AbortSignal.timeout(8000), redirect: "follow" });
    // Re-validate the final URL after any redirects (redirect-based SSRF).
    if (!(await hostIsPublic(new URL(r.url).hostname))) return res.status(400).json({ error: "blocked redirect" });
    const ct = r.headers.get("content-type") || "";
    if (!r.ok || !ct.startsWith("image/")) return res.status(415).json({ error: "not an image" });
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 512 * 1024) return res.status(413).json({ error: "image too large" });
    res.json({ dataUrl: `data:${ct};base64,${buf.toString("base64")}` });
  } catch (err) {
    res.status(502).json({ error: String(err.message || err) });
  }
});

// Export gate. Exporting is Pro-only: free users get preview-only (the client
// watermarks the preview). Sign-in required so the plan is known.
app.post("/exports", requireDb, async (req, res) => {
  try {
    const user = await sessionUser(req);
    if (!user) return res.status(401).json({ error: "sign in to export" });
    if (user.plan !== "pro") return res.status(402).json({ error: "upgrade to Pro to export", plan: "free" });
    res.json({ plan: "pro" });
  } catch (err) {
    res.status(500).json({ error: String(err.message || err) });
  }
});

// Run schema migration on boot (no-op without DATABASE_URL), then listen.
migrate()
  .catch((err) => console.error("migrate failed:", err.message || err))
  .finally(() => app.listen(PORT, () => console.log(`api listening on :${PORT} -> scraper ${SCRAPER_URL} (auth ${dbEnabled ? "on" : "off"})`)));
