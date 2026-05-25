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

  const ogImage = document.querySelector('meta[property="og:image"]');
  return {
    title: document.title,
    description: document.querySelector('meta[name="description"]')?.content || null,
    themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
    favicons: iconLinks,
    ogImage: ogImage ? abs(ogImage.content) : null,
    dominantColors: safe,
  };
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
    // HTML parse; the fixed settle covers paints/fonts/hero animations.
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await new Promise((r) => setTimeout(r, 2500));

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
