// Throwaway: verify the multi-platform resizer — each platform resizes the
// canvas, re-centers the frame, and exports without taint.
import puppeteer from "puppeteer";

const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 1000, deviceScaleFactor: 1 });
page.on("pageerror", (e) => console.log("PAGEERR:", e.message));

await page.goto("http://localhost:5173", { waitUntil: "networkidle2" });
await page.type('input[placeholder^="https://your"]', "https://news.ycombinator.com");
await page.click("button");
await page.waitForFunction(
  () => !document.querySelector("aside")?.className.includes("opacity-40"),
  { timeout: 100_000 }
);

for (const label of ["Twitter", "Product Hunt", "Instagram"]) {
  // Click the platform button whose text starts with label.
  await page.evaluate((lbl) => {
    const btn = [...document.querySelectorAll("aside button")].find((b) => b.textContent.startsWith(lbl));
    btn?.click();
  }, label);
  await new Promise((r) => setTimeout(r, 700));
  const info = await page.evaluate(() => {
    const c = document.querySelector("canvas");
    let exp = "throw";
    try { exp = c.toDataURL("image/png").length > 1000 ? "ok" : "empty"; } catch { exp = "TAINTED"; }
    return { w: c.width, h: c.height, exp };
  });
  console.log(`${label.padEnd(13)} canvas=${info.w}x${info.h} export=${info.exp}`);
}

// Screenshot the square IG layout to eyeball re-centering.
await page.screenshot({ path: "out/web-instagram.png" });
console.log("screenshot -> spike/out/web-instagram.png");
await browser.close();
