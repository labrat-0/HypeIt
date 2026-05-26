// Terminal-brutalism capture loader. Shown over the canvas while a capture is in
// flight. Cycles staged messages and reflects the live poll status (`tick`).

import { useEffect, useState } from "react";

const STAGES = [
  "resolving host",
  "waking capture worker",
  "loading page",
  "dismissing consent walls",
  "grabbing screenshots",
  "extracting brand",
  "rendering mockup",
];

export function CaptureLoader({ tick }: { tick: string }) {
  const [stage, setStage] = useState(0);

  // Advance through the staged messages on a timer; the real job status (`tick`)
  // is shown verbatim beneath so the user sees genuine progress, not just theater.
  useEffect(() => {
    const id = setInterval(() => setStage((s) => Math.min(s + 1, STAGES.length - 1)), 1600);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 py-20 px-6">
      {/* Scanline sweep */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-zinc-100/10 to-transparent animate-scan" />

      <div className="mx-auto max-w-md font-mono text-sm">
        <div className="text-zinc-300">
          <span className="text-zinc-600">$</span> hypeit capture
          <span className="ml-0.5 inline-block w-2 animate-blink bg-zinc-100 align-middle" style={{ height: "1em" }} />
        </div>

        <ul className="mt-4 space-y-1 text-xs">
          {STAGES.map((s, i) => (
            <li
              key={s}
              className={
                i < stage ? "text-zinc-500" : i === stage ? "text-zinc-100" : "text-zinc-700"
              }
            >
              <span className="mr-2">
                {i < stage ? "✓" : i === stage ? "▸" : "·"}
              </span>
              {s}
              {i < stage && "…"}
            </li>
          ))}
        </ul>

        {/* Indeterminate progress bar */}
        <div className="relative mt-5 h-1 overflow-hidden rounded bg-zinc-800">
          <span className="absolute top-0 h-full rounded bg-zinc-100 animate-indeterminate" />
        </div>

        {tick && <p className="mt-3 text-[10px] uppercase tracking-widest text-zinc-600">status: {tick}</p>}

        <p className="mt-4 border-t border-amber-400/30 pt-3 text-[11px] leading-relaxed text-amber-400">
          # heavy sites can be slow or block bots. if a page errors, just HypeIt
          again — it usually works on a retry.
        </p>
      </div>
    </div>
  );
}
