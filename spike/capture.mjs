// Throwaway spike. Goal: prove the riskiest tech (Puppeteer capture + brand
// scrape) works on real sites before scaffolding the real services around it.
//
// Usage:  node capture.mjs <url> [url2 ...]
//   defaults to a built-in sample set if no urls given.
// Writes ./out/<host>.<viewport>.png  +  ./out/<host>.brand.json

import puppeteer from "puppeteer";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const SAMPLES = [
  "https://stripe.com",
  "https://linear.app",
  "https://vercel.com",
  "https://news.ycombinator.com",
  "https://tailwindcss.com",
];

const VIEWPORTS = {
  mobile: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true },
  desktop: { width: 1280, height: 800, deviceScaleFactor: 2, isMobile: false },
};

// Runs in the page. Best-effort brand extraction — heuristic by design; the real
// product pairs this with manual override, so "reasonable" beats "perfect".
function scrapeBrand() {
  const abs = (href) => {
    try { return new URL(href, location.href).href; } catch { return null; }
  };

  // Favicons / logos: collect every icon link, keep the largest declared size.
  const iconLinks = [...document.querySelectorAll(
    'link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"], link[rel="mask-icon"]'
  )].map((l) => {
    const sizes = (l.getAttribute("sizes") || "").match(/(\d+)x\d+/);
    return { href: abs(l.href), rel: l.rel, size: sizes ? +sizes[1] : 0 };
  }).filter((i) => i.href);
  iconLinks.sort((a, b) => b.size - a.size);

  const ogImage = document.querySelector('meta[property="og:image"]');

  // Dominant colors: tally non-transparent background-colors of visible elements.
  const tally = new Map();
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const bg = getComputedStyle(el).backgroundColor;
    if (!bg || bg === "transparent" || bg === "rgba(0, 0, 0, 0)") continue;
    const area = r.width * r.height;
    tally.set(bg, (tally.get(bg) || 0) + area);
  }
  const colors = [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map((e) => e[0]);
  const themeColor = document.querySelector('meta[name="theme-color"]')?.content || null;

  return {
    title: document.title,
    description: document.querySelector('meta[name="description"]')?.content || null,
    themeColor,
    favicons: iconLinks,
    ogImage: ogImage ? abs(ogImage.content) : null,
    dominantColors: colors,
  };
}

async function capture(browser, url) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  const page = await browser.newPage();
  page.setDefaultNavigationTimeout(30_000);
  const result = { url, host, ok: false };

  try {
    await page.setViewport(VIEWPORTS.mobile);
    const t0 = Date.now();
    await page.goto(url, { waitUntil: "networkidle2" });
    await new Promise((r) => setTimeout(r, 800)); // settle late paints/fonts

    const brand = await page.evaluate(scrapeBrand);
    result.ms = Date.now() - t0;
    result.brand = brand;

    for (const [name, vp] of Object.entries(VIEWPORTS)) {
      await page.setViewport(vp);
      const buf = await page.screenshot({ type: "png" }); // viewport only, never full-page
      const out = `out/${host}.${name}.png`;
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, buf);
      result[`${name}Bytes`] = buf.length;
    }

    await writeFile(`out/${host}.brand.json`, JSON.stringify(brand, null, 2));
    result.ok = true;
  } catch (err) {
    result.error = String(err.message || err);
  } finally {
    await page.close();
  }
  return result;
}

const urls = process.argv.slice(2);
const targets = urls.length ? urls : SAMPLES;

const browser = await puppeteer.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});

const results = [];
for (const url of targets) {
  process.stdout.write(`capturing ${url} ... `);
  const r = await capture(browser, url);
  console.log(r.ok ? `ok (${r.ms}ms, ${r.brand.favicons.length} icons, ${r.brand.dominantColors.length} colors)` : `FAIL: ${r.error}`);
  results.push(r);
}
await browser.close();

console.log("\n--- summary ---");
for (const r of results) {
  if (!r.ok) { console.log(`${r.host}: FAIL ${r.error}`); continue; }
  console.log(`${r.host}: "${r.brand.title.slice(0, 50)}" | colors=${r.brand.dominantColors.join(", ")} | topIcon=${r.brand.favicons[0]?.href || "none"}`);
}
