// Capture logic, promoted from the spike. URL -> brand data + screenshot buffers.
// Browser is launched once and reused; callers must serialize (concurrency=1) so
// Chromium memory stays bounded on a small Fly machine.

import puppeteer from "puppeteer";
import dns from "node:dns/promises";
import net from "node:net";

const CAPTURE_TIMEOUT_MS = 45_000;
const NAV_TIMEOUT_MS = 18_000;
const VIEWPORT_SETTLE_MS = 450;
const ALLOW_PRIVATE_CAPTURE = process.env.ALLOW_PRIVATE_CAPTURE === "true";

const VIEWPORTS = {
  mobile: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { width: 1280, height: 800, deviceScaleFactor: 2, isMobile: false },
};

// Tracker/ad/analytics hosts that stall DOMContentLoaded but never show in the
// shot. Aborting these is the biggest capture-speed lever on marketing pages.
const BLOCK_HOSTS = /(google-analytics|googletagmanager|doubleclick|google-ads|googlesyndication|googleadservices|facebook\.net|connect\.facebook|hotjar|segment\.(io|com)|mixpanel|amplitude|fullstory|intercom|drift|clarity\.ms|sentry\.io|datadoghq|cdn\.heapanalytics|stats\.g|analytics\.|pixel\.|tiktok|snapchat|bat\.bing|ads-twitter|cookielaw|onetrust|usercentrics)/i;

// Fresh browser PER capture. Captures are serialized (concurrency=1), so there's
// no win from sharing — and a shared browser that wedges on one bad/JS-heavy site
// poisons every capture after it. Isolation kills the cascade outright.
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
    protocolTimeout: 60_000, // a hung devtools call can't block forever
  });
}

// Tear down a per-capture browser. close() can itself hang on a wedged Chromium,
// so race it and SIGKILL the process as a backstop — guarantees memory is freed
// and the next capture starts clean.
async function killBrowser(browser) {
  if (!browser) return;
  await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 5000))]);
  try { browser.process()?.kill("SIGKILL"); } catch { /* already gone */ }
}

// Kept for the server's SIGTERM handler — no shared browser to close anymore.
export async function closeBrowser() {}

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

async function settleViewport(page) {
  // Give responsive apps one paint cycle after viewport changes, then wait for
  // page-level signals that usually indicate the hero is not still blank.
  await new Promise((r) => setTimeout(r, VIEWPORT_SETTLE_MS));
  await waitForMeaningfulContent(page);
  await waitForFonts(page);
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

  const tally = new Map();
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const bg = getComputedStyle(el).backgroundColor;
    if (!bg || bg === "transparent" || bg === "rgba(0, 0, 0, 0)") continue;
    tally.set(bg, (tally.get(bg) || 0) + r.width * r.height);
  }
  const allColors = [...tally.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  // Canvas/Fabric chokes on CSS Color 4 (oklab/lab) in some engines — keep only
  // rgb()/rgba() and hex; the UI override covers anything we drop.
  const safe = allColors.filter((c) => /^(rgb|#)/i.test(c)).slice(0, 5);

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

  const ogImage = document.querySelector('meta[property="og:image"]');
  return {
    title: document.title,
    description: document.querySelector('meta[name="description"]')?.content || null,
    themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
    favicons: iconLinks,
    ogImage: ogImage ? abs(ogImage.content) : null,
    dominantColors: safe,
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

// Step-scroll to the bottom (triggers lazy-load / IntersectionObserver images),
// then snap back to the top so the screenshot starts at the hero.
async function autoScroll(page) {
  await page
    .evaluate(async () => {
      const step = Math.max(window.innerHeight, 600);
      const start = Date.now();
      for (let y = 0; y < document.body.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 90));
        if (Date.now() - start > 1200) break; // hard cap — stay in capture budget
      }
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 150));
    })
    .catch(() => {});
}

/**
 * Capture a public URL.
 * @returns {Promise<{url,host,ms,brand,shots:{mobile:Buffer,desktop:Buffer}}>}
 */
async function captureOnce(url, { id, started, setBrowser }) {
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
  const browser = await launchBrowser();
  setBrowser(browser);
  mark("launched");
  const page = await browser.newPage();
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
    await new Promise((r) => setTimeout(r, 800));

    const hasBody = await page.evaluate(() => Boolean(document.body?.innerText?.trim() || document.body?.children?.length)).catch(() => false);
    if (navError && !hasBody) throw new Error(`page did not load: ${shortError(navError)}`);
    await waitForMeaningfulContent(page, 3500);

    // Best-effort consent/cookie-wall dismissal — these overlays otherwise cover
    // the whole shot. Heuristic by design; failures are swallowed.
    mark("consent:start");
    await dismissConsent(page);

    // Trigger lazy-loaded imagery: step-scroll to the bottom then back to top.
    mark("scroll:start");
    await autoScroll(page);

    // Wait for web fonts so text isn't captured mid-FOUT (bounded — never hang).
    mark("fonts:start");
    await waitForFonts(page);

    mark("brand:start");
    const brand = await page.evaluate(scrapeBrand);

    const shots = {};
    for (const [name, vp] of Object.entries(VIEWPORTS)) {
      mark("screenshot:start", { viewport: name });
      await page.setViewport(vp);
      await settleViewport(page);
      try {
        shots[name] = await page.screenshot({ type: "png" }); // viewport only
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
    await killBrowser(browser); // always kill — per-capture, no shared state
    mark("browser:killed");
  }
}

// Public entry: bound each capture so a slow/hung page can't approach the API's
// 90s cap and back up the concurrency=1 queue. On timeout the shared browser may
// be wedged, so tear it down — the next capture relaunches a clean instance.
export async function capture(url) {
  let timer;
  let browser = null;
  const id = Math.random().toString(36).slice(2, 10);
  const started = Date.now();
  try {
    // 60s ceiling leaves margin under the API's 90s fetch timeout. On timeout,
    // kill Chromium immediately so a wedged protocol call cannot hold the queue.
    return await Promise.race([
      captureOnce(url, { id, started, setBrowser: (b) => { browser = b; } }),
      new Promise((_, rej) => {
        timer = setTimeout(() => {
          logCapture("timeout", { id, ms: Date.now() - started });
          killBrowser(browser).finally(() => rej(new Error(`capture timed out after ${CAPTURE_TIMEOUT_MS / 1000}s`)));
        }, CAPTURE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
