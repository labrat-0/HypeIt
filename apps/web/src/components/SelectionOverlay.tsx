import { useRef, useState } from "react";
import type { Crop } from "../lib/mockup";

// Drag a rectangle over the screenshot to pick the isolate region. Emits a
// normalized (0..1) crop. Read-only preview of the capture; no canvas needed.
export function SelectionOverlay({
  src,
  crop,
  onChange,
}: {
  src: string;
  crop: Crop;
  onChange: (c: Crop) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  function norm(e: React.MouseEvent | MouseEvent) {
    const r = box.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  }

  function onDown(e: React.MouseEvent) {
    e.preventDefault();
    const start = norm(e);
    setDragging(true);

    const move = (ev: MouseEvent) => {
      const p = norm(ev);
      onChange({
        x: Math.min(start.x, p.x),
        y: Math.min(start.y, p.y),
        w: Math.abs(p.x - start.x),
        h: Math.abs(p.y - start.y),
      });
    };
    const up = () => {
      setDragging(false);
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  const pct = (n: number) => `${n * 100}%`;

  return (
    <div className="mb-3">
      <p className="text-xs text-zinc-500 mb-1">Drag to select the region to isolate</p>
      <div
        ref={box}
        onMouseDown={onDown}
        className="relative inline-block max-w-full cursor-crosshair select-none border border-zinc-800 rounded overflow-hidden"
      >
        <img src={src} alt="capture" className="block max-w-full max-h-[320px] w-auto" draggable={false} />
        <div className="absolute inset-0 bg-black/40 pointer-events-none" />
        {crop.w > 0 && crop.h > 0 && (
          <div
            className={`absolute border-2 ${dragging ? "border-zinc-200" : "border-zinc-300"} pointer-events-none`}
            style={{
              left: pct(crop.x),
              top: pct(crop.y),
              width: pct(crop.w),
              height: pct(crop.h),
              boxShadow: "0 0 0 9999px rgba(0,0,0,0.0)",
              background: "transparent",
              backdropFilter: "none",
            }}
          >
            {/* clear window: punch through the dim layer */}
            <div className="absolute inset-0" style={{ outline: "9999px solid rgba(0,0,0,0.35)" }} />
          </div>
        )}
      </div>
    </div>
  );
}
