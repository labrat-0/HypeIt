import { useEffect, useRef, useState } from "react";
import { Canvas } from "fabric";
import { capture, fetchFavicon, type CaptureResult } from "./lib/api";
import { createStudio, renderMockup, exportGif, PLATFORMS, TITLE_FONTS, type PlatformKey, type FrameKind, type Crop, type BgStyle, type TitleFont, type AnimationEffect } from "./lib/mockup";
import { PRESETS, type Preset } from "./lib/presets";
import { SelectionOverlay } from "./components/SelectionOverlay";
import { CaptureLoader } from "./components/CaptureLoader";
import { ShareBar } from "./components/ShareBar";

type Status = "idle" | "capturing" | "ready" | "error";
type LogoPosition = { x: number; y: number; scale: number; opacity: number };
type Offset = { x: number; y: number };

function svgDataUrl(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const SOCIAL_LOGOS = [
  {
    name: "X",
    dataUrl: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="#000"/><path fill="#fff" d="M72.9 53.3 106.1 15H98L69.3 48.1 46.3 15H19.8l34.8 50.2L19.8 105h8.2l30.2-34.8L82.4 105h26.5L72.9 53.3Zm-10.7 12.3-3.5-5-28-39.7h11.7l22.6 32 3.5 5 29.4 41.7H86.2l-24-34Z"/></svg>`),
  },
  {
    name: "Product Hunt",
    dataUrl: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><circle cx="60" cy="60" r="60" fill="#da552f"/><path fill="#fff" d="M45 90V30h23c12.2 0 21 8.5 21 20.5S80.2 71 68 71H57v19H45Zm12-30h10.4c5.8 0 9.6-3.7 9.6-9.5S73.2 41 67.4 41H57v19Z"/></svg>`),
  },
  {
    name: "Instagram",
    dataUrl: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="18" x2="102" y1="102" y2="18" gradientUnits="userSpaceOnUse"><stop stop-color="#feda75"/><stop offset=".28" stop-color="#fa7e1e"/><stop offset=".55" stop-color="#d62976"/><stop offset=".78" stop-color="#962fbf"/><stop offset="1" stop-color="#4f5bd5"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="url(#g)"/><path fill="#fff" d="M60 35c-13.8 0-25 11.2-25 25s11.2 25 25 25 25-11.2 25-25-11.2-25-25-25Zm0 39c-7.7 0-14-6.3-14-14s6.3-14 14-14 14 6.3 14 14-6.3 14-14 14Zm27-40a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z"/><path fill="#fff" fill-rule="evenodd" d="M34 16h52c9.9 0 18 8.1 18 18v52c0 9.9-8.1 18-18 18H34c-9.9 0-18-8.1-18-18V34c0-9.9 8.1-18 18-18Zm0 10c-4.4 0-8 3.6-8 8v52c0 4.4 3.6 8 8 8h52c4.4 0 8-3.6 8-8V34c0-4.4-3.6-8-8-8H34Z" clip-rule="evenodd"/></svg>`),
  },
  {
    name: "LinkedIn",
    dataUrl: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="18" fill="#0a66c2"/><path fill="#fff" d="M31 48h17v47H31V48Zm8.5-23c5.4 0 9.5 3.8 9.5 8.8 0 4.9-4.1 8.8-9.6 8.8S30 38.7 30 33.8C30 28.8 34.1 25 39.5 25ZM56 48h16v6.4h.2C74.4 50.3 80 47 87.6 47 104 47 107 57.8 107 71.8V95H90V74.4c0-4.9-.1-11.2-6.8-11.2-6.9 0-7.9 5.3-7.9 10.9V95H56V48Z"/></svg>`),
  },
  {
    name: "Facebook",
    dataUrl: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="#1877f2"/><path fill="#fff" d="M74.5 67.4 77.6 48H59.1V35.4c0-5.3 2.6-10.5 10.9-10.5h8.4V8.4S70.8 7 63.5 7C48.3 7 38.4 16.2 38.4 32.9V48H21.6v19.4h16.8V114h20.7V67.4h15.4Z"/></svg>`),
  },
  {
    name: "Reddit",
    dataUrl: svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><circle cx="60" cy="60" r="60" fill="#ff4500"/><path fill="#fff" d="M96 58.5c0-5.5-4.5-10-10-10-2.6 0-5 1-6.8 2.7-4.7-3-11.1-4.9-18.2-5.2l3.1-14.7 10.2 2.2c.5 3.8 3.7 6.7 7.6 6.7 4.3 0 7.7-3.5 7.7-7.7s-3.5-7.7-7.7-7.7c-3 0-5.7 1.8-6.9 4.3l-12.4-2.6c-1.2-.3-2.3.5-2.6 1.7l-3.8 17.8c-7.2.3-13.8 2.1-18.6 5.2-1.8-1.7-4.2-2.7-6.8-2.7-5.5 0-10 4.5-10 10 0 4 2.4 7.5 5.8 9.1-.1.8-.2 1.6-.2 2.4 0 13.3 15.1 24.1 33.7 24.1S93.8 83.3 93.8 70c0-.8-.1-1.6-.2-2.4 3.9-1.4 6.4-4.9 6.4-9.1ZM41.8 65.7c0-3.4 2.8-6.1 6.1-6.1s6.1 2.8 6.1 6.1-2.8 6.1-6.1 6.1-6.1-2.8-6.1-6.1Zm33 17.4c-4.2 4.2-12.4 4.5-14.8 4.5s-10.6-.3-14.8-4.5c-.9-.9-.9-2.3 0-3.2.9-.9 2.3-.9 3.2 0 2.6 2.6 8.3 3.2 11.6 3.2s9-.6 11.6-3.2c.9-.9 2.3-.9 3.2 0 .9.9.9 2.3 0 3.2Zm-2.7-11.3c-3.4 0-6.1-2.8-6.1-6.1s2.8-6.1 6.1-6.1 6.1 2.8 6.1 6.1-2.7 6.1-6.1 6.1Z"/></svg>`),
  },
];

function rgbParts(c: string): [number, number, number] {
  if (c.startsWith("#")) {
    const h = c.slice(1);
    const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h.slice(0, 6), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = c.match(/\d+/g);
  return m && m.length >= 3 ? [+m[0], +m[1], +m[2]] : [39, 39, 42];
}
const luma = ([r, g, b]: [number, number, number]) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;
const toRgb = ([r, g, b]: number[]) => `rgb(${r | 0}, ${g | 0}, ${b | 0})`;
const scaleRgb = (p: [number, number, number], f: number) => p.map((v) => Math.max(0, Math.min(255, v * f))) as unknown as number[];

function pickColors(palette: string[]): [string, string] {
  const base = rgbParts(palette[0] ?? "#27272a");
  const top = luma(base) > 0.7 ? toRgb(scaleRgb(base, 0.85)) : palette[0] ?? "#27272a";
  const bottom = toRgb(scaleRgb(base, luma(base) > 0.5 ? 0.35 : 0.45));
  return [top, bottom];
}

function toHex(c: string): string {
  if (c.startsWith("#")) return c.slice(0, 7);
  const m = c.match(/\d+/g);
  if (!m || m.length < 3) return "#000000";
  return "#" + m.slice(0, 3).map((n) => (+n).toString(16).padStart(2, "0")).join("");
}

export default function App() {
  const canvasEl = useRef<HTMLCanvasElement>(null);
  const studio = useRef<Canvas | null>(null);
  const captureRun = useRef(0);

  const [url, setUrl] = useState("");
  const [extraUrls, setExtraUrls] = useState<string[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [tick, setTick] = useState("");
  const [error, setError] = useState("");

  // Gallery model: one capture per URL. `frames[i]` is that page's frame.
  // `activeSlide` selects which renders in the editor; === captures.length means
  // the "combined" grid slide (only when >1 capture).
  const [captures, setCaptures] = useState<CaptureResult[]>([]);
  const [frames, setFrames] = useState<FrameKind[]>([]);
  const [activeSlide, setActiveSlide] = useState(0);

  // Global style (applies to every slide).
  const [colors, setColors] = useState<[string, string]>(["#27272a", "#09090b"]);
  const [title, setTitle] = useState("");
  const [logo, setLogo] = useState<string | null>(null);
  const [logoPos, setLogoPos] = useState<LogoPosition>({ x: 0, y: 0, scale: 1, opacity: 1 });
  const [titleOffset, setTitleOffset] = useState<Offset>({ x: 0, y: 0 });
  const [titleShadow, setTitleShadow] = useState(1);
  const [platform, setPlatform] = useState<PlatformKey>("twitter");
  const [crop, setCrop] = useState<Crop>({ x: 0.3, y: 0.25, w: 0.4, h: 0.3 });
  const [background, setBackground] = useState<BgStyle>("gradient");
  const [deviceShadow, setDeviceShadow] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [titlePos, setTitlePos] = useState<"top" | "bottom">("top");
  const [titleFont, setTitleFont] = useState<TitleFont>("mono");
  const [titleColor, setTitleColor] = useState("#fafafa");
  const [animationEffect, setAnimationEffect] = useState<AnimationEffect>("float");
  const [exportingGif, setExportingGif] = useState(false);
  const [showControls, setShowControls] = useState(false);

  const primary = captures[0] ?? null;
  const isCombined = captures.length > 1 && activeSlide >= captures.length;
  const activeCapture = isCombined ? null : captures[activeSlide] ?? null;
  const activeFrame = frames[activeSlide] ?? "phone";

  function setActiveFrame(f: FrameKind) {
    setFrames((cur) => cur.map((x, i) => (i === activeSlide ? f : x)));
  }
  function moveLogo(dx: number, dy: number) {
    setLogoPos((cur) => ({ ...cur, x: cur.x + dx, y: cur.y + dy }));
  }
  function applyFrameMix(mix: FrameKind[]) {
    setFrames((cur) => cur.map((_frame, i) => mix[i % mix.length]));
  }
  function applyPreset(p: Preset) {
    setBackground(p.background);
    setTitleFont(p.titleFont);
    setTitleColor(p.titleColor);
    setTitlePos(p.titlePos);
    setDeviceShadow(p.deviceShadow);
    setZoom(p.zoom);
    if (p.colors) setColors(p.colors);
  }

  useEffect(() => {
    if (canvasEl.current && !studio.current) studio.current = createStudio(canvasEl.current);
    return () => {
      studio.current?.dispose();
      studio.current = null;
    };
  }, []);

  // Re-render the active slide whenever inputs change.
  useEffect(() => {
    if (status !== "ready" || captures.length === 0 || !studio.current) return;
    const common = {
      colors, title, logo, logoPos, titleShadow, platform, crop,
      background, deviceShadow, zoom, titlePos, titleFont, titleColor, titleOffset,
    };
    if (isCombined) {
      const gridItems = captures.map((c, i) => {
        const frame = frames[i] ?? "browser";
        return { frame, screenshot: frame === "phone" ? c.shots.mobile : c.shots.desktop };
      });
      renderMockup(studio.current, { ...common, screenshot: gridItems[0].screenshot, gridItems, frame: "browser" });
    } else {
      const c = captures[activeSlide] ?? captures[0];
      const f = frames[activeSlide] ?? "phone";
      const screenshot = f === "phone" ? c.shots.mobile : c.shots.desktop;
      renderMockup(studio.current, { ...common, screenshot, frame: f });
    }
  }, [status, captures, frames, activeSlide, isCombined, colors, title, logo, logoPos, titleShadow, platform, crop, background, deviceShadow, zoom, titlePos, titleFont, titleColor, titleOffset]);

  async function onCapture() {
    if (!/^https?:\/\//i.test(url)) {
      setStatus("error");
      setError("Enter a full URL (https://…)");
      return;
    }
    const run = ++captureRun.current;
    setStatus("capturing");
    setError("");
    setTick("");
    try {
      const r = await capture(url, setTick);
      if (captureRun.current !== run) return;
      setCaptures([r]);
      setFrames(["phone"]);
      setActiveSlide(0);
      setColors(pickColors(r.brand.dominantColors));
      setTitle(r.brand.title || "");
      setLogo(null);
      setStatus("ready");
      const fav =
        r.brand.favicons.find((f) => /\.(png|jpe?g|webp)(\?|$)/i.test(f.href)) ||
        r.brand.favicons.find((f) => !/\.svg/i.test(f.href));
      if (fav) fetchFavicon(fav.href).then((d) => {
        if (captureRun.current === run && d) setLogo(d);
      });

      // Extra pages (sequential — scraper is concurrency=1). Failed extras skip.
      const valid = extraUrls.filter((u) => /^https?:\/\//i.test(u));
      for (const u of valid) {
        try {
          const er = await capture(u);
          if (captureRun.current !== run) return;
          setCaptures((cur) => [...cur, er]);
          setFrames((cur) => [...cur, "browser"]);
        } catch { /* skip failed extra */ }
      }
    } catch (e) {
      setStatus("error");
      setError(String((e as Error).message));
    }
  }

  function addExtraUrl(href = "") {
    setExtraUrls((cur) => (cur.length >= 3 ? cur : [...cur, href]));
  }
  function setExtraUrl(i: number, v: string) {
    setExtraUrls((cur) => cur.map((u, idx) => (idx === i ? v : u)));
  }
  function removeExtraUrl(i: number) {
    setExtraUrls((cur) => cur.filter((_, idx) => idx !== i));
  }

  function onLogoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setLogo(reader.result as string);
    reader.readAsDataURL(file);
  }

  async function onExportGif() {
    if (!studio.current || exportingGif) return;
    setExportingGif(true);
    try {
      await exportGif(studio.current, `hypeit-${shareHost}-${animationEffect}.gif`, animationEffect);
    } finally {
      setExportingGif(false);
    }
  }

  const isReady = status === "ready";
  const shareHost = isCombined ? "combined" : activeCapture?.host ?? "site";

  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="border-b border-zinc-800 px-4 py-4 sticky top-0 bg-zinc-950/95 backdrop-blur z-40">
        <div className="max-w-[90rem] mx-auto relative flex items-center justify-center lg:justify-between">
          <h1 className="text-3xl font-semibold tracking-tight text-center">
            Hype<span className="text-zinc-500">It</span>
          </h1>
          <button
            onClick={() => setShowControls(!showControls)}
            className="hidden text-zinc-400 hover:text-zinc-200 p-1"
            title="Toggle controls"
          >
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        </div>
      </header>

      {/* URL Input */}
      <div className="border-b border-zinc-800 px-4 py-4 bg-zinc-900/40">
        <div className="max-w-[90rem] mx-auto space-y-2">
          <div className="flex gap-2">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && onCapture()}
              placeholder="https://your-deployed-site.com"
              className="flex-1 bg-zinc-900 border border-zinc-800 rounded-md px-3 py-2 text-sm placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
            />
            <button
              onClick={onCapture}
              disabled={status === "capturing"}
              className="bg-zinc-100 text-zinc-950 rounded-md px-5 py-2 text-sm font-semibold hover:bg-white disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {status === "capturing" ? `capturing…` : "HypeIt"}
            </button>
          </div>

          {extraUrls.map((u, i) => (
            <div key={i} className="flex gap-2">
              <input
                value={u}
                onChange={(e) => setExtraUrl(i, e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && onCapture()}
                placeholder={`https://… (page ${i + 2})`}
                className="flex-1 bg-zinc-900 border border-zinc-800 rounded-md px-3 py-2 text-sm placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
              />
              <button
                onClick={() => removeExtraUrl(i)}
                className="px-3 rounded-md border border-zinc-800 text-zinc-500 hover:text-zinc-200 hover:border-zinc-600 text-sm"
                title="Remove"
              >
                ✕
              </button>
            </div>
          ))}

          <div className="flex flex-wrap items-center gap-2">
            {extraUrls.length < 3 && (
              <button
                onClick={() => addExtraUrl()}
                className="text-xs text-zinc-500 hover:text-zinc-200 border border-zinc-800 hover:border-zinc-600 rounded px-2 py-1"
              >
                + add page <span className="text-zinc-600">(up to 4)</span>
              </button>
            )}
            {primary?.brand.links?.slice(0, 6).map((l) => (
              <button
                key={l.href}
                onClick={() => extraUrls.length < 3 && addExtraUrl(l.href)}
                disabled={extraUrls.length >= 3 || extraUrls.includes(l.href)}
                title={l.href}
                className="text-xs text-zinc-400 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 hover:border-zinc-600 hover:text-zinc-200 disabled:opacity-40"
              >
                + {l.label || l.href}
              </button>
            ))}
          </div>
        </div>
        {status === "error" && <p className="text-red-400 text-xs mt-3 max-w-[90rem] mx-auto">⚠ {error}</p>}
      </div>

      {/* Studio: [ Sources | Canvas | Style ] on desktop. */}
      <div className="flex-1 flex flex-col lg:flex-row px-4 py-6 max-w-[90rem] mx-auto w-full gap-6">
        {/* Left — Sources / pages / logo (desktop) */}
        <aside className={`hidden lg:block w-60 shrink-0 space-y-4 overflow-y-auto max-h-[calc(100vh-220px)] ${isReady ? "" : "opacity-40 pointer-events-none"}`}>
          {SourcesPanel()}
        </aside>

        {/* Center — canvas + loader */}
        <div className="flex-1 min-w-0 space-y-3">
          {isReady && !isCombined && activeFrame === "isolate" && activeCapture && (
            <SelectionOverlay src={activeCapture.shots.desktop} crop={crop} onChange={setCrop} />
          )}
          {status === "capturing" && (
            <div className="max-w-full lg:max-w-3xl mx-auto w-full">
              <CaptureLoader tick={tick} />
            </div>
          )}
          <div className={`max-w-full lg:max-w-3xl max-h-[50vh] lg:max-h-[70vh] overflow-auto mx-auto w-full ${status === "capturing" ? "hidden" : ""}`}>
            <div className="bg-zinc-900/40 border border-zinc-800 rounded-lg p-3 [&_.canvas-container]:!w-full [&_canvas]:!w-full [&_canvas]:!h-auto">
              <canvas ref={canvasEl} />
              {status === "idle" && (
                <p className="text-zinc-600 text-sm text-center py-20">
                  Paste a public URL to generate a mockup.
                </p>
              )}
            </div>
          </div>

          <div className={`lg:hidden rounded-lg border border-zinc-800 bg-zinc-950/80 p-4 space-y-5 ${isReady ? "" : "opacity-40 pointer-events-none"}`}>
            {SourcesPanel()}
            <div className="border-t border-zinc-800 pt-4 space-y-4">{StylePanel()}</div>
          </div>
        </div>

        {/* Right — Style (desktop) */}
        <aside className={`hidden lg:block w-64 shrink-0 space-y-4 overflow-y-auto max-h-[calc(100vh-220px)] ${isReady ? "" : "opacity-40 pointer-events-none"}`}>
          {StylePanel()}
        </aside>

        {/* Legacy mobile drawer; hidden by default because mobile controls now sit below the preview. */}
        {showControls && (
          <div className="fixed inset-0 bg-black/50 z-50 lg:hidden" onClick={() => setShowControls(false)}>
            <div className="absolute bottom-0 left-0 right-0 bg-zinc-950 border-t border-zinc-800 rounded-t-lg max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div className="p-4 space-y-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-zinc-100">Studio</h2>
                  <button onClick={() => setShowControls(false)} className="text-zinc-400 hover:text-zinc-200 text-lg w-6 h-6 flex items-center justify-center">✕</button>
                </div>
                {SourcesPanel()}
                <div className="border-t border-zinc-800 pt-4 space-y-4">{StylePanel()}</div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer */}
      <footer className="border-t border-zinc-800 px-4 py-6 bg-zinc-900/40 text-center text-xs text-zinc-600 mt-auto">
        <p className="mb-2">
          Hype<span className="text-zinc-300">It</span> — don't just ship it.
        </p>
        <p>
          Presented by{" "}
          <a href="https://ratlabs.tech" target="_blank" rel="noopener noreferrer" className="text-zinc-400 hover:text-zinc-200 underline">
            ratlabs
          </a>
        </p>
      </footer>
    </div>
  );

  // ---- Left panel: which pages, how each is framed, logo ----
  function SourcesPanel() {
    const frameOpts: FrameKind[] = ["phone", "tablet", "browser", "isolate"];
    return (
      <>
        {captures.length > 0 && (
          <div>
            <label className="block text-xs text-zinc-500 mb-2 font-semibold">Pages</label>
            <div className="space-y-2">
              {captures.map((c, i) => (
                <div
                  key={i}
                  className={`rounded border p-2 ${activeSlide === i ? "border-zinc-500 bg-zinc-900" : "border-zinc-800 bg-zinc-900/40"}`}
                >
                  <button
                    onClick={() => setActiveSlide(i)}
                    className="block w-full truncate text-left text-xs text-zinc-200 mb-1.5"
                    title={c.host}
                  >
                    {activeSlide === i ? "▸ " : ""}{c.host}
                  </button>
                  <div className="grid grid-cols-4 gap-1">
                    {frameOpts.map((f) => (
                      <button
                        key={f}
                        onClick={() => {
                          setActiveSlide(i);
                          setFrames((cur) => cur.map((x, idx) => (idx === i ? f : x)));
                        }}
                        title={f}
                        className={`text-[10px] rounded px-1 py-1 border capitalize transition ${
                          frames[i] === f
                            ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold"
                            : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-600"
                        }`}
                      >
                        {f.slice(0, 4)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              {captures.length > 1 && (
                <button
                  onClick={() => setActiveSlide(captures.length)}
                  className={`w-full text-left text-xs rounded border px-2 py-2 transition ${
                    isCombined ? "border-zinc-500 bg-zinc-900 text-zinc-100 font-semibold" : "border-zinc-800 bg-zinc-900/40 text-zinc-300 hover:border-zinc-600"
                  }`}
                >
                  {isCombined ? "▸ " : ""}Combined grid <span className="text-zinc-600">PRO</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Logo */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Logo</label>
          <input type="file" accept="image/*" onChange={onLogoFile} className="text-xs w-full file:mr-2 file:py-1 file:px-2 file:rounded file:border file:border-zinc-800 file:text-xs file:bg-zinc-900 file:text-zinc-100 hover:file:border-zinc-600" />
          <div className="grid grid-cols-2 gap-1 mt-2">
            {SOCIAL_LOGOS.map((item) => (
              <button
                key={item.name}
                onClick={() => setLogo(item.dataUrl)}
                className="flex items-center gap-2 rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-left text-[11px] text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-100"
                title={`Insert ${item.name} logo`}
              >
                <img src={item.dataUrl} alt="" className="h-4 w-4 rounded-sm" />
                <span className="truncate">{item.name}</span>
              </button>
            ))}
          </div>
        </div>

        {logo && (
          <div className="space-y-3">
            <div>
              <label className="text-xs text-zinc-600 block mb-2">Logo position</label>
              <div className="grid grid-cols-3 gap-1 max-w-28">
                <span />
                <button onClick={() => moveLogo(0, -24)} className="rounded border border-zinc-800 bg-zinc-900 py-1 text-xs text-zinc-200 hover:border-zinc-600" title="Move up">↑</button>
                <span />
                <button onClick={() => moveLogo(-24, 0)} className="rounded border border-zinc-800 bg-zinc-900 py-1 text-xs text-zinc-200 hover:border-zinc-600" title="Move left">←</button>
                <button onClick={() => setLogoPos({ ...logoPos, x: 0, y: 0 })} className="rounded border border-zinc-800 bg-zinc-900 py-1 text-[10px] text-zinc-400 hover:border-zinc-600" title="Reset logo position">•</button>
                <button onClick={() => moveLogo(24, 0)} className="rounded border border-zinc-800 bg-zinc-900 py-1 text-xs text-zinc-200 hover:border-zinc-600" title="Move right">→</button>
                <span />
                <button onClick={() => moveLogo(0, 24)} className="rounded border border-zinc-800 bg-zinc-900 py-1 text-xs text-zinc-200 hover:border-zinc-600" title="Move down">↓</button>
                <span />
              </div>
            </div>
            <div>
              <label className="text-xs text-zinc-600 block mb-1">Logo scale</label>
              <input type="range" min="0.5" max="2" step="0.1" value={logoPos.scale}
                onChange={(e) => setLogoPos({ ...logoPos, scale: parseFloat(e.target.value) })} className="w-full" />
              <span className="text-xs text-zinc-600">{(logoPos.scale * 100).toFixed(0)}%</span>
            </div>
            <div>
              <label className="text-xs text-zinc-600 block mb-1">Logo opacity</label>
              <input type="range" min="0" max="1" step="0.05" value={logoPos.opacity}
                onChange={(e) => setLogoPos({ ...logoPos, opacity: parseFloat(e.target.value) })} className="w-full" />
              <span className="text-xs text-zinc-600">{(logoPos.opacity * 100).toFixed(0)}%</span>
            </div>
          </div>
        )}
      </>
    );
  }

  // ---- Right panel: global styling + share ----
  function StylePanel() {
    return (
      <>
        {/* Platform */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Platform</label>
          <div className="space-y-1">
            {(Object.keys(PLATFORMS) as PlatformKey[]).map((k) => (
              <button
                key={k}
                onClick={() => setPlatform(k)}
                className={`w-full text-left text-xs rounded px-2 py-1.5 border transition ${
                  platform === k ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                }`}
              >
                {PLATFORMS[k].label}
              </button>
            ))}
          </div>
        </div>

        {/* Quick Hype presets */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Quick Hype</label>
          <div className="flex flex-wrap gap-1">
            {PRESETS.map((p) => (
              <button
                key={p.name}
                onClick={() => applyPreset(p)}
                className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-500 hover:text-zinc-100 transition"
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>

        {/* Frame of the active page (hidden for the combined grid) */}
        {!isCombined && (
          <div>
            <label className="block text-xs text-zinc-500 mb-2 font-semibold">Frame</label>
            <div className="grid grid-cols-2 gap-1">
              {(["phone", "tablet", "browser", "isolate"] as FrameKind[]).map((f) => (
                <button
                  key={f}
                  onClick={() => setActiveFrame(f)}
                  className={`text-xs rounded px-2 py-1.5 border capitalize transition ${
                    activeFrame === f ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
        )}

        {isCombined && (
          <div>
            <label className="block text-xs text-zinc-500 mb-2 font-semibold">Combined Frames</label>
            <div className="grid grid-cols-2 gap-1 mb-2">
              <button onClick={() => applyFrameMix(["phone", "browser", "tablet", "browser"])} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600">Mixed</button>
              <button onClick={() => applyFrameMix(["browser"])} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600">Browsers</button>
              <button onClick={() => applyFrameMix(["phone"])} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600">Phones</button>
              <button onClick={() => applyFrameMix(["tablet", "phone"])} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600">Mobile</button>
            </div>
            <div className="space-y-1">
              {captures.map((c, i) => (
                <div key={`${c.host}-${i}`} className="grid grid-cols-[1fr_repeat(4,minmax(0,2.3rem))] items-center gap-1">
                  <span className="truncate text-[11px] text-zinc-500" title={c.host}>{c.host}</span>
                  {(["phone", "tablet", "browser", "isolate"] as FrameKind[]).map((f) => (
                    <button
                      key={f}
                      onClick={() => setFrames((cur) => cur.map((x, idx) => (idx === i ? f : x)))}
                      className={`rounded border px-1 py-1 text-[10px] capitalize ${frames[i] === f ? "border-zinc-100 bg-zinc-100 text-zinc-950" : "border-zinc-800 bg-zinc-900 text-zinc-500 hover:border-zinc-600"}`}
                      title={`${c.host}: ${f}`}
                    >
                      {f.slice(0, 4)}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Title */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Title</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Enter mockup title"
            className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
          />
          <div className="grid grid-cols-2 gap-3 mt-3">
            <div>
              <label className="text-xs text-zinc-600 block mb-1">Title X</label>
              <input type="range" min="-700" max="700" step="10" value={titleOffset.x} onChange={(e) => setTitleOffset({ ...titleOffset, x: parseFloat(e.target.value) })} className="w-full" />
              <span className="text-xs text-zinc-600">{titleOffset.x.toFixed(0)}px</span>
            </div>
            <div>
              <label className="text-xs text-zinc-600 block mb-1">Title Y</label>
              <input type="range" min="-220" max="720" step="10" value={titleOffset.y} onChange={(e) => setTitleOffset({ ...titleOffset, y: parseFloat(e.target.value) })} className="w-full" />
              <span className="text-xs text-zinc-600">{titleOffset.y.toFixed(0)}px</span>
            </div>
          </div>
        </div>

        {/* Font */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Font</label>
          <div className="grid grid-cols-2 gap-1">
            {(Object.keys(TITLE_FONTS) as TitleFont[]).map((f) => (
              <button
                key={f}
                onClick={() => setTitleFont(f)}
                style={{ fontFamily: TITLE_FONTS[f] }}
                className={`text-xs rounded px-2 py-1.5 border capitalize transition ${
                  titleFont === f ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {/* Font color */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Font Color</label>
          <div className="flex flex-wrap items-center gap-1">
            {["#fafafa", "#000000", ...(primary?.brand.dominantColors ?? [])].slice(0, 7).map((c, i) => (
              <button
                key={`${c}-${i}`}
                title={c}
                onClick={() => setTitleColor(c)}
                className={`h-7 w-7 rounded border transition ${titleColor === c ? "border-zinc-100 ring-1 ring-zinc-100" : "border-zinc-700 hover:border-zinc-500"}`}
                style={{ background: c }}
              />
            ))}
            <input
              type="color"
              value={toHex(titleColor)}
              onChange={(e) => setTitleColor(e.target.value)}
              className="h-7 w-7 bg-transparent cursor-pointer rounded border border-zinc-700"
              title="Custom color"
            />
          </div>
        </div>

        {/* Gradient */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Gradient Colors</label>
          <div className="flex gap-2">
            {[0, 1].map((i) => (
              <input
                key={i}
                type="color"
                value={toHex(colors[i])}
                onChange={(e) => {
                  const next = [...colors] as [string, string];
                  next[i] = e.target.value;
                  setColors(next);
                }}
                className="h-10 flex-1 bg-transparent cursor-pointer rounded border border-zinc-800"
                title={i === 0 ? "Top color" : "Bottom color"}
              />
            ))}
          </div>
          {primary && primary.brand.dominantColors.length > 0 && (
            <div className="flex gap-1 mt-3 flex-wrap">
              {primary.brand.dominantColors.map((c, i) => (
                <button
                  key={i}
                  title={c}
                  onClick={() => setColors([c, colors[1]])}
                  className="h-6 w-6 rounded border border-zinc-700 hover:border-zinc-500 transition"
                  style={{ background: c }}
                />
              ))}
            </div>
          )}
        </div>

        {/* Backdrop */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Backdrop</label>
          <div className="grid grid-cols-3 gap-1">
            {(["gradient", "solid", "radial", "grid", "burst", "glass"] as BgStyle[]).map((b) => (
              <button
                key={b}
                onClick={() => setBackground(b)}
                className={`text-xs rounded px-2 py-1.5 border capitalize transition ${
                  background === b ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                }`}
              >
                {b}
              </button>
            ))}
          </div>
        </div>

        {/* Title position */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Title Position</label>
          <div className="grid grid-cols-2 gap-1">
            {(["top", "bottom"] as const).map((p) => (
              <button
                key={p}
                onClick={() => setTitlePos(p)}
                className={`text-xs rounded px-2 py-1.5 border capitalize transition ${
                  titlePos === p ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* Effects */}
        <div className="space-y-3">
          <div>
            <label className="text-xs text-zinc-600 block mb-1">Device size</label>
            <input type="range" min="0.7" max="1.15" step="0.05" value={zoom} onChange={(e) => setZoom(parseFloat(e.target.value))} className="w-full" />
            <span className="text-xs text-zinc-600">{(zoom * 100).toFixed(0)}%</span>
          </div>
          <div>
            <label className="text-xs text-zinc-600 block mb-1">Device shadow</label>
            <input type="range" min="0" max="1" step="0.1" value={deviceShadow} onChange={(e) => setDeviceShadow(parseFloat(e.target.value))} className="w-full" />
            <span className="text-xs text-zinc-600">{(deviceShadow * 100).toFixed(0)}%</span>
          </div>
          <div>
            <label className="text-xs text-zinc-600 block mb-1">Title shadow</label>
            <input type="range" min="0" max="1" step="0.1" value={titleShadow} onChange={(e) => setTitleShadow(parseFloat(e.target.value))} className="w-full" />
            <span className="text-xs text-zinc-600">{(titleShadow * 100).toFixed(0)}%</span>
          </div>
        </div>

        {/* Animation */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Animation</label>
          <div className="grid grid-cols-3 gap-1">
            {(["float", "pop", "spotlight"] as AnimationEffect[]).map((effect) => (
              <button
                key={effect}
                onClick={() => setAnimationEffect(effect)}
                className={`text-xs rounded px-2 py-1.5 border capitalize transition ${
                  animationEffect === effect ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                }`}
              >
                {effect}
              </button>
            ))}
          </div>
          <button
            onClick={onExportGif}
            disabled={!isReady || exportingGif}
            className="mt-2 w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 transition hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {exportingGif ? "Rendering GIF…" : "Export GIF"}
          </button>
        </div>

        {/* Share + export */}
        <div className="border-t border-zinc-800 pt-4">
          <ShareBar canvas={studio.current} title={title} host={shareHost} />
        </div>
      </>
    );
  }
}
