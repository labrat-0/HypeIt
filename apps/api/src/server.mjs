// HypeIt public API. Phase 1: stateless broker between the web studio and the
// scraper worker. No DB, no auth yet.
//
//   POST /captures { url }        -> { id, status: "pending" }   (async; kicks scraper)
//   GET  /captures/:id            -> { id, status, result? , error? }
//   POST /exports { ... }         -> { ok: true } stub (Phase 2 = server-side credit gate)
//   GET  /health                  -> { ok: true }
//
// Jobs live in-memory (single instance in Phase 1) and self-expire so the map
// can't grow unbounded.

import express from "express";
import cors from "cors";
import { randomUUID } from "node:crypto";

const PORT = process.env.PORT || 3000;
const SCRAPER_URL = process.env.SCRAPER_URL || "http://localhost:8080";
// Comma-separated allow-list; "*" allows all. Localhost included for local dev.
const WEB_ORIGIN = process.env.WEB_ORIGIN || "*";
const ORIGINS = WEB_ORIGIN === "*" ? "*" : WEB_ORIGIN.split(",").map((o) => o.trim());
const JOB_TTL_MS = 10 * 60 * 1000;

const app = express();
app.use(cors({ origin: ORIGINS }));
app.use(express.json({ limit: "16kb" }));

/** @type {Map<string, {status:string, result?:object, error?:string}>} */
const jobs = new Map();
function expire(id) {
  setTimeout(() => jobs.delete(id), JOB_TTL_MS).unref();
}

app.get("/health", (_req, res) => res.json({ ok: true, jobs: jobs.size }));

app.post("/captures", (req, res) => {
  const { url } = req.body || {};
  if (!url || !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: "url must be an http(s) URL" });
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
        signal: AbortSignal.timeout(90_000), // cold scraper wake + nav + settle margin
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

// Phase 1 stub. Phase 2: verify auth + decrement credits server-side before
// returning a signed export token. Client-side enforcement is bypassable.
app.post("/exports", (_req, res) => {
  res.json({ ok: true, stub: true });
});

app.listen(PORT, () => console.log(`api listening on :${PORT} -> scraper ${SCRAPER_URL}`));
