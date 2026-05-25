// Scraper benchmark. Runs the real capture() over bench/urls.json serially and
// scores each result on speed + "reading" quality. Writes a summary to
// bench/last.json; on the first run (no baseline) also writes bench/baseline.json.
// Re-run after changes and compare to baseline. This is the "repeat to improve"
// loop — no HTTP, calls capture() directly.
//
//   npm run bench                 # score all urls, diff vs baseline
//   npm run bench -- --baseline   # overwrite baseline with this run

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { PNG } from "pngjs";
import { capture, closeBrowser } from "../src/capture.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const BASELINE = join(HERE, "baseline.json");
const LAST = join(HERE, "last.json");

// rgb()/rgba()/#hex -> {r,g,b} or null.
function parseColor(c) {
  const m = c.match(/rgba?\(([^)]+)\)/i);
  if (m) {
    const [r, g, b] = m[1].split(",").map((n) => parseFloat(n));
    return { r, g, b };
  }
  const h = c.match(/^#([0-9a-f]{6})$/i);
  if (h) {
    const n = parseInt(h[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  return null;
}

// A color is "useful" (on-brand) if it isn't near-grey and isn't near-white/black.
function isUsefulColor(c) {
  const p = parseColor(c);
  if (!p) return false;
  const max = Math.max(p.r, p.g, p.b);
  const min = Math.min(p.r, p.g, p.b);
  const sat = max === 0 ? 0 : (max - min) / max;
  const lum = (p.r + p.g + p.b) / 3;
  return sat >= 0.18 && lum > 24 && lum < 244;
}

// Flatness = fraction of pixels in the single most common color bucket (~1.0 =>
// one color dominates). distinct = number of buckets holding >=0.5% of pixels.
// A truly blank page is BOTH flat AND has few distinct colors; a solid-but-
// designed hero (dark bg + logo + text) is flat but has several distinct buckets.
function imageStats(pngBuffer) {
  const img = PNG.sync.read(pngBuffer);
  const counts = new Map();
  const { data } = img;
  // Sample every 4th pixel for speed; quantize to 4 bits/channel.
  let total = 0;
  for (let i = 0; i < data.length; i += 16) {
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    counts.set(key, (counts.get(key) || 0) + 1);
    total++;
  }
  let top = 0;
  let distinct = 0;
  const floor = total * 0.0015; // ~0.15%: small logos/text count as distinct regions
  for (const n of counts.values()) {
    if (n > top) top = n;
    if (n >= floor) distinct++;
  }
  return { flatness: total ? top / total : 1, distinct };
}

function scoreBrand(brand) {
  const colors = brand.dominantColors || [];
  return {
    hasTitle: Boolean(brand.title?.trim()),
    hasDescription: Boolean(brand.description?.trim()),
    hasThemeColor: Boolean(brand.themeColor),
    hasFavicon: (brand.favicons?.length || 0) > 0,
    hasOgImage: Boolean(brand.ogImage),
    hasHeadline: Boolean(brand.headline?.trim()),
    colorCount: colors.length,
    usefulColors: colors.filter(isUsefulColor).length,
    enoughColors: colors.length >= 2,
  };
}

const BRAND_FIELDS = ["hasTitle", "hasDescription", "hasThemeColor", "hasFavicon", "hasOgImage", "enoughColors"];

async function run() {
  const { urls } = JSON.parse(await readFile(join(HERE, "urls.json"), "utf8"));
  const rows = [];

  for (const url of urls) {
    const t0 = Date.now();
    try {
      const r = await capture(url);
      const ms = Date.now() - t0;
      const brand = scoreBrand(r.brand);
      // Score the flattest of the two shots; a shot is blank only if it is both
      // flat AND low-distinct (kills solid-but-designed-hero false positives).
      const stats = [r.shots.mobile, r.shots.desktop].map(imageStats).sort((a, b) => b.flatness - a.flatness)[0];
      rows.push({ url, ok: true, ms, blank: +stats.flatness.toFixed(3), distinct: stats.distinct, isBlank: stats.flatness > 0.97 && stats.distinct < 8, ...brand, weakRender: r.brand.quality?.weakRender ?? null });
    } catch (err) {
      rows.push({ url, ok: false, ms: Date.now() - t0, error: String(err.message || err) });
    }
  }
  await closeBrowser();

  const ok = rows.filter((r) => r.ok);
  const times = ok.map((r) => r.ms).sort((a, b) => a - b);
  const avg = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : 0;
  const p90 = times.length ? times[Math.min(times.length - 1, Math.floor(times.length * 0.9))] : 0;
  const brandFillRate = ok.length
    ? +(ok.reduce((sum, r) => sum + BRAND_FIELDS.filter((f) => r[f]).length / BRAND_FIELDS.length, 0) / ok.length).toFixed(3)
    : 0;
  const summary = {
    when: new Date().toISOString(),
    count: rows.length,
    okCount: ok.length,
    avgMs: avg,
    p90Ms: p90,
    blankRate: ok.length ? +(ok.filter((r) => r.isBlank).length / ok.length).toFixed(3) : 0,
    brandFillRate,
    avgUsefulColors: ok.length ? +(ok.reduce((s, r) => s + r.usefulColors, 0) / ok.length).toFixed(2) : 0,
  };

  printTable(rows, summary);
  await writeFile(LAST, JSON.stringify({ summary, rows }, null, 2));

  if (process.argv.includes("--baseline") || !(await exists(BASELINE))) {
    await writeFile(BASELINE, JSON.stringify({ summary, rows }, null, 2));
    console.log(`\nbaseline written -> ${BASELINE}`);
  } else {
    const base = JSON.parse(await readFile(BASELINE, "utf8")).summary;
    printDiff(base, summary);
  }
}

function printTable(rows, summary) {
  console.log("\nURL                                       ms     blank  brand  ucolors  status");
  console.log("-".repeat(86));
  for (const r of rows) {
    const url = r.url.replace(/^https?:\/\//, "").slice(0, 40).padEnd(40);
    if (!r.ok) { console.log(`${url}  ${String(r.ms).padStart(5)}  FAIL: ${r.error}`); continue; }
    const brand = BRAND_FIELDS.filter((f) => r[f]).length;
    console.log(
      `${url}  ${String(r.ms).padStart(5)}  ${r.blank.toFixed(2)}   ${brand}/${BRAND_FIELDS.length}   ${String(r.usefulColors).padStart(5)}    ${r.isBlank ? "BLANK" : r.weakRender ? "weak" : "ok"}`
    );
  }
  console.log("-".repeat(86));
  console.log(`avg ${summary.avgMs}ms  p90 ${summary.p90Ms}ms  blankRate ${summary.blankRate}  brandFill ${summary.brandFillRate}  avgUsefulColors ${summary.avgUsefulColors}  (${summary.okCount}/${summary.count} ok)`);
}

function printDiff(base, now) {
  const d = (k, unit = "", lowerBetter = true) => {
    const delta = now[k] - base[k];
    const glyph = delta === 0 ? "=" : delta < 0 ? "↓" : "↑";
    const verdict = delta === 0 ? "" : (delta < 0) === lowerBetter ? " better" : " worse";
    return `  ${k}: ${base[k]}${unit} -> ${now[k]}${unit}  (${delta >= 0 ? "+" : ""}${+delta.toFixed(3)}) ${glyph}${verdict}`;
  };
  console.log("\nvs baseline:");
  console.log(d("avgMs", "ms"));
  console.log(d("p90Ms", "ms"));
  console.log(d("blankRate"));
  console.log(d("brandFillRate", "", false));
  console.log(d("avgUsefulColors", "", false));
}

async function exists(p) {
  try { await readFile(p); return true; } catch { return false; }
}

run().catch((err) => { console.error(err); process.exit(1); });
