// Capture logic, promoted from the spike. URL -> brand data + screenshot buffers.
// Browser is launched once and reused; callers must serialize (concurrency=1) so
// Chromium memory stays bounded on a small Fly machine.

import puppeteer from "puppeteer";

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
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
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
        if (Date.now() - start > 2500) break; // hard cap — stay in capture budget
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
async function captureOnce(url) {
  let host;
  try { host = new URL(url).hostname.replace(/^www\./, ""); }
  catch { throw new Error("invalid url"); }

  const browser = await launchBrowser();
  const page = await browser.newPage();
  // Single nav attempt with a 30s ceiling. Realistic UA cuts bot-challenge
  // friction when capturing from a datacenter IP.
  page.setDefaultNavigationTimeout(30_000);
  await page.setUserAgent(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
  );

  // Block analytics/ads/media: they delay DOMContentLoaded on script-heavy
  // marketing pages (often 30s+ from a datacenter IP) without affecting the
  // visual capture. Keep images/css/fonts/first-party scripts.
  await page.setRequestInterception(true);
  page.on("request", (req) => {
    const type = req.resourceType();
    if (type === "media" || type === "websocket") return req.abort().catch(() => {});
    if (BLOCK_HOSTS.test(req.url())) return req.abort().catch(() => {});
    req.continue().catch(() => {});
  });

  try {
    await page.setViewport(VIEWPORTS.mobile);
    const t0 = Date.now();
    // "domcontentloaded" not "load"/"networkidle2": heavy/bot-challenged sites
    // often never fire "load" or go network-idle within the timeout. DCL fires on
    // HTML parse; the fixed settle covers paints/fonts/hero animations. On timeout
    // we DON'T re-navigate (that doubles the budget and blows the API's 90s cap) —
    // we proceed and screenshot whatever rendered.
    await page.goto(url, { waitUntil: "domcontentloaded" }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));

    // Best-effort consent/cookie-wall dismissal — these overlays otherwise cover
    // the whole shot. Heuristic by design; failures are swallowed.
    await dismissConsent(page);

    // Trigger lazy-loaded imagery: step-scroll to the bottom then back to top.
    await autoScroll(page);

    // Wait for web fonts so text isn't captured mid-FOUT (bounded — never hang).
    await page.evaluate(() =>
      Promise.race([document.fonts?.ready ?? Promise.resolve(), new Promise((r) => setTimeout(r, 1500))])
    ).catch(() => {});

    const brand = await page.evaluate(scrapeBrand);

    const shots = {};
    for (const [name, vp] of Object.entries(VIEWPORTS)) {
      await page.setViewport(vp);
      shots[name] = await page.screenshot({ type: "png" }); // viewport only
    }
    return { url, host, ms: Date.now() - t0, brand, shots };
  } finally {
    await killBrowser(browser); // always kill — per-capture, no shared state
  }
}

// Public entry: bound each capture so a slow/hung page can't approach the API's
// 90s cap and back up the concurrency=1 queue. On timeout the shared browser may
// be wedged, so tear it down — the next capture relaunches a clean instance.
export async function capture(url) {
  let timer;
  try {
    // 45s ceiling leaves margin under the API's 90s fetch timeout. captureOnce
    // owns + kills its browser in finally, so a timeout here can't poison the
    // next capture even though the rejected promise runs on detached.
    return await Promise.race([
      captureOnce(url),
      new Promise((_, rej) => {
        timer = setTimeout(() => rej(new Error("capture timed out")), 45_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
