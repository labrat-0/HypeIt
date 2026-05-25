import { useRef, type WheelEvent } from "react";
import type { BgMotion } from "../lib/mockup";

export interface LookItem {
  name: string;
  kind: "pack" | "style" | "motion";
  swatch: { colors: [string, string]; motion: BgMotion };
  pro?: boolean;
  apply: () => void;
}

// One swipeable strip of look tiles. Drives selection via touch swipe (native
// scroll-snap), trackpad, mouse wheel (vertical delta -> horizontal scroll), and
// prev/next arrows. Picking a tile applies the full look and the live preview
// (incl. animated motion) updates from the parent's state.
export function LooksCarousel({ items, activeName, onPick }: {
  items: LookItem[];
  activeName: string | null;
  onPick: (item: LookItem) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);

  const step = (dir: 1 | -1) => {
    const el = strip.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(160, el.clientWidth * 0.8), behavior: "smooth" });
  };

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    const el = strip.current;
    if (!el) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
    }
  };

  return (
    <div className="relative">
      <div
        ref={strip}
        onWheel={onWheel}
        className="flex gap-2 overflow-x-auto scroll-smooth snap-x snap-mandatory pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((item) => {
          const active = item.name === activeName;
          return (
            <button
              key={`${item.kind}-${item.name}`}
              onClick={() => onPick(item)}
              title={`${item.name}${item.pro ? " (Pro)" : ""}`}
              className={`group relative shrink-0 snap-start w-[84px] overflow-hidden rounded-lg border text-left transition ${active ? "border-zinc-100 ring-1 ring-zinc-100" : "border-zinc-800 hover:border-zinc-500"}`}
            >
              <span
                className="block h-12 w-full"
                style={{ background: `linear-gradient(135deg, ${item.swatch.colors[0]}, ${item.swatch.colors[1]})` }}
              >
                {item.swatch.motion !== "none" && (
                  <span className="absolute right-1 top-1 rounded bg-black/40 px-1 text-[8px] uppercase tracking-wide text-white/80">
                    {item.swatch.motion}
                  </span>
                )}
                {item.pro && (
                  <span className="absolute left-1 top-1 rounded bg-amber-400/90 px-1 text-[8px] font-bold text-amber-950">PRO</span>
                )}
              </span>
              <span className="flex items-center justify-between gap-1 bg-zinc-950 px-1.5 py-1 text-[10px] font-semibold text-zinc-200">
                <span className="truncate">{item.name}</span>
              </span>
            </button>
          );
        })}
      </div>

      <button
        onClick={() => step(-1)}
        aria-label="Previous looks"
        className="absolute left-0 top-6 -translate-y-1/2 rounded-full border border-zinc-700 bg-zinc-950/90 px-1.5 py-0.5 text-xs text-zinc-200 shadow hover:border-zinc-400"
      >
        ‹
      </button>
      <button
        onClick={() => step(1)}
        aria-label="Next looks"
        className="absolute right-0 top-6 -translate-y-1/2 rounded-full border border-zinc-700 bg-zinc-950/90 px-1.5 py-0.5 text-xs text-zinc-200 shadow hover:border-zinc-400"
      >
        ›
      </button>
    </div>
  );
}
