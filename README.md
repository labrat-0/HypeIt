# HypeIt

> Don't just ship it. HypeIt.

Paste a public URL → get a platform-ready device mockup for social. Capture +
brand-scrape run server-side; all image compositing and export happen
client-side (zero image persistence on our servers).

## Phase 1 (live)

PWA-only, public-URL capture → Twitter 16:9 mockup → local PNG download.
No auth, no billing, no DB yet (those are Phase 2).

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

## Known limits (Phase 1)

- Sites with aggressive bot-walls (Cloudflare/Akamai on big SaaS) block headless
  capture from datacenter IPs. The target audience captures their own deployed
  sites, which generally work. Residential-proxy fallback is a later concern.
- Mockup frames: straight-on phone or browser-window. "3D"/perspective framing
  and the element-isolator are later polish.

## Roadmap

- **Phase 2** — JWT auth + Dodo Payments + Neon Postgres + server-side credit
  gate on `POST /exports` + idempotent signed webhooks.
- ~~**Phase 3** — multi-platform resizer (Twitter 16:9, PH 2:1, IG 1:1).~~ ✅ done
- **Phase 4** — browser extension (localhost capture + true DOM-element click-isolate).
- ~~**Phase 5** — element isolator (region crop -> macro shot) + logo auto-fill.~~ ✅ done (PWA region-based; DOM-element click is Phase 4)

`spike/` is throwaway capture/driver experiments — not part of the app.
