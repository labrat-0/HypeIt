// Scraper HTTP service. One endpoint, captures serialized to concurrency=1 so a
// burst can't spawn parallel Chromium tabs and OOM a small Fly machine.
//
// POST /capture { "url": "https://..." }
//   -> { host, ms, brand, shots: { mobile: <dataURL>, desktop: <dataURL> } }
// GET /health -> { ok: true }
//
// No persistence: screenshots are base64'd into the JSON response and never
// touch disk or any datastore.

import express from "express";
import { capture, closeBrowser } from "./capture.mjs";

const PORT = process.env.PORT || 8080;
const MAX_QUEUE = 10; // shed load instead of unbounded backlog

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(securityHeaders);
app.use(rateLimit({ windowMs: 60 * 1000, max: 30 }));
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

// Serialize captures: chain each job onto the previous one's tail.
let tail = Promise.resolve();
let pending = 0;
function enqueue(job) {
  if (pending >= MAX_QUEUE) return Promise.reject(new Error("busy"));
  pending++;
  const run = tail.then(job, job); // run regardless of prior result
  tail = run.catch(() => {}).finally(() => { pending--; });
  return run;
}

app.get("/health", (_req, res) => res.json({ ok: true, pending }));

app.post("/capture", async (req, res) => {
  const { url } = req.body || {};
  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: "url must be an http(s) URL" });
  }
  try {
    const r = await enqueue(() => capture(url));
    res.json({
      host: r.host,
      ms: r.ms,
      brand: r.brand,
      shots: {
        mobile: `data:image/png;base64,${r.shots.mobile.toString("base64")}`,
        desktop: `data:image/png;base64,${r.shots.desktop.toString("base64")}`,
      },
    });
  } catch (err) {
    const msg = String(err.message || err);
    res.status(msg === "busy" ? 429 : 502).json({ error: msg });
  }
});

const server = app.listen(PORT, () => console.log(`scraper listening on :${PORT}`));

async function shutdown() {
  server.close();
  await closeBrowser();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
