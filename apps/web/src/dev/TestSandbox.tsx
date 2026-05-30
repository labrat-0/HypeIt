// Local-only visual sandbox for the mockup compositor. Not linked anywhere in
// the product — open /test in dev to exercise zoom / rotation / 3D tilt / frames
// / backgrounds / presets against a synthetic screenshot, with no URL capture
// and no API calls. Lets us see every rendering change instantly + safely.

import { useEffect, useMemo, useRef, useState } from "react";
import type { Canvas } from "fabric";
import { createStudio, renderMockup, drawMotionBackground, type MockupOptions, type BgStyle, type BgMotion, type FrameKind, type PlatformKey } from "../lib/mockup";
import { PRESETS, type Preset } from "../lib/presets";

const BG_STYLES: BgStyle[] = ["gradient", "solid", "radial", "grid", "burst", "glass", "dots", "vignette", "neon", "mesh"];
const MOTIONS: BgMotion[] = ["none", "aurora", "sparkle", "lightning", "sweep", "grain", "starfield", "confetti", "colorcycle", "neonwave", "colorrays", "dotdrift", "dotwave", "dotscan", "fireworks", "ripple"];
const FRAMES: FrameKind[] = ["phone", "tablet", "browser"];
const PLATFORMS: PlatformKey[] = ["twitter", "producthunt", "instagram"];

// Draw a fake app UI to a canvas → data URL. Gives the compositor something
// realistic to clip/scale/rotate without hitting the scraper.
function fakeShot(w: number, h: number): string {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#1e293b");
  g.addColorStop(1, "#0f172a");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Top bar.
  ctx.fillStyle = "#6366f1";
  ctx.fillRect(0, 0, w, Math.round(h * 0.12));
  ctx.fillStyle = "#e2e8f0";
  ctx.font = `700 ${Math.round(w * 0.06)}px system-ui, sans-serif`;
  ctx.fillText("Acme", Math.round(w * 0.06), Math.round(h * 0.08));
  // Hero block.
  ctx.fillStyle = "#334155";
  ctx.fillRect(Math.round(w * 0.06), Math.round(h * 0.16), Math.round(w * 0.88), Math.round(h * 0.28));
  ctx.fillStyle = "#f8fafc";
  ctx.font = `800 ${Math.round(w * 0.075)}px system-ui, sans-serif`;
  ctx.fillText("Ship faster.", Math.round(w * 0.1), Math.round(h * 0.31));
  // Card rows.
  for (let i = 0; i < 4; i++) {
    const y = Math.round(h * (0.5 + i * 0.11));
    ctx.fillStyle = i % 2 ? "#1f2937" : "#374151";
    ctx.fillRect(Math.round(w * 0.06), y, Math.round(w * 0.88), Math.round(h * 0.08));
    ctx.fillStyle = "#10b981";
    ctx.fillRect(Math.round(w * 0.08), y + Math.round(h * 0.02), Math.round(w * 0.12), Math.round(h * 0.04));
  }
  return c.toDataURL("image/png");
}

export default function TestSandbox() {
  // Mirror the App's live preview: a 3-canvas stack (backdrop → motion → device)
  // so motion composites BEHIND the device exactly as the studio does — no API.
  const bgCanvasEl = useRef<HTMLCanvasElement>(null);
  const fgCanvasEl = useRef<HTMLCanvasElement>(null);
  const overlayEl = useRef<HTMLCanvasElement>(null);
  const bgStudio = useRef<Canvas | null>(null);
  const fgStudio = useRef<Canvas | null>(null);

  const mobileShot = useMemo(() => fakeShot(780, 1688), []);
  const desktopShot = useMemo(() => fakeShot(1280, 800), []);
  const fakeAvatar = useMemo(() => fakeShot(200, 200), []);

  // Initial state can be seeded from the query string (?rot=20&zoom=1.5&frame=browser
  // &bg=neon&tilt=1) so a render state is shareable / scriptable for testing.
  const q = new URLSearchParams(window.location.search);
  const [zoom, setZoom] = useState(parseFloat(q.get("zoom") ?? "1"));
  const [rotation, setRotation] = useState(parseInt(q.get("rot") ?? "0"));
  const [tilt3d, setTilt3d] = useState(q.get("tilt") === "1");
  const [frame, setFrame] = useState<FrameKind>((q.get("frame") as FrameKind) ?? "phone");
  const [background, setBackground] = useState<BgStyle>((q.get("bg") as BgStyle) ?? "gradient");
  const [platform, setPlatform] = useState<PlatformKey>("twitter");
  const [colors, setColors] = useState<[string, string]>(["#27272a", "#09090b"]);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [social, setSocial] = useState(q.get("social") === "1");
  const [cardTheme, setCardTheme] = useState<"light" | "dark">("dark");
  const [motion, setMotion] = useState<BgMotion>((q.get("motion") as BgMotion) ?? "none");

  useEffect(() => {
    if (bgCanvasEl.current && !bgStudio.current) bgStudio.current = createStudio(bgCanvasEl.current);
    if (fgCanvasEl.current && !fgStudio.current) fgStudio.current = createStudio(fgCanvasEl.current);
    return () => {
      bgStudio.current?.dispose();
      fgStudio.current?.dispose();
      bgStudio.current = fgStudio.current = null;
    };
  }, []);

  // Render the backdrop + device into the two stacked canvases (same split the
  // App preview and GIF/MP4 export use). Motion plays live on the overlay between.
  useEffect(() => {
    if (!bgStudio.current || !fgStudio.current) return;
    const screenshot = frame === "phone" ? mobileShot : desktopShot;
    // ?grid=1&scales=1,0.7,1.3,1 exercises the combined-grid path + per-device sizing.
    const gridN = parseInt(q.get("grid") ?? "0");
    const gridScales = (q.get("scales") ?? "").split(",").map((s) => parseFloat(s));
    const gridItems = gridN > 1
      ? Array.from({ length: Math.min(4, gridN) }, (_, i) => ({
          frame: (i % 2 ? "browser" : "phone") as FrameKind,
          screenshot: i % 2 ? desktopShot : mobileShot,
          scale: Number.isFinite(gridScales[i]) ? gridScales[i] : 1,
        }))
      : undefined;
    const opts: MockupOptions = {
      screenshot, colors, platform, frame: gridItems ? "browser" : frame, background, zoom, rotation, tilt3d,
      gridItems,
      title: social ? undefined : "Ship faster with Acme", titlePos: "bottom", deviceShadow: 1,
      socialCard: social ? {
        network: "x", theme: cardTheme, name: "Acme", handle: "acmehq", verified: true,
        body: "We just shipped Acme — ship faster with zero config. Live now \u{1F680}",
        avatar: fakeAvatar, embedScreenshot: true, replies: 42, reposts: 318, likes: 2400,
      } : undefined,
    };
    (async () => {
      await renderMockup(bgStudio.current!, { ...opts, layer: "bg" });
      await renderMockup(fgStudio.current!, { ...opts, layer: "fg" });
    })();
  }, [zoom, rotation, tilt3d, frame, background, platform, colors, social, cardTheme, mobileShot, desktopShot, fakeAvatar]);

  // Live motion on the middle overlay — identical loop to the App preview.
  useEffect(() => {
    const overlay = overlayEl.current;
    if (!overlay || motion === "none") {
      const ctx = overlay?.getContext("2d");
      if (ctx && overlay) ctx.clearRect(0, 0, overlay.width, overlay.height);
      return;
    }
    const ctx = overlay.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const PERIOD = 2600;
    const start = performance.now();
    const frameTick = () => {
      const cssW = overlay.clientWidth, cssH = overlay.clientHeight;
      if (cssW > 0 && cssH > 0) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const bw = Math.round(cssW * dpr), bh = Math.round(cssH * dpr);
        if (overlay.width !== bw || overlay.height !== bh) { overlay.width = bw; overlay.height = bh; }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);
        const t = ((performance.now() - start) % PERIOD) / PERIOD;
        drawMotionBackground(ctx, motion, t, cssW, cssH, 0.9, colors);
      }
      raf = requestAnimationFrame(frameTick);
    };
    raf = requestAnimationFrame(frameTick);
    return () => cancelAnimationFrame(raf);
  }, [motion, colors]);

  function applyPreset(p: Preset) {
    setBackground(p.background);
    setZoom(p.zoom);
    setRotation(p.rotation ?? 0);
    setTilt3d(p.tilt3d ?? false);
    if (p.colors) setColors(p.colors);
    setActivePreset(p.name);
  }

  const btn = (on: boolean) =>
    `text-xs rounded px-2 py-1.5 border capitalize transition ${on ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-200 p-6 flex gap-6">
      <div className="flex-1 flex items-center justify-center">
        <div className="relative w-full max-w-[1100px] rounded-lg border border-zinc-800 shadow-2xl overflow-hidden">
          {/* Backdrop — in-flow, defines the responsive box. */}
          <div className="relative z-0 [&_.canvas-container]:!w-full [&_canvas]:!w-full [&_canvas]:!h-auto">
            <canvas ref={bgCanvasEl} />
          </div>
          {/* Live motion — between backdrop and device. */}
          <canvas ref={overlayEl} className="pointer-events-none absolute inset-0 z-10" />
          {/* Device + overlays (transparent bg) — on top. */}
          <div className="pointer-events-none absolute inset-0 z-20 [&_.canvas-container]:!w-full [&_canvas]:!w-full [&_canvas]:!h-auto">
            <canvas ref={fgCanvasEl} />
          </div>
        </div>
      </div>

      <div className="w-72 shrink-0 space-y-4 overflow-y-auto max-h-[90vh]">
        <h1 className="text-sm font-bold text-zinc-100">Mockup Sandbox <span className="text-zinc-500">/test</span></h1>

        <div>
          <label className="text-xs text-zinc-500 block mb-1">Device size · {(zoom * 100).toFixed(0)}%</label>
          <input type="range" min="0.5" max="2" step="0.05" value={zoom} onChange={(e) => setZoom(parseFloat(e.target.value))} className="w-full" />
        </div>
        <div>
          <label className="text-xs text-zinc-500 block mb-1">Rotation · {rotation}°</label>
          <input type="range" min="-30" max="30" step="1" value={rotation} onChange={(e) => setRotation(parseInt(e.target.value))} className="w-full" />
        </div>
        <div className="flex items-center justify-between">
          <label className="text-xs text-zinc-500">3D tilt</label>
          <button onClick={() => setTilt3d((v) => !v)} className={btn(tilt3d)}>{tilt3d ? "On" : "Off"}</button>
        </div>

        <div className="rounded border border-zinc-800 p-2 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-zinc-300">Social card</label>
            <button onClick={() => setSocial((v) => !v)} className={btn(social)}>{social ? "On" : "Off"}</button>
          </div>
          {social && (
            <div className="grid grid-cols-2 gap-1">
              {(["dark", "light"] as const).map((t) => (
                <button key={t} onClick={() => setCardTheme(t)} className={btn(cardTheme === t)}>{t}</button>
              ))}
            </div>
          )}
        </div>

        <div>
          <label className="text-xs text-zinc-500 block mb-1">Frame</label>
          <div className="grid grid-cols-3 gap-1">
            {FRAMES.map((f) => <button key={f} onClick={() => setFrame(f)} className={btn(frame === f)}>{f}</button>)}
          </div>
        </div>

        <div>
          <label className="text-xs text-zinc-500 block mb-1">Platform</label>
          <div className="grid grid-cols-3 gap-1">
            {PLATFORMS.map((p) => <button key={p} onClick={() => setPlatform(p)} className={btn(platform === p)}>{p === "producthunt" ? "PH" : p}</button>)}
          </div>
        </div>

        <div>
          <label className="text-xs text-zinc-500 block mb-1">Backdrop</label>
          <div className="grid grid-cols-3 gap-1">
            {BG_STYLES.map((b) => <button key={b} onClick={() => setBackground(b)} className={btn(background === b)}>{b}</button>)}
          </div>
        </div>

        <div>
          <label className="text-xs text-zinc-500 block mb-1">Motion (one frame @ t=0.5)</label>
          <div className="grid grid-cols-3 gap-1">
            {MOTIONS.map((m) => <button key={m} onClick={() => setMotion(m)} className={btn(motion === m)}>{m}</button>)}
          </div>
        </div>

        <div>
          <label className="text-xs text-zinc-500 block mb-1">Presets</label>
          <div className="grid grid-cols-3 gap-1">
            {PRESETS.map((p) => (
              <button key={p.name} onClick={() => applyPreset(p)} className={`relative ${btn(activePreset === p.name)}`}>
                {p.name}
                {p.pro && <span className="absolute -top-1 -right-1 rounded bg-amber-400 px-1 text-[7px] font-bold text-amber-950">PRO</span>}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
