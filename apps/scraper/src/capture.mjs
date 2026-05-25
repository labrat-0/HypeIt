// Capture logic, promoted from the spike. URL -> brand data + screenshot buffers.
// Browser is launched once and reused; callers must serialize (concurrency=1) so
// Chromium memory stays bounded on a small Fly machine.

import puppeteer from "puppeteer";

const VIEWPORTS = {
  mobile: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { width: 1280, height: 800, deviceScaleFactor: 2, isMobile: false },
};

let browserPromise = null;

// Single shared browser. Relaunch if it died (Fly machine resume, crash, etc.).
async function getBrowser() {
  if (browserPromise) {
    const b = await browserPromise;
    if (b.connected) return b;
    browserPromise = null;
  }
  browserPromise = puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
  return browserPromise;
}

export async function closeBrowser() {
  if (!browserPromise) return;
  const b = await browserPromise.catch(() => null);
  browserPromise = null;
  if (b) await b.close().catch(() => {});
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
      for (let y = 0; y < document.body.scrollHeight; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 120));
      }
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 200));
    })
    .catch(() => {});
}

/**
 * Capture a public URL.
 * @returns {Promise<{url,host,ms,brand,shots:{mobile:Buffer,desktop:Buffer}}>}
 */
export async function capture(url) {
  let host;
  try { host = new URL(url).hostname.replace(/^www\./, ""); }
  catch { throw new Error("invalid url"); }

  const browser = await getBrowser();
  const page = await browser.newPage();
  page.setDefaultNavigationTimeout(45_000);
  // Realistic UA cuts bot-challenge friction when capturing from a datacenter IP.
  await page.setUserAgent(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
  );
  try {
    await page.setViewport(VIEWPORTS.mobile);
    const t0 = Date.now();
    // "domcontentloaded" not "load"/"networkidle2": heavy/bot-challenged sites
    // often never fire "load" or go network-idle within the timeout. DCL fires on
    // HTML parse; the fixed settle covers paints/fonts/hero animations. On timeout,
    // retry once with "load", then proceed with whatever rendered.
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
    } catch {
      await page.goto(url, { waitUntil: "load" }).catch(() => {});
    }
    await new Promise((r) => setTimeout(r, 2500));

    // Best-effort consent/cookie-wall dismissal — these overlays otherwise cover
    // the whole shot. Heuristic by design; failures are swallowed.
    await dismissConsent(page);

    // Trigger lazy-loaded imagery: step-scroll to the bottom then back to top.
    await autoScroll(page);

    // Wait for web fonts so text isn't captured mid-FOUT (bounded — never hang).
    await page.evaluate(() =>
      Promise.race([document.fonts?.ready ?? Promise.resolve(), new Promise((r) => setTimeout(r, 3000))])
    ).catch(() => {});

    const brand = await page.evaluate(scrapeBrand);

    const shots = {};
    for (const [name, vp] of Object.entries(VIEWPORTS)) {
      await page.setViewport(vp);
      shots[name] = await page.screenshot({ type: "png" }); // viewport only
    }
    return { url, host, ms: Date.now() - t0, brand, shots };
  } finally {
    await page.close();
  }
}
