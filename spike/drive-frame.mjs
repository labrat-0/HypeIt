// Throwaway: verify the browser-frame variant renders + exports.
import puppeteer from "puppeteer";
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 1000, deviceScaleFactor: 1 });
page.on("pageerror", (e) => console.log("PAGEERR:", e.message));
await page.goto("https://hypeit-web.fly.dev", { waitUntil: "networkidle2" });
await page.type('input[placeholder^="https://your"]', "https://news.ycombinator.com");
await page.click("button");
await page.waitForFunction(() => !document.querySelector("aside")?.className.includes("opacity-40"), { timeout: 100_000 });
// Click the "browser" frame button.
await page.evaluate(() => {
  const b = [...document.querySelectorAll("aside button")].find((x) => x.textContent.trim() === "browser");
  b?.click();
});
await new Promise((r) => setTimeout(r, 1000));
const info = await page.evaluate(() => {
  const c = document.querySelector("canvas");
  try { return { w: c.width, h: c.height, exp: c.toDataURL("image/png").length > 1000 ? "ok" : "empty" }; }
  catch { return { exp: "TAINTED" }; }
});
console.log("browser frame:", JSON.stringify(info));
await page.screenshot({ path: "out/web-browserframe.png" });
console.log("screenshot -> spike/out/web-browserframe.png");
await browser.close();
