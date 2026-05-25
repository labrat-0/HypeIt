// Throwaway: drive the local web studio with puppeteer to verify the full
// capture -> mockup render flow visually (playwright chrome unavailable here).
import puppeteer from "puppeteer";

const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1400, height: 1000, deviceScaleFactor: 1 });
page.on("console", (m) => console.log("PAGE:", m.type(), m.text()));
page.on("pageerror", (e) => console.log("PAGEERR:", e.message));

await page.goto("https://hypeit-web.fly.dev", { waitUntil: "networkidle2" });
await page.type('input[placeholder^="https://your"]', "https://news.ycombinator.com");
await page.click("button"); // HypeIt

// Wait until the controls panel un-dims (status === "ready").
try {
  await page.waitForFunction(
    () => !document.querySelector("aside")?.className.includes("opacity-40"),
    { timeout: 100_000 }
  );
  console.log("STATUS: ready");
} catch {
  console.log("STATUS: did not reach ready in time");
}
await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: "out/web-prod.png" });
console.log("screenshot -> spike/out/web-prod.png");

// Verify the export canvas isn't tainted (toDataURL must not throw SecurityError).
const exportCheck = await page.evaluate(() => {
  const c = document.querySelector("canvas");
  try {
    const url = c.toDataURL("image/png");
    return { ok: true, bytes: url.length };
  } catch (e) {
    return { ok: false, err: String(e.message || e) };
  }
});
console.log("EXPORT toDataURL:", JSON.stringify(exportCheck));

await browser.close();
