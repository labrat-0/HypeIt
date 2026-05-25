// Share row shown after a mockup renders. The actual PNG only travels via the
// Web Share API (native sheet → any app, incl. IG/FB/X on mobile). Platform
// intent links can only prefill text + a URL, so we auto-download the PNG first
// and open the composer for the user to attach it.

import { useState } from "react";
import type { Canvas } from "fabric";
import { exportPng, exportFile } from "../lib/mockup";

const SITE = "https://hypeit.ratlabs.tech";

export function ShareBar({ canvas, title, host }: { canvas: Canvas | null; title: string; host: string }) {
  const [note, setNote] = useState("");
  const filename = `hypeit-${host}.png`;
  const text = title ? `${title} — made with HypeIt` : "Made with HypeIt";

  function download() {
    if (canvas) exportPng(canvas, filename);
  }

  async function nativeShare() {
    if (!canvas) return;
    try {
      const file = await exportFile(canvas, filename);
      // @ts-expect-error canShare(files) is not in older lib DOM types
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: "HypeIt", text });
        return;
      }
    } catch {
      /* user cancelled or unsupported — fall through to download */
    }
    download();
    flash("native share unavailable — PNG downloaded instead");
  }

  // Intent links can't carry the image; download it so the user can attach.
  function intent(url: string, label: string) {
    download();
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
    "flex items-center justify-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800";

  return (
    <div className="space-y-2">
      <button
        onClick={nativeShare}
        className="w-full rounded-md bg-zinc-100 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-white"
      >
        Share image →
      </button>

      <div className="grid grid-cols-3 gap-2">
        <button onClick={() => intent(x, "X")} className={btn}>𝕏</button>
        <button onClick={() => intent(reddit, "Reddit")} className={btn}>Reddit</button>
        <button onClick={() => intent(fb, "Facebook")} className={btn}>Facebook</button>
        <button onClick={() => intent("https://www.instagram.com/", "Instagram")} className={btn}>Instagram</button>
        <button onClick={download} className={`${btn} col-span-2`}>Export PNG</button>
      </div>

      {note && <p className="text-[10px] leading-relaxed text-zinc-500">{note}</p>}
    </div>
  );
}
