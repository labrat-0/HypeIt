// Capture logic, promoted from the spike. URL -> brand data + screenshot buffers.
// Browser is launched once and reused; callers must serialize (concurrency=1) so
// Chromium memory stays bounded on a small Fly machine.

import puppeteer from "puppeteer";
import dns from "node:dns/promises";
import net from "node:net";

const CAPTURE_TIMEOUT_MS = 55_000;
const NAV_TIMEOUT_MS = 25_000;
const ALLOW_PRIVATE_CAPTURE = process.env.ALLOW_PRIVATE_CAPTURE === "true";

const VIEWPORTS = {
  mobile: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { width: 1280, height: 800, deviceScaleFactor: 2, isMobile: false },
};

// Tracker/ad/analytics hosts that stall DOMContentLoaded but never show in the
// shot. Aborting these is the biggest capture-speed lever on marketing pages.
const BLOCK_HOSTS = /(google-analytics|googletagmanager|doubleclick|google-ads|googlesyndication|googleadservices|facebook\.net|connect\.facebook|hotjar|segment\.(io|com)|mixpanel|amplitude|fullstory|intercom|drift|clarity\.ms|sentry\.io|datadoghq|cdn\.heapanalytics|stats\.g|analytics\.|pixel\.|tiktok|snapchat|bat\.bing|ads-twitter|cookielaw|onetrust|usercentrics)/i;

// One warm browser, reused across captures; each capture runs in a fresh incognito
// BrowserContext for cookie/cache isolation (captures are serialized,
// concurrency=1). Reusing the browser drops the per-capture Chromium cold-launch
// (~300-800ms). A wedged browser is recycled — killed + relaunched — so it can't
// poison the queue, preserving the old per-capture-isolation safety net.
let browser = null;
let launching = null;

async function launchBrowser() {
  return puppeteer.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-crash-reporter",
      "--disable-crashpad",
      "--disable-gpu",
      "--no-zygote",
    ],
    protocolTimeout: 75_000, // a hung devtools call can't block forever
  });
}

// Lazily launch (and remember) the shared browser. Concurrent callers share the
// in-flight launch. A disconnect (crash) nulls the handle so the next call relaunches.
async function getBrowser() {
  if (browser && browser.connected) return browser;
  if (!launching) {
    launching = launchBrowser()
      .then((b) => {
        browser = b;
        b.on("disconnected", () => { if (browser === b) browser = null; });
        return b;
      })
      .finally(() => { launching = null; });
  }
  return launching;
}

// close() can itself hang on a wedged Chromium, so race it and SIGKILL the process
// as a backstop — guarantees memory is freed.
async function killBrowser(b) {
  if (!b) return;
  await Promise.race([b.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
  try { b.process()?.kill("SIGKILL"); } catch { /* already gone */ }
}

// Recycle the shared browser — the next capture relaunches a clean instance.
async function recycleBrowser() {
  const b = browser;
  browser = null;
  await killBrowser(b);
}

// Server SIGTERM handler — tear down the warm browser.
export async function closeBrowser() {
  await recycleBrowser();
}

function shortError(err) {
  const msg = String(err?.message || err || "unknown error").replace(/\s+/g, " ").trim();
  return msg.length > 220 ? `${msg.slice(0, 217)}...` : msg;
}

function friendlyCaptureFailure(err) {
  const msg = shortError(err);
  if (/target closed|page\.capturescreenshot|protocol error/i.test(msg)) {
    return new Error("capture worker lost the page while taking the screenshot");
  }
  return err instanceof Error ? err : new Error(msg);
}

function logCapture(event, fields = {}) {
  console.log(JSON.stringify({ scope: "capture", event, ...fields }));
}

async function waitForFonts(page) {
  await page.evaluate(() =>
    Promise.race([document.fonts?.ready ?? Promise.resolve(), new Promise((r) => setTimeout(r, 900))])
  ).catch(() => {});
}

async function waitForMeaningfulContent(page, timeout = 2500) {
  await page.waitForFunction(() => {
    const body = document.body;
    if (!body) return false;
    const text = body.innerText.replace(/\s+/g, " ").trim();
    const visibleImages = [...document.images].filter((img) => {
      const r = img.getBoundingClientRect();
      return r.width >= 80 && r.height >= 60 && img.complete && img.naturalWidth > 0;
    }).length;
    const visibleBlocks = [...document.querySelectorAll("main, header, section, article, [data-hypeit-ready], h1, h2, p, img, canvas, video")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width >= 80 && r.height >= 24 && r.bottom > 0 && r.top < window.innerHeight;
      }).length;
    return text.length >= 80 || visibleImages > 0 || visibleBlocks >= 3;
  }, { timeout }).catch(() => {});
}

// True when the page still has almost no text and no sizeable hero image — i.e.
// likely an unrendered slow SPA / late hydration. Mirrors the brand `weakRender`
// heuristic so the retry below targets the same failure the studio would flag.
async function pageLooksWeak(page) {
  return page.evaluate(() => {
    const text = (document.body?.innerText || "").replace(/\s+/g, " ").trim().length;
    const vh = window.innerHeight || 800;
    const hero = [...document.images].some((img) => {
      const r = img.getBoundingClientRect();
      return img.naturalWidth > 0 && r.top < vh && r.bottom > 0 && r.width * r.height > window.innerWidth * vh * 0.06;
    });
    return text < 60 && !hero;
  }).catch(() => false);
}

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

// Runs in the page. Best-effort brand extraction — heuristic by design; paired
// with manual override in the UI, so "reasonable" beats "perfect".
function scrapeBrand() {
  const abs = (href) => {
    try { return new URL(href, location.href).href; } catch { return null; }
  };

  const iconLinks = [...document.querySelectorAll(
    'link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"], link[rel="mask-icon"]'
  )].map((l) => {
    const sizes = (l.getAttribute("sizes") || "").match(/(\d+)x\d+/);
    return { href: abs(l.href), rel: l.rel, size: sizes ? +sizes[1] : 0 };
  }).filter((i) => i.href);
  iconLinks.sort((a, b) => b.size - a.size);

  // Weighted color tally: element background by area, with extra weight on
  // brand-bearing surfaces (buttons, links, SVG fills) that carry the accent color
  // marketing pages key off. Raw bg-by-area alone just surfaces page whites/greys.
  const tally = new Map();
  const addColor = (c, weight) => {
    if (!c || c === "transparent" || c === "rgba(0, 0, 0, 0)") return;
    tally.set(c, (tally.get(c) || 0) + weight);
  };
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const s = getComputedStyle(el);
    const area = r.width * r.height;
    addColor(s.backgroundColor, area);
    const tag = el.tagName;
    if (tag === "BUTTON" || tag === "A" || el.getAttribute("role") === "button") addColor(s.backgroundColor, area * 4);
    if (tag === "svg" || tag === "path") addColor(s.fill || s.color, 6000);
  }

  // Canvas/Fabric chokes on CSS Color 4 (oklab/lab) — keep only rgb()/rgba()/#hex.
  const isSafe = (c) => /^(rgb|#)/i.test(c);
  const toRgb = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/i);
    if (m) { const [r, g, b] = m[1].split(",").map(parseFloat); return [r, g, b]; }
    const h = c.match(/^#([0-9a-f]{6})$/i);
    if (h) { const n = parseInt(h[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
    return null;
  };
  // "Brand-useful" = saturated and neither near-white nor near-black.
  const isBrandy = (c) => {
    const p = toRgb(c); if (!p) return false;
    const max = Math.max(...p), min = Math.min(...p);
    const sat = max === 0 ? 0 : (max - min) / max;
    const lum = (p[0] + p[1] + p[2]) / 3;
    return sat >= 0.18 && lum > 24 && lum < 244;
  };
  const themeColor = document.querySelector('meta[name="theme-color"]')?.content || null;
  const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]).filter(isSafe);
  // Prefer brand-useful colors (theme-color first); fall back to the raw sorted
  // list for the rare mono design with no saturated colors. UI override covers all.
  const safe = [...new Set([
    ...(themeColor && isSafe(themeColor) && isBrandy(themeColor) ? [themeColor] : []),
    ...sorted.filter(isBrandy),
    ...sorted,
  ])].slice(0, 5);

  // Same-origin internal links, nav/header-first, deduped — surfaced in the UI
  // as one-click "add this sub-page" suggestions for multi-URL composition.
  const here = location.origin;
  const seen = new Set([location.href.replace(/#.*$/, "")]);
  const links = [];
  const anchors = [
    ...document.querySelectorAll("header a[href], nav a[href]"),
    ...document.querySelectorAll("a[href]"),
  ];
  for (const a of anchors) {
    const href = abs(a.getAttribute("href"));
    if (!href || !href.startsWith(here)) continue;
    const clean = href.replace(/#.*$/, "");
    if (seen.has(clean)) continue;
    const label = (a.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (!label) continue;
    seen.add(clean);
    links.push({ href: clean, label });
    if (links.length >= 8) break;
  }

  // Headline candidate: first visible near-top <h1>. Better Hype Layer copy than
  // <title> (which is often "Brand — tagline | SEO junk").
  const vh = window.innerHeight || 800;
  const h1 = [...document.querySelectorAll("h1")].find((h) => {
    const r = h.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top < vh * 1.5;
  });
  const headline = (h1?.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80) || null;

  // Render-quality signal: a near-empty page with no large hero image likely
  // failed to render (bot-wall / JS error). The studio can offer og:image instead.
  const bodyText = (document.body?.innerText || "").replace(/\s+/g, " ").trim();
  const heroImageArea = [...document.images].reduce((max, img) => {
    const r = img.getBoundingClientRect();
    const a = r.top < vh && r.bottom > 0 && img.naturalWidth > 0 ? r.width * r.height : 0;
    return a > max ? a : max;
  }, 0);

  const ogImage = document.querySelector('meta[property="og:image"]');
  return {
    title: document.title,
    description: document.querySelector('meta[name="description"]')?.content || null,
    themeColor,
    favicons: iconLinks,
    ogImage: ogImage ? abs(ogImage.content) : null,
    dominantColors: safe,
    headline,
    quality: {
      textLen: bodyText.length,
      heroImageArea: Math.round(heroImageArea),
      weakRender: bodyText.length < 60 && heroImageArea < window.innerWidth * vh * 0.06,
    },
    links,
  };
}

// Click the first visible button whose text looks like a cookie/consent accept.
// Runs in the page; best-effort, swallows everything.
async function dismissConsent(page) {
  await page
    .evaluate(() => {
      const wants = /^(accept|accept all|agree|i agree|allow all|got it|ok|continue)$/i;
      const buttons = [...document.querySelectorAll('button, [role="button"], a')];
      for (const b of buttons) {
        const txt = (b.textContent || "").trim();
        const r = b.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && wants.test(txt)) {
          b.click();
          return true;
        }
      }
      return false;
    })
    .catch(() => {});
  await new Promise((r) => setTimeout(r, 400));
}

// Shots are viewport-only, so the hero is all that's captured. One nudge down to
// just past the fold (kicks IntersectionObserver lazy-load on hero imagery) then
// back to the top — no full-page walk, which the old version paid up to ~1.2s for
// content that never lands in a viewport screenshot.
async function autoScroll(page) {
  await page
    .evaluate(async () => {
      window.scrollTo(0, Math.max(window.innerHeight, 600));
      await new Promise((r) => setTimeout(r, 120));
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 120));
    })
    .catch(() => {});
}

/**
 * Capture a public URL.
 * @returns {Promise<{url,host,ms,brand,shots:{mobile:Buffer,desktop:Buffer}}>}
 */
// One re-attempt on a transient screenshot failure. A protocol hiccup right
// after a viewport resize is common and usually clears with a brief settle —
// this recovers most of them without recycling the whole browser. A genuinely
// wedged page still throws on the retry and bubbles up to capture()'s recovery.
async function screenshotWithRetry(page) {
  try {
    return await page.screenshot({ type: "png" });
  } catch {
    await new Promise((r) => setTimeout(r, 350));
    return await page.screenshot({ type: "png" });
  }
}

async function captureOnce(url, { id, started }) {
  let host;
  let target;
  try {
    target = new URL(url);
    host = target.hostname.replace(/^www\./, "");
  }
  catch { throw new Error("invalid url"); }
  if (!ALLOW_PRIVATE_CAPTURE && !(await hostIsPublic(target.hostname))) {
    throw new Error("url must be publicly reachable");
  }

  const mark = (event, extra = {}) => logCapture(event, { id, host, ms: Date.now() - started, ...extra });
  mark("launching");
  const browser = await getBrowser();
  // Fresh incognito context per capture: isolated cookies/cache/storage, torn down
  // in finally — keeps the warm browser clean without paying a cold relaunch.
  const ctx = await browser.createBrowserContext();
  mark("launched");
  const page = await ctx.newPage();
  // Single nav attempt with a bounded ceiling. Realistic UA cuts bot-challenge
  // friction when capturing from a datacenter IP.
  page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS);
  page.setDefaultTimeout(10_000);
  await page.setUserAgent(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
  );

  // Block analytics/ads/media: they delay DOMContentLoaded on script-heavy
  // marketing pages (often 30s+ from a datacenter IP) without affecting the
  // visual capture. Keep images/css/fonts/first-party scripts.
  await page.setRequestInterception(true);
  page.on("request", async (req) => {
    const type = req.resourceType();
    if (type === "media" || type === "websocket") return req.abort().catch(() => {});
    if (BLOCK_HOSTS.test(req.url())) return req.abort().catch(() => {});
    if (!ALLOW_PRIVATE_CAPTURE && req.isNavigationRequest() && req.frame() === page.mainFrame()) {
      try {
        const navHost = new URL(req.url()).hostname;
        if (!(await hostIsPublic(navHost))) return req.abort("blockedbyclient").catch(() => {});
      } catch {
        return req.abort("blockedbyclient").catch(() => {});
      }
    }
    req.continue().catch(() => {});
  });

  try {
    await page.setViewport(VIEWPORTS.mobile);
    const t0 = Date.now();
    // "domcontentloaded" not "load"/"networkidle2": heavy/bot-challenged sites
    // often never fire "load" or go network-idle within the timeout. DCL fires on
    // HTML parse; the fixed settle covers paints/fonts/hero animations.
    mark("goto:start");
    let navError = null;
    const response = await page.goto(url, { waitUntil: "domcontentloaded" }).catch((err) => {
      navError = err;
      return null;
    });
    mark("goto:done", {
      status: response?.status() ?? null,
      finalUrl: page.url(),
      navError: navError ? shortError(navError) : null,
    });
    // Short fixed beat for the first paint, then wait on a content signal rather
    // than a long fixed sleep — fast pages proceed immediately, slow ones get time.
    await new Promise((r) => setTimeout(r, 300));

    const hasBody = await page.evaluate(() => Boolean(document.body?.innerText?.trim() || document.body?.children?.length)).catch(() => false);
    if (navError && !hasBody) throw new Error(`page did not load: ${shortError(navError)}`);
    await waitForMeaningfulContent(page, 3500);

    // Let SPA hydration / XHR-driven content settle. domcontentloaded fires before
    // late JS renders; a bounded network-idle wait catches it without hanging.
    // Fast pages return at the idle mark; busy pages cap at the timeout.
    mark("netidle:start");
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 6000 }).catch(() => {});

    // Best-effort consent/cookie-wall dismissal — these overlays otherwise cover
    // the whole shot. Heuristic by design; failures are swallowed.
    mark("consent:start");
    await dismissConsent(page);

    // Slow SPAs / late hydration can still be blank here. Rather than ship an
    // empty hero, give one more bounded round — only weak pages pay this cost.
    if (await pageLooksWeak(page)) {
      mark("weak:retry");
      await waitForMeaningfulContent(page, 4000);
    }

    // Trigger lazy-loaded imagery: step-scroll to the bottom then back to top.
    mark("scroll:start");
    await autoScroll(page);

    // Wait for web fonts so text isn't captured mid-FOUT (bounded — never hang).
    mark("fonts:start");
    await waitForFonts(page);

    mark("brand:start");
    const brand = await page.evaluate(scrapeBrand);

    // Content + fonts already settled above (mobile viewport). Each shot now only
    // needs a short repaint after the viewport change — the first (mobile) shot is
    // the already-settled state, the desktop shot just needs reflow time. Avoids
    // re-paying the full settle (meaningful-content + fonts) twice.
    const shots = {};
    for (const [name, vp] of Object.entries(VIEWPORTS)) {
      mark("screenshot:start", { viewport: name });
      await page.setViewport(vp);
      await new Promise((r) => setTimeout(r, name === "mobile" ? 120 : 260));
      try {
        shots[name] = await screenshotWithRetry(page); // viewport only
      } catch (err) {
        if (name === "desktop" && shots.mobile) {
          mark("screenshot:fallback", { viewport: name, error: shortError(err) });
          shots.desktop = shots.mobile;
          continue;
        }
        throw friendlyCaptureFailure(err);
      }
      mark("screenshot:done", { viewport: name, bytes: shots[name].length });
    }
    mark("done", { captureMs: Date.now() - t0 });
    return { url, host, ms: Date.now() - t0, brand, shots };
  } finally {
    // Drop the incognito context (cookies/cache); the warm browser lives on.
    await ctx.close().catch(() => {});
    mark("context:closed");
  }
}

// Errors that mean the browser/session is likely wedged — recycle so it can't
// poison the serialized queue. Includes the friendly screenshot-loss message
// (friendlyCaptureFailure rewrites the raw protocol error) so a lost-page
// screenshot also triggers recycle + retry instead of surfacing to the user.
const WEDGE_RE = /target closed|protocol error|session closed|connection closed|browser has disconnected|capture worker lost the page/i;

// One time-bounded attempt. On timeout — or a wedge-class error — recycle the
// shared browser so the next attempt/capture relaunches clean.
async function captureAttempt(url) {
  let timer;
  let timedOut = false;
  const id = Math.random().toString(36).slice(2, 10);
  const started = Date.now();
  try {
    // 45s ceiling; two attempts stay under the API's fetch timeout. On timeout,
    // recycle Chromium so a wedged protocol call cannot hold the queue.
    return await Promise.race([
      captureOnce(url, { id, started }),
      new Promise((_, rej) => {
        timer = setTimeout(() => {
          timedOut = true;
          logCapture("timeout", { id, ms: Date.now() - started });
          recycleBrowser().finally(() => rej(new Error(`capture timed out after ${CAPTURE_TIMEOUT_MS / 1000}s`)));
        }, CAPTURE_TIMEOUT_MS);
      }),
    ]);
  } catch (err) {
    if (!timedOut && WEDGE_RE.test(String(err?.message || err))) {
      logCapture("recycle", { id, reason: shortError(err) });
      await recycleBrowser();
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Public entry. Retry once on a wedge-class error: the browser was just recycled,
// so a fresh attempt on a clean Chromium recovers most transient "capture worker
// lost the page" failures rather than surfacing them. Timeouts are NOT retried —
// a genuinely slow page would just time out again and double the queue wait.
export async function capture(url) {
  try {
    return await captureAttempt(url);
  } catch (err) {
    if (WEDGE_RE.test(String(err?.message || err))) {
      logCapture("retry-after-wedge", { reason: shortError(err) });
      await recycleBrowser(); // defensive: friendly-message paths may not have recycled
      return await captureAttempt(url);
    }
    throw err;
  }
}
