# HypeIt

> Don't just ship it. HypeIt.

Paste a public URL → get a platform-ready device mockup for social. Capture +
brand-scrape run server-side; all image compositing and export happen
client-side (zero image persistence on our servers).

**PWA-only.** No browser extension — the product is the installable web app
(tested + working on mobile). Public-URL capture is the whole game.

## Live

Public-URL capture → device/browser/isolate mockup, composed per platform
(Twitter 16:9, Product Hunt 2:1, Instagram 1:1) → local PNG download.
Logo auto-fills from the site's favicon. No auth/billing/DB (deferred).

## Architecture (Fly.io)

| App | Role | Exposure |
|-----|------|----------|
| `hypeit-web` | Static React/Vite + Fabric.js studio (nginx) | public |
| `hypeit-api` | Express broker: `/captures`, `/exports` (stub) | public |
| `hypeit-scraper` | Puppeteer capture worker, concurrency=1 | **private (flycast only)** |

All three scale-to-zero. `web` and `api` are public; `scraper` is reachable
only by `api` over Fly's private network (`hypeit-scraper.flycast`) — it has no
public IP, to prevent open-capture/SSRF abuse.

```
browser ──> hypeit-web ──fetch──> hypeit-api ──flycast──> hypeit-scraper
                                       │
                                  in-mem job store (single machine)
```

## Local dev

```bash
# scraper (needs Chrome via puppeteer cache)
cd apps/scraper && npm i && npm run dev          # :8080

# api (point at local scraper)
cd apps/api && npm i && SCRAPER_URL=http://localhost:8080 npm run dev   # :3000

# web (point at local or prod api)
cd apps/web && npm i && echo 'VITE_API_URL=http://localhost:3000' > .env && npm run dev  # :5173
```

## Deploy

Each app deploys independently (config lives in `apps/*/fly.toml`):

```bash
cd apps/scraper && fly deploy --remote-only
cd apps/api     && fly deploy --remote-only
cd apps/web     && fly deploy --remote-only   # bake API url: --build-arg VITE_API_URL=...
```

One-time setup notes (already applied to the live apps):
- Scraper made private: `fly ips release <public-ips>` + `fly ips allocate-v6 --private`.
- Scraper `force_https = false` (private flycast carries no public TLS cert).
- `api` and `scraper` scaled to 1 machine (`fly scale count 1`) — the api job
  store is in-memory, so multiple machines would split-brain.
- CORS: `fly secrets set WEB_ORIGIN=https://hypeit-web.fly.dev -a hypeit-api`.

## Known limits

- Sites with aggressive bot-walls (Cloudflare/Akamai on big SaaS) block headless
  capture from datacenter IPs. The target audience captures their own deployed
  sites, which generally work. Residential-proxy fallback is a later concern.
- Mockup frames: straight-on phone / browser-window / region-isolate. "3D"
  perspective framing is later polish.

## Roadmap

- ~~Multi-platform output (Twitter 16:9, PH 2:1, IG 1:1, composed per platform).~~ ✅
- ~~Frames: phone / browser / region isolator + favicon logo auto-fill.~~ ✅
- **Billing** (deferred) — auth + Dodo Payments + Neon Postgres + server-side
  credit gate on `POST /exports` + idempotent signed webhooks.
- Polish — 3D/perspective device tilt, landing page, more device skins.

**No browser extension** — PWA-only by design.

`spike/` is throwaway capture/driver experiments — not part of the app.
