import { useEffect, useRef, useState } from "react";
import { Canvas } from "fabric";
import { capture, recordExport, fetchFavicon, type CaptureResult } from "./lib/api";
import { createStudio, renderMockup, exportPng, PLATFORMS, type PlatformKey, type FrameKind, type Crop } from "./lib/mockup";
import { SelectionOverlay } from "./components/SelectionOverlay";

type Status = "idle" | "capturing" | "ready" | "error";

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

// Brand-matching gradient: dominant color -> a darkened variant of itself.
// Always contrasty (fixes washed-out light palettes), reads as intentional.
function pickColors(palette: string[]): [string, string] {
  const base = rgbParts(palette[0] ?? "#27272a");
  // Light brands: lift slightly then drop to a deep shade for depth.
  const top = luma(base) > 0.7 ? toRgb(scale(base, 0.85)) : palette[0] ?? "#27272a";
  const bottom = toRgb(scale(base, luma(base) > 0.5 ? 0.35 : 0.45));
  return [top, bottom];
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
  const [platform, setPlatform] = useState<PlatformKey>("twitter");
  const [frame, setFrame] = useState<FrameKind>("phone");
  const [crop, setCrop] = useState<Crop>({ x: 0.3, y: 0.25, w: 0.4, h: 0.3 });

  // Init Fabric studio once.
  useEffect(() => {
    if (canvasEl.current && !studio.current) studio.current = createStudio(canvasEl.current);
    return () => {
      studio.current?.dispose();
      studio.current = null;
    };
  }, []);

  // Re-render mockup whenever inputs change.
  useEffect(() => {
    if (status !== "ready" || !result || !studio.current) return;
    // Phone uses the portrait mobile shot; browser + isolate use the desktop shot.
    const screenshot = frame === "phone" ? result.shots.mobile : result.shots.desktop;
    renderMockup(studio.current, { screenshot, colors, title, logo, platform, frame, crop });
  }, [status, result, colors, title, logo, platform, frame, crop]);

  async function onCapture() {
    if (!/^https?:\/\//i.test(url)) {
      setStatus("error");
      setError("Enter a full URL (https://…)");
      return;
    }
    setStatus("capturing");
    setError("");
    setTick("");
    try {
      const r = await capture(url, setTick);
      setResult(r);
      setColors(pickColors(r.brand.dominantColors));
      setTitle(r.brand.title || "");
      setLogo(null);
      setStatus("ready");
      // Best-effort auto-fill logo from the best raster favicon (SVG skipped —
      // Fabric needs raster to composite cleanly). Manual upload overrides.
      const fav =
        r.brand.favicons.find((f) => /\.(png|jpe?g|webp)(\?|$)/i.test(f.href)) ||
        r.brand.favicons.find((f) => !/\.svg/i.test(f.href));
      if (fav) fetchFavicon(fav.href).then((d) => d && setLogo(d));
    } catch (e) {
      setStatus("error");
      setError(String((e as Error).message));
    }
  }

  function onLogoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setLogo(reader.result as string);
    reader.readAsDataURL(file);
  }

  async function onExport() {
    if (!studio.current || !result) return;
    await recordExport(); // Phase 2: server credit gate happens here
    exportPng(studio.current, `hypeit-${result.host}-${platform}.png`);
  }

  return (
    <div className="min-h-screen px-4 py-8 max-w-6xl mx-auto">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight">
          Hype<span className="text-zinc-500">It</span>
        </h1>
        <p className="text-zinc-500 text-sm mt-1">Don't just ship it. HypeIt.</p>
      </header>

      <div className="flex gap-2 mb-6">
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
                     hover:bg-white disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {status === "capturing" ? `capturing… ${tick}` : "HypeIt"}
        </button>
      </div>

      {status === "error" && <p className="text-red-400 text-sm mb-4">⚠ {error}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_220px] gap-6">
        {/* Canvas — scaled down by CSS, exports at full 1600×900 ×2. */}
        {/* Overlay is a sibling ABOVE the Fabric-managed canvas div — never
            inserted as a sibling of the canvas node itself (Fabric moves it). */}
        <div className="space-y-3">
          {status === "ready" && frame === "isolate" && result && (
            <SelectionOverlay src={result.shots.desktop} crop={crop} onChange={setCrop} />
          )}
          <div className="bg-zinc-900/40 border border-zinc-800 rounded-lg p-3 [&_.canvas-container]:!w-full [&_canvas]:!w-full [&_canvas]:!h-auto">
            <canvas ref={canvasEl} />
            {status === "idle" && (
              <p className="text-zinc-600 text-sm text-center py-20">
                Paste a public URL to generate a mockup.
              </p>
            )}
          </div>
        </div>

        {/* Controls */}
        <aside className={`space-y-5 ${status === "ready" ? "" : "opacity-40 pointer-events-none"}`}>
          <div>
            <label className="block text-xs text-zinc-500 mb-1">Platform</label>
            <div className="space-y-1">
              {(Object.keys(PLATFORMS) as PlatformKey[]).map((k) => (
                <button
                  key={k}
                  onClick={() => setPlatform(k)}
                  className={`w-full text-left text-xs rounded px-2 py-1.5 border ${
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

          <div>
            <label className="block text-xs text-zinc-500 mb-1">Frame</label>
            <div className="grid grid-cols-3 gap-1">
              {(["phone", "browser", "isolate"] as FrameKind[]).map((f) => (
                <button
                  key={f}
                  onClick={() => setFrame(f)}
                  className={`text-xs rounded px-2 py-1.5 border capitalize ${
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

          <div>
            <label className="block text-xs text-zinc-500 mb-1">Title</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-500 mb-1">Gradient</label>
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
                  className="h-9 w-full bg-transparent cursor-pointer rounded border border-zinc-800"
                />
              ))}
            </div>
            {result && result.brand.dominantColors.length > 0 && (
              <div className="flex gap-1 mt-2 flex-wrap">
                {result.brand.dominantColors.map((c, i) => (
                  <button
                    key={i}
                    title={c}
                    onClick={() => setColors([c, colors[1]])}
                    className="h-6 w-6 rounded border border-zinc-700"
                    style={{ background: c }}
                  />
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs text-zinc-500 mb-1">Logo (optional)</label>
            <input type="file" accept="image/*" onChange={onLogoFile} className="text-xs w-full" />
          </div>

          <button
            onClick={onExport}
            className="w-full bg-zinc-100 text-zinc-950 rounded-md py-2 text-sm font-semibold hover:bg-white"
          >
            Export PNG · {PLATFORMS[platform].label.split("· ")[1]}
          </button>
        </aside>
      </div>
    </div>
  );
}

// <input type=color> needs #rrggbb; convert rgb()/rgba() best-effort.
function toHex(c: string): string {
  if (c.startsWith("#")) return c.slice(0, 7);
  const m = c.match(/\d+/g);
  if (!m || m.length < 3) return "#000000";
  return "#" + m.slice(0, 3).map((n) => (+n).toString(16).padStart(2, "0")).join("");
}
