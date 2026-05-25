import { useEffect, useRef, useState } from "react";
import { Canvas } from "fabric";
import { capture, fetchFavicon, type CaptureResult } from "./lib/api";
import { createStudio, renderMockup, PLATFORMS, TITLE_FONTS, type PlatformKey, type FrameKind, type Crop, type BgStyle, type TitleFont } from "./lib/mockup";
import { PRESETS, type Preset } from "./lib/presets";
import { SelectionOverlay } from "./components/SelectionOverlay";
import { CaptureLoader } from "./components/CaptureLoader";
import { ShareBar } from "./components/ShareBar";

type Status = "idle" | "capturing" | "ready" | "error";
type LogoPosition = { x: number; y: number; scale: number; opacity: number };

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
const scale = (p: [number, number, number], f: number) => p.map((v) => Math.max(0, Math.min(255, v * f))) as unknown as number[];

function pickColors(palette: string[]): [string, string] {
  const base = rgbParts(palette[0] ?? "#27272a");
  const top = luma(base) > 0.7 ? toRgb(scale(base, 0.85)) : palette[0] ?? "#27272a";
  const bottom = toRgb(scale(base, luma(base) > 0.5 ? 0.35 : 0.45));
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

  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [tick, setTick] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<CaptureResult | null>(null);

  const [colors, setColors] = useState<[string, string]>(["#27272a", "#09090b"]);
  const [title, setTitle] = useState("");
  const [logo, setLogo] = useState<string | null>(null);
  const [logoPos, setLogoPos] = useState<LogoPosition>({ x: 0, y: 0, scale: 1, opacity: 1 });
  const [titleShadow, setTitleShadow] = useState(1);
  const [platform, setPlatform] = useState<PlatformKey>("twitter");
  const [frame, setFrame] = useState<FrameKind>("phone");
  const [crop, setCrop] = useState<Crop>({ x: 0.3, y: 0.25, w: 0.4, h: 0.3 });
  const [background, setBackground] = useState<BgStyle>("gradient");
  const [deviceShadow, setDeviceShadow] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [titlePos, setTitlePos] = useState<"top" | "bottom">("top");
  const [titleFont, setTitleFont] = useState<TitleFont>("mono");
  const [titleColor, setTitleColor] = useState("#fafafa");
  const [showControls, setShowControls] = useState(false);

  function applyPreset(p: Preset) {
    setBackground(p.background);
    setTitleFont(p.titleFont);
    setTitleColor(p.titleColor);
    setTitlePos(p.titlePos);
    setDeviceShadow(p.deviceShadow);
    setZoom(p.zoom);
    if (p.colors) setColors(p.colors);
  }

  // Multi-URL: `url` is primary (drives brand/colors/logo autofill). `extraUrls`
  // adds up to 3 more pages (max 4 total); their desktop shots feed the grid.
  const [extraUrls, setExtraUrls] = useState<string[]>([]);
  const [extraShots, setExtraShots] = useState<string[]>([]);
  const [multi, setMulti] = useState(false);

  useEffect(() => {
    if (canvasEl.current && !studio.current) studio.current = createStudio(canvasEl.current);
    return () => {
      studio.current?.dispose();
      studio.current = null;
    };
  }, []);

  useEffect(() => {
    if (status !== "ready" || !result || !studio.current) return;
    const screenshot = frame === "phone" ? result.shots.mobile : result.shots.desktop;
    // Grid mode: primary + extra desktop shots. Single device otherwise.
    const screenshots =
      multi && extraShots.length > 0 ? [result.shots.desktop, ...extraShots] : undefined;
    renderMockup(studio.current, {
      screenshot, screenshots, colors, title, logo, logoPos, titleShadow, platform, frame, crop,
      background, deviceShadow, zoom, titlePos, titleFont, titleColor,
    });
  }, [status, result, extraShots, multi, colors, title, logo, logoPos, titleShadow, platform, frame, crop, background, deviceShadow, zoom, titlePos, titleFont, titleColor]);

  async function onCapture() {
    if (!/^https?:\/\//i.test(url)) {
      setStatus("error");
      setError("Enter a full URL (https://…)");
      return;
    }
    setStatus("capturing");
    setError("");
    setTick("");
    setExtraShots([]);
    try {
      const r = await capture(url, setTick);
      setResult(r);
      setColors(pickColors(r.brand.dominantColors));
      setTitle(r.brand.title || "");
      setLogo(null);
      setStatus("ready");
      const fav =
        r.brand.favicons.find((f) => /\.(png|jpe?g|webp)(\?|$)/i.test(f.href)) ||
        r.brand.favicons.find((f) => !/\.svg/i.test(f.href));
      if (fav) fetchFavicon(fav.href).then((d) => d && setLogo(d));

      // Capture extra pages (sequential — scraper is concurrency=1 anyway).
      // Best-effort: a failed extra is skipped, not fatal to the whole render.
      const valid = extraUrls.filter((u) => /^https?:\/\//i.test(u));
      if (valid.length > 0) {
        const shots: string[] = [];
        for (const u of valid) {
          try {
            const er = await capture(u);
            shots.push(er.shots.desktop);
          } catch { /* skip failed extra */ }
        }
        if (shots.length > 0) {
          setExtraShots(shots);
          setMulti(true);
        }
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

  const isReady = status === "ready";

  return (
    <div className="min-h-screen flex flex-col pb-16">
      {/* Header */}
      <header className="border-b border-zinc-800 px-4 py-4 sticky top-0 bg-zinc-950/95 backdrop-blur z-40">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <h1 className="text-3xl font-semibold tracking-tight">
            Hype<span className="text-zinc-500">It</span>
          </h1>
          <button
            onClick={() => setShowControls(!showControls)}
            className="lg:hidden text-zinc-400 hover:text-zinc-200 p-1"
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
        <div className="max-w-7xl mx-auto space-y-2">
          <div className="flex gap-2">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && onCapture()}
              placeholder="https://your-deployed-site.com"
              className="flex-1 bg-zinc-900 border border-zinc-800 rounded-md px-3 py-2 text-sm
                         placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
            />
            <button
              onClick={onCapture}
              disabled={status === "capturing"}
              className="bg-zinc-100 text-zinc-950 rounded-md px-5 py-2 text-sm font-semibold
                         hover:bg-white disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {status === "capturing" ? `capturing…` : "HypeIt"}
            </button>
          </div>

          {/* Extra URLs (up to 3 more = 4 total) */}
          {extraUrls.map((u, i) => (
            <div key={i} className="flex gap-2">
              <input
                value={u}
                onChange={(e) => setExtraUrl(i, e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && onCapture()}
                placeholder={`https://… (page ${i + 2})`}
                className="flex-1 bg-zinc-900 border border-zinc-800 rounded-md px-3 py-2 text-sm
                           placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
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
            {/* Discovered sub-pages from the primary capture */}
            {result?.brand.links?.slice(0, 6).map((l) => (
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
        {status === "error" && <p className="text-red-400 text-xs mt-3 max-w-7xl mx-auto">⚠ {error}</p>}
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col lg:flex-row px-4 py-6 max-w-7xl mx-auto w-full gap-6">
        {/* Canvas */}
        <div className="flex-1 min-w-0 space-y-3">
          {isReady && frame === "isolate" && result && (
            <SelectionOverlay src={result.shots.desktop} crop={crop} onChange={setCrop} />
          )}
          {status === "capturing" && (
            <div className="max-w-full lg:max-w-3xl mx-auto w-full">
              <CaptureLoader tick={tick} />
            </div>
          )}
          {/* Canvas stays mounted (Fabric owns the node); hidden while capturing. */}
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
        </div>

        {/* Controls — Desktop Sidebar */}
        <aside className={`hidden lg:block w-64 space-y-4 overflow-y-auto max-h-[calc(100vh-300px)] ${
          isReady ? "" : "opacity-40 pointer-events-none"
        }`}>
          {/* Call as a function, NOT <Controls /> — rendering it as a child
              component remounts the whole panel each keystroke and steals input
              focus (mobile keyboard closes). Inlining keeps element identity. */}
          {Controls()}
        </aside>

        {/* Mobile Controls Modal */}
        {showControls && (
          <div className="fixed inset-0 bg-black/50 z-50 lg:hidden" onClick={() => setShowControls(false)}>
            <div className="absolute bottom-0 left-0 right-0 bg-zinc-950 border-t border-zinc-800 rounded-t-lg max-h-[75vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div className="p-4 space-y-4">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-sm font-semibold text-zinc-100">Studio Controls</h2>
                  <button
                    onClick={() => setShowControls(false)}
                    className="text-zinc-400 hover:text-zinc-200 text-lg w-6 h-6 flex items-center justify-center"
                  >
                    ✕
                  </button>
                </div>
                {Controls()}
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

  function Controls() {
    return (
      <>
        {/* Platform */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Platform</label>
          <div className="space-y-1">
            {(Object.keys(PLATFORMS) as PlatformKey[]).map((k) => (
              <button
                key={k}
                onClick={() => {
                  setPlatform(k);
                  setShowControls(false);
                }}
                className={`w-full text-left text-xs rounded px-2 py-1.5 border transition ${
                  platform === k
                    ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold"
                    : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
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

        {/* Frame */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Frame</label>
          <div className="grid grid-cols-2 gap-1">
            {(["phone", "tablet", "browser", "isolate"] as FrameKind[]).map((f) => (
              <button
                key={f}
                onClick={() => {
                  setFrame(f);
                  setShowControls(false);
                }}
                className={`text-xs rounded px-2 py-1.5 border capitalize transition ${
                  frame === f
                    ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold"
                    : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        {/* Title */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Title</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Enter mockup title"
            className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600"
          />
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
                  titleFont === f
                    ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold"
                    : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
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
            {["#fafafa", "#000000", ...(result?.brand.dominantColors ?? [])].slice(0, 7).map((c, i) => (
              <button
                key={`${c}-${i}`}
                title={c}
                onClick={() => setTitleColor(c)}
                className={`h-7 w-7 rounded border transition ${
                  titleColor === c ? "border-zinc-100 ring-1 ring-zinc-100" : "border-zinc-700 hover:border-zinc-500"
                }`}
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
          {result && result.brand.dominantColors.length > 0 && (
            <div className="flex gap-1 mt-3 flex-wrap">
              {result.brand.dominantColors.map((c, i) => (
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

        {/* Logo */}
        <div>
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Logo</label>
          <input type="file" accept="image/*" onChange={onLogoFile} className="text-xs w-full file:mr-2 file:py-1 file:px-2 file:rounded file:border file:border-zinc-800 file:text-xs file:bg-zinc-900 file:text-zinc-100 hover:file:border-zinc-600" />
        </div>

        {/* Logo Positioning */}
        {logo && (
          <div className="border-t border-zinc-800 pt-4 space-y-3">
            <label className="block text-xs text-zinc-500 font-semibold">Logo Position & Scale</label>

            <div>
              <label className="text-xs text-zinc-600 block mb-1">Scale</label>
              <input
                type="range"
                min="0.5"
                max="2"
                step="0.1"
                value={logoPos.scale}
                onChange={(e) => setLogoPos({ ...logoPos, scale: parseFloat(e.target.value) })}
                className="w-full"
              />
              <span className="text-xs text-zinc-600">{(logoPos.scale * 100).toFixed(0)}%</span>
            </div>

            <div>
              <label className="text-xs text-zinc-600 block mb-1">Opacity</label>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={logoPos.opacity}
                onChange={(e) => setLogoPos({ ...logoPos, opacity: parseFloat(e.target.value) })}
                className="w-full"
              />
              <span className="text-xs text-zinc-600">{(logoPos.opacity * 100).toFixed(0)}%</span>
            </div>
          </div>
        )}

        {/* Multi-source mode (only when extra pages captured) */}
        {extraShots.length > 0 && (
          <div>
            <label className="block text-xs text-zinc-500 mb-2 font-semibold">
              Composition <span className="text-zinc-600">PRO</span>
            </label>
            <div className="grid grid-cols-2 gap-1">
              {[
                ["single", "Single"],
                ["grid", "Grid"],
              ].map(([v, lbl]) => (
                <button
                  key={v}
                  onClick={() => setMulti(v === "grid")}
                  className={`text-xs rounded px-2 py-1.5 border transition ${
                    (v === "grid") === multi
                      ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold"
                      : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Layout */}
        <div className="border-t border-zinc-800 pt-4">
          <label className="block text-xs text-zinc-500 mb-2 font-semibold">Backdrop</label>
          <div className="grid grid-cols-3 gap-1">
            {(["gradient", "solid", "radial"] as BgStyle[]).map((b) => (
              <button
                key={b}
                onClick={() => setBackground(b)}
                className={`text-xs rounded px-2 py-1.5 border capitalize transition ${
                  background === b
                    ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold"
                    : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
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
                  titlePos === p
                    ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold"
                    : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        {/* Effects sliders */}
        <div className="space-y-3">
          <div>
            <label className="text-xs text-zinc-600 block mb-1">Device size</label>
            <input type="range" min="0.7" max="1.15" step="0.05" value={zoom}
              onChange={(e) => setZoom(parseFloat(e.target.value))} className="w-full" />
            <span className="text-xs text-zinc-600">{(zoom * 100).toFixed(0)}%</span>
          </div>
          <div>
            <label className="text-xs text-zinc-600 block mb-1">Device shadow</label>
            <input type="range" min="0" max="1" step="0.1" value={deviceShadow}
              onChange={(e) => setDeviceShadow(parseFloat(e.target.value))} className="w-full" />
            <span className="text-xs text-zinc-600">{(deviceShadow * 100).toFixed(0)}%</span>
          </div>
          <div>
            <label className="text-xs text-zinc-600 block mb-1">Title shadow</label>
            <input type="range" min="0" max="1" step="0.1" value={titleShadow}
              onChange={(e) => setTitleShadow(parseFloat(e.target.value))} className="w-full" />
            <span className="text-xs text-zinc-600">{(titleShadow * 100).toFixed(0)}%</span>
          </div>
        </div>

        {/* Share + export */}
        <div className="border-t border-zinc-800 pt-4">
          <ShareBar canvas={studio.current} title={title} host={result?.host ?? "site"} />
        </div>
      </>
    );
  }
}
