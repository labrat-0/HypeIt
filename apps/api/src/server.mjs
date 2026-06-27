// HypeIt local API: capture broker. Takes a public URL, kicks the scraper, and
// hands the result back to the web studio. No auth, no billing, no database —
// everything is unlocked when running locally.
//
//   POST /captures { url }   -> { id, status: "pending" }   (async; kicks scraper)
//   GET  /captures/:id       -> { id, status, result?, error? }
//   GET  /favicon?url=...     -> { dataUrl }                 (same-origin logo proxy)
//   GET  /health             -> { ok: true }
//
// Capture jobs live in-memory (single machine) and self-expire so the map
// can't grow unbounded.

import express from "express";
import cors from "cors";
import { randomUUID } from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";

const PORT = process.env.PORT || 3000;
const SCRAPER_URL = process.env.SCRAPER_URL || "http://localhost:8080";
// Comma-separated allow-list; "*" (the default) allows all — fine for local use.
const WEB_ORIGIN = process.env.WEB_ORIGIN || "*";
const ORIGINS = WEB_ORIGIN === "*" ? "*" : WEB_ORIGIN.split(",").map((o) => o.trim());
const JOB_TTL_MS = 10 * 60 * 1000;
// Local sites resolve to private/loopback IPs; allow capturing them by default
// here (the SSRF guard exists for the hosted, multi-tenant case).
const ALLOW_PRIVATE_CAPTURE = process.env.ALLOW_PRIVATE_CAPTURE === "true";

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
app.use(express.json({ limit: "16kb" }));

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

const captureLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });

/** @type {Map<string, {status:string, result?:object, error?:string}>} */
const jobs = new Map();
function expire(id) {
  setTimeout(() => jobs.delete(id), JOB_TTL_MS).unref();
}

app.get("/health", (_req, res) => res.json({ ok: true, jobs: jobs.size }));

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
        signal: AbortSignal.timeout(300_000), // queued multi-URL batches (serial scraper, ~55s/job)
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
  if (!ALLOW_PRIVATE_CAPTURE && !(await hostIsPublic(u.hostname))) {
    return res.status(400).json({ error: "blocked host" });
  }

  try {
    const r = await fetch(target, { signal: AbortSignal.timeout(8000), redirect: "follow" });
    if (!ALLOW_PRIVATE_CAPTURE && !(await hostIsPublic(new URL(r.url).hostname))) {
      return res.status(400).json({ error: "blocked redirect" });
    }
    const ct = r.headers.get("content-type") || "";
    if (!r.ok || !ct.startsWith("image/")) return res.status(415).json({ error: "not an image" });
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 512 * 1024) return res.status(413).json({ error: "image too large" });
    res.json({ dataUrl: `data:${ct};base64,${buf.toString("base64")}` });
  } catch (err) {
    res.status(502).json({ error: String(err.message || err) });
  }
});

app.listen(PORT, () => console.log(`api listening on :${PORT} -> scraper ${SCRAPER_URL}`));
