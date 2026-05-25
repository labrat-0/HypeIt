// Throwaway: verify the element isolator — select a region, render the macro
// shot (blurred bg + framed crop), export untainted.
import puppeteer from "puppeteer";
const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 1100, deviceScaleFactor: 1 });
page.on("pageerror", (e) => console.log("PAGEERR:", e.message));
await page.goto("https://hypeit-web.fly.dev", { waitUntil: "networkidle2" });
await page.type('input[placeholder^="https://your"]', "https://news.ycombinator.com");
await page.click("button");
await page.waitForFunction(() => !document.querySelector("aside")?.className.includes("opacity-40"), { timeout: 110_000 });

// Switch to isolate frame.
await page.evaluate(() => {
  const b = [...document.querySelectorAll("aside button")].find((x) => x.textContent.trim() === "isolate");
  b?.click();
});
await new Promise((r) => setTimeout(r, 800));

// Drag a region on the SelectionOverlay image.
const boxImg = await page.$('img[alt="capture"]');
const bb = await boxImg.boundingBox();
await page.mouse.move(bb.x + bb.width * 0.15, bb.y + bb.height * 0.1);
await page.mouse.down();
await page.mouse.move(bb.x + bb.width * 0.85, bb.y + bb.height * 0.35, { steps: 10 });
await page.mouse.up();
await new Promise((r) => setTimeout(r, 800));

const info = await page.evaluate(() => {
  const c = document.querySelector("canvas");
  try { return { w: c.width, h: c.height, exp: c.toDataURL("image/png").length > 1000 ? "ok" : "empty" }; }
  catch { return { exp: "TAINTED" }; }
});
console.log("isolate:", JSON.stringify(info));
await page.screenshot({ path: "out/web-isolate.png" });
console.log("screenshot -> spike/out/web-isolate.png");
await browser.close();
