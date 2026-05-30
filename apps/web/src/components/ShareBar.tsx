// Share row shown after a mockup renders. The actual PNG only travels via the
// Web Share API (native sheet → any app, incl. IG/FB/X on mobile). Platform
// intent links can only prefill text + a URL, so we auto-download the PNG first
// and open the composer for the user to attach it.

import { useState } from "react";
import type { Canvas } from "fabric";
import { exportPng, exportFile } from "../lib/mockup";
import { claimExport, ExportDenied } from "../lib/api";
import { isPro } from "../lib/plan";
import { publicSiteUrl, SHARE_ICONS } from "../lib/social";

export function ShareBar({ canvas, title, host }: { canvas: Canvas | null; title: string; host: string }) {
  const [note, setNote] = useState("");
  const [hiRes, setHiRes] = useState(false); // Pro: 4x export
  const filename = `hypeit-${host}.png`;
  const text = title ? `${title} — made with HypeIt` : "Made with HypeIt";
  const site = publicSiteUrl();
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

  const x = `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(site)}`;
  const reddit = `https://www.reddit.com/submit?url=${encodeURIComponent(site)}&title=${encodeURIComponent(title || "Made with HypeIt")}`;
  const fb = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(site)}`;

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
        <button onClick={() => intent(x, "X")} className={btn} title="Share to X"><img src={SHARE_ICONS.x} alt="X" className={icon} /></button>
        <button onClick={() => intent(reddit, "Reddit")} className={btn} title="Share to Reddit"><img src={SHARE_ICONS.reddit} alt="Reddit" className={icon} /></button>
        <button onClick={() => intent(fb, "Facebook")} className={btn} title="Share to Facebook"><img src={SHARE_ICONS.facebook} alt="Facebook" className={icon} /></button>
        <button onClick={() => intent("https://www.instagram.com/", "Instagram")} className={btn} title="Open Instagram"><img src={SHARE_ICONS.instagram} alt="Instagram" className={icon} /></button>
        <button onClick={download} className={`${btn} col-span-2`} title="Export PNG"><img src={SHARE_ICONS.download} alt="Export PNG" className={icon} /></button>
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
