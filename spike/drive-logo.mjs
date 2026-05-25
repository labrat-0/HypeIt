// Throwaway: verify logo auto-fill (proxied favicon) composites + exports untainted.
import puppeteer from "puppeteer";
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 1000, deviceScaleFactor: 1 });
page.on("pageerror", (e) => console.log("PAGEERR:", e.message));
await page.goto("https://hypeit-web.fly.dev", { waitUntil: "networkidle2" });
await page.type('input[placeholder^="https://your"]', "https://vercel.com");
await page.click("button");
await page.waitForFunction(() => !document.querySelector("aside")?.className.includes("opacity-40"), { timeout: 110_000 });
// Give the async favicon proxy a moment to resolve + re-render.
await new Promise((r) => setTimeout(r, 4000));
const info = await page.evaluate(() => {
  const c = document.querySelector("canvas");
  try { return { exp: c.toDataURL("image/png").length > 1000 ? "ok" : "empty" }; }
  catch { return { exp: "TAINTED" }; }
});
console.log("export:", JSON.stringify(info));
await page.screenshot({ path: "out/web-logo.png" });
console.log("screenshot -> spike/out/web-logo.png");
await browser.close();
