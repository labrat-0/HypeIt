// Share row shown after a mockup renders. The actual PNG only travels via the
// Web Share API (native sheet → any app, incl. IG/FB/X on mobile). Platform
// intent links can only prefill text + a URL, so we auto-download the PNG first
// and open the composer for the user to attach it.

import { useState } from "react";
import type { Canvas } from "fabric";
import { exportPng, exportFile } from "../lib/mockup";
import { claimExport, ExportDenied } from "../lib/api";
import { isPro } from "../lib/plan";

const SITE = "https://hypeit.ratlabs.tech";

function svgDataUrl(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const ICONS = {
  x: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="#000"/><path fill="#fff" d="M72.9 53.3 106.1 15H98L69.3 48.1 46.3 15H19.8l34.8 50.2L19.8 105h8.2l30.2-34.8L82.4 105h26.5L72.9 53.3Zm-10.7 12.3-3.5-5-28-39.7h11.7l22.6 32 3.5 5 29.4 41.7H86.2l-24-34Z"/></svg>`),
  reddit: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><circle cx="60" cy="60" r="60" fill="#ff4500"/><path fill="#fff" d="M96 58.5c0-5.5-4.5-10-10-10-2.6 0-5 1-6.8 2.7-4.7-3-11.1-4.9-18.2-5.2l3.1-14.7 10.2 2.2c.5 3.8 3.7 6.7 7.6 6.7 4.3 0 7.7-3.5 7.7-7.7s-3.5-7.7-7.7-7.7c-3 0-5.7 1.8-6.9 4.3l-12.4-2.6c-1.2-.3-2.3.5-2.6 1.7l-3.8 17.8c-7.2.3-13.8 2.1-18.6 5.2-1.8-1.7-4.2-2.7-6.8-2.7-5.5 0-10 4.5-10 10 0 4 2.4 7.5 5.8 9.1-.1.8-.2 1.6-.2 2.4 0 13.3 15.1 24.1 33.7 24.1S93.8 83.3 93.8 70c0-.8-.1-1.6-.2-2.4 3.9-1.4 6.4-4.9 6.4-9.1ZM41.8 65.7c0-3.4 2.8-6.1 6.1-6.1s6.1 2.8 6.1 6.1-2.8 6.1-6.1 6.1-6.1-2.8-6.1-6.1Zm33 17.4c-4.2 4.2-12.4 4.5-14.8 4.5s-10.6-.3-14.8-4.5c-.9-.9-.9-2.3 0-3.2.9-.9 2.3-.9 3.2 0 2.6 2.6 8.3 3.2 11.6 3.2s9-.6 11.6-3.2c.9-.9 2.3-.9 3.2 0 .9.9.9 2.3 0 3.2Zm-2.7-11.3c-3.4 0-6.1-2.8-6.1-6.1s2.8-6.1 6.1-6.1 6.1 2.8 6.1 6.1-2.7 6.1-6.1 6.1Z"/></svg>`),
  facebook: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="#1877f2"/><path fill="#fff" d="M74.5 67.4 77.6 48H59.1V35.4c0-5.3 2.6-10.5 10.9-10.5h8.4V8.4S70.8 7 63.5 7C48.3 7 38.4 16.2 38.4 32.9V48H21.6v19.4h16.8V114h20.7V67.4h15.4Z"/></svg>`),
  instagram: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="18" x2="102" y1="102" y2="18" gradientUnits="userSpaceOnUse"><stop stop-color="#feda75"/><stop offset=".28" stop-color="#fa7e1e"/><stop offset=".55" stop-color="#d62976"/><stop offset=".78" stop-color="#962fbf"/><stop offset="1" stop-color="#4f5bd5"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="url(#g)"/><path fill="#fff" d="M60 35c-13.8 0-25 11.2-25 25s11.2 25 25 25 25-11.2 25-25-11.2-25-25-25Zm0 39c-7.7 0-14-6.3-14-14s6.3-14 14-14 14 6.3 14 14-6.3 14-14 14Zm27-40a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z"/><path fill="#fff" fill-rule="evenodd" d="M34 16h52c9.9 0 18 8.1 18 18v52c0 9.9-8.1 18-18 18H34c-9.9 0-18-8.1-18-18V34c0-9.9 8.1-18 18-18Zm0 10c-4.4 0-8 3.6-8 8v52c0 4.4 3.6 8 8 8h52c4.4 0 8-3.6 8-8V34c0-4.4-3.6-8-8-8H34Z" clip-rule="evenodd"/></svg>`),
  download: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="#18181b"/><path fill="#fff" d="M66 18v45.5l14.4-14.4 8.5 8.5L60 86.5 31.1 57.6l8.5-8.5L54 63.5V18h12ZM28 94h64v12H28V94Z"/></svg>`),
};

export function ShareBar({ canvas, title, host }: { canvas: Canvas | null; title: string; host: string }) {
  const [note, setNote] = useState("");
  const [hiRes, setHiRes] = useState(false); // Pro: 4x export
  const filename = `hypeit-${host}.png`;
  const text = title ? `${title} — made with HypeIt` : "Made with HypeIt";
  const multiplier = hiRes && isPro() ? 4 : 2;

  // Claim an export from the server gate (Pro-only). True = allowed; false after
  // flashing the deny reason (sign in / upgrade).
  async function claim(): Promise<boolean> {
    try {
      await claimExport();
      return true;
    } catch (e) {
      flash(e instanceof ExportDenied ? e.message : "Export failed — try again.");
      return false;
    }
  }

  async function download() {
    if (!canvas || !(await claim())) return;
    exportPng(canvas, filename, multiplier);
  }

  async function nativeShare() {
    if (!canvas || !(await claim())) return;
    try {
      const file = await exportFile(canvas, filename, multiplier);
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: "HypeIt", text });
        return;
      }
    } catch {
      /* user cancelled or unsupported — fall through to download */
    }
    exportPng(canvas, filename, multiplier);
    flash("native share unavailable — PNG downloaded instead");
  }

  // Intent links can't carry the image; download it so the user can attach.
  async function intent(url: string, label: string) {
    if (!canvas || !(await claim())) return;
    exportPng(canvas, filename, multiplier);
    window.open(url, "_blank", "noopener,noreferrer");
    flash(`PNG downloaded — attach it in ${label}`);
  }

  function flash(msg: string) {
    setNote(msg);
    setTimeout(() => setNote(""), 4000);
  }

  const x = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(SITE)}`;
  const reddit = `https://www.reddit.com/submit?url=${encodeURIComponent(SITE)}&title=${encodeURIComponent(title || "Made with HypeIt")}`;
  const fb = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(SITE)}`;

  const btn =
    "flex h-10 items-center justify-center rounded-md border border-zinc-800 bg-zinc-900 transition hover:border-zinc-600 hover:bg-zinc-800";
  const icon = "h-5 w-5 rounded-sm";

  return (
    <div className="space-y-2">
      <button
        onClick={nativeShare}
        className="w-full rounded-md bg-zinc-100 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-white"
      >
        Share image →
      </button>

      <div className="grid grid-cols-3 gap-2">
        <button onClick={() => intent(x, "X")} className={btn} title="Share to X"><img src={ICONS.x} alt="X" className={icon} /></button>
        <button onClick={() => intent(reddit, "Reddit")} className={btn} title="Share to Reddit"><img src={ICONS.reddit} alt="Reddit" className={icon} /></button>
        <button onClick={() => intent(fb, "Facebook")} className={btn} title="Share to Facebook"><img src={ICONS.facebook} alt="Facebook" className={icon} /></button>
        <button onClick={() => intent("https://www.instagram.com/", "Instagram")} className={btn} title="Open Instagram"><img src={ICONS.instagram} alt="Instagram" className={icon} /></button>
        <button onClick={download} className={`${btn} col-span-2`} title="Export PNG"><img src={ICONS.download} alt="Export PNG" className={icon} /></button>
      </div>

      {isPro() && (
        <button
          onClick={() => setHiRes((v) => !v)}
          className={`w-full rounded-md border px-2 py-1.5 text-[11px] font-semibold transition ${hiRes ? "border-amber-500 bg-amber-500/15 text-amber-300" : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600"}`}
          title="Export resolution"
        >
          {hiRes ? "4K export · on" : "Hi-res 4× export · off"}
        </button>
      )}

      {note && <p className="text-[10px] leading-relaxed text-zinc-500">{note}</p>}
    </div>
  );
}
