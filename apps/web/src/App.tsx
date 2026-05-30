import { useEffect, useRef, useState } from "react";
import { Canvas } from "fabric";
import { capture, fetchFavicon, type CaptureResult } from "./lib/api";
import { createStudio, renderMockup, exportGif, exportMp4, drawMotionBackground, PLATFORMS, TITLE_FONTS, type PlatformKey, type FrameKind, type Crop, type BgStyle, type TitleFont, type AnimationEffect, type BgMotion, type HypeLayer, type HypeLayerKind } from "./lib/mockup";
import { PRESETS, type Preset } from "./lib/presets";
import { saveBrandKit, loadBrandKit } from "./lib/brandkit";
import { SelectionOverlay } from "./components/SelectionOverlay";
import { CaptureLoader } from "./components/CaptureLoader";
import { ShareBar } from "./components/ShareBar";
import { LooksCarousel, type LookItem } from "./components/LooksCarousel";
import { AuthBar } from "./components/AuthBar";
import { fetchMe, verifyMagic, syncBilling, type Account } from "./lib/auth";
import { canUse, isPro, setPlan, type ProFeature } from "./lib/plan";
import { SOCIAL_LOGOS } from "./lib/social";

type Status = "idle" | "capturing" | "ready" | "error";
type LogoPosition = { x: number; y: number; scale: number; opacity: number };
type Offset = { x: number; y: number };
type TemplateMode = "phone" | "tablet" | "browser" | "combined";

function rasterizeLogo(dataUrl: string, size = 512): Promise<string> {
  if (!dataUrl.startsWith("data:image/svg+xml")) return Promise.resolve(dataUrl);
  return new Promise((resolve) => {
    const img = new Image();
    // Our logo SVGs declare only viewBox (no width/height), so Chrome reports
    // naturalWidth/Height = 0 and drawImage would paint nothing. Forcing a
    // concrete element size makes the SVG rasterize at that size.
    img.width = size;
    img.height = size;
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(dataUrl);
      ctx.drawImage(img, 0, 0, size, size);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

const COMBINED_FRAME_OPTIONS: FrameKind[] = ["phone", "tablet", "browser"];
const MOTION_TEMPLATES: { name: string; motion: BgMotion; background: BgStyle; effect: AnimationEffect; intensity: number; colors?: [string, string] }[] = [
  { name: "Aurora", motion: "aurora", background: "glass", effect: "drift", intensity: 0.75, colors: ["#0891b2", "#111827"] },
  { name: "Spark", motion: "sparkle", background: "radial", effect: "float", intensity: 0.7 },
  { name: "Bolt", motion: "lightning", background: "solid", effect: "pop", intensity: 0.7, colors: ["#38bdf8", "#020617"] },
  { name: "Sweep", motion: "sweep", background: "gradient", effect: "slide", intensity: 0.65 },
  { name: "Grain", motion: "grain", background: "grid", effect: "pulse", intensity: 0.45, colors: ["#111827", "#020617"] },
  { name: "Neon Sweep", motion: "sweep", background: "glass", effect: "slide", intensity: 0.82, colors: ["#06b6d4", "#111827"] },
  { name: "Confetti Spark", motion: "sparkle", background: "burst", effect: "float", intensity: 0.86, colors: ["#f97316", "#111827"] },
  { name: "Storm", motion: "lightning", background: "radial", effect: "drift", intensity: 0.8, colors: ["#a855f7", "#020617"] },
  // Appended (indices 8+) — keep existing indices stable for TEMPLATE_PACKS refs.
  { name: "Starfield", motion: "starfield", background: "radial", effect: "float", intensity: 0.8, colors: ["#a855f7", "#020617"] },
  { name: "Confetti", motion: "confetti", background: "burst", effect: "pop", intensity: 0.9, colors: ["#f97316", "#111827"] },
  { name: "Neon Wave", motion: "neonwave", background: "neon", effect: "drift", intensity: 0.8, colors: ["#22d3ee", "#0f172a"] },
  { name: "Spectrum", motion: "colorcycle", background: "gradient", effect: "pulse", intensity: 0.7, colors: ["#6366f1", "#0f172a"] },
  { name: "Matrix", motion: "dotdrift", background: "dots", effect: "slide", intensity: 0.6, colors: ["#34d399", "#020617"] },
  { name: "Fireworks", motion: "fireworks", background: "radial", effect: "pop", intensity: 0.9, colors: ["#f43f5e", "#facc15"] },
  { name: "Ripple", motion: "ripple", background: "glass", effect: "pulse", intensity: 0.7, colors: ["#38bdf8", "#0f172a"] },
  // Appended (indices 15+) — use the premium backdrops. Keep indices stable.
  { name: "Neon Pulse", motion: "ripple", background: "neon", effect: "pulse", intensity: 0.8, colors: ["#0f0524", "#1e0a3c"] },
  { name: "Cinema", motion: "colorcycle", background: "vignette", effect: "drift", intensity: 0.5, colors: ["#1c1917", "#000000"] },
  { name: "Holo Drift", motion: "colorcycle", background: "mesh", effect: "float", intensity: 0.7, colors: ["#312e81", "#0f172a"] },
];
const HYPE_PALETTES = [
  { name: "Volt", accent: "#facc15", ink: "#111827", soft: "#ffffff" },
  { name: "Coral", accent: "#fb7185", ink: "#ffffff", soft: "#111827" },
  { name: "Mint", accent: "#34d399", ink: "#052e2b", soft: "#ffffff" },
  { name: "Sky", accent: "#38bdf8", ink: "#082f49", soft: "#ffffff" },
  { name: "Plum", accent: "#c084fc", ink: "#1e102f", soft: "#ffffff" },
  // Appended (indices 5+).
  { name: "Sunset", accent: "#fb923c", ink: "#431407", soft: "#ffffff" },
  { name: "Ink", accent: "#e5e7eb", ink: "#0a0a0a", soft: "#ffffff" },
  { name: "Forest", accent: "#22c55e", ink: "#052e16", soft: "#ffffff" },
  { name: "Royal", accent: "#818cf8", ink: "#1e1b4b", soft: "#ffffff" },
];
const TEMPLATE_PACKS: { name: string; layer: "launch" | "sale" | "feature" | "social" | "premium"; palette: number; motion: number; platform?: PlatformKey; frame?: FrameKind; pro?: boolean; social?: boolean }[] = [
  { name: "Fresh Launch", layer: "launch", palette: 0, motion: 0, platform: "twitter", frame: "phone" },
  { name: "Deal Post", layer: "sale", palette: 1, motion: 3, platform: "instagram", frame: "phone" },
  { name: "Feature Glow", layer: "feature", palette: 2, motion: 1, platform: "twitter", frame: "browser" },
  { name: "Social Ready", layer: "social", palette: 3, motion: 2, platform: "instagram", frame: "phone" },
  { name: "Premium Drop", layer: "premium", palette: 4, motion: 4, platform: "producthunt", frame: "tablet", pro: true },
  { name: "Story Sale", layer: "sale", palette: 0, motion: 6, platform: "instagram", frame: "phone" },
  { name: "App Launch", layer: "launch", palette: 3, motion: 5, platform: "twitter", frame: "phone" },
  { name: "Clean Proof", layer: "feature", palette: 2, motion: 7, platform: "producthunt", frame: "browser" },
  // New free packs.
  { name: "Sunset Drop", layer: "launch", palette: 5, motion: 1, platform: "instagram", frame: "phone" },
  { name: "Mono Proof", layer: "feature", palette: 6, motion: 4, platform: "twitter", frame: "browser" },
  { name: "Growth Stat", layer: "feature", palette: 7, motion: 12, platform: "twitter", frame: "browser" },
  { name: "Big Sale", layer: "sale", palette: 5, motion: 9, platform: "instagram", frame: "phone" },
  // One-tap social launch cards (free).
  { name: "Tweet Launch", layer: "social", palette: 3, motion: 2, platform: "twitter", frame: "browser", social: true },
  { name: "Tweet Deal", layer: "sale", palette: 1, motion: 0, platform: "twitter", frame: "browser", social: true },
  // New Pro packs (premium backdrops).
  { name: "Neon Night", layer: "premium", palette: 8, motion: 15, platform: "twitter", frame: "phone", pro: true },
  { name: "Cinematic", layer: "premium", palette: 6, motion: 16, platform: "producthunt", frame: "browser", pro: true },
  { name: "Holo Launch", layer: "launch", palette: 8, motion: 17, platform: "instagram", frame: "phone", pro: true },
  { name: "Spotlight Pro", layer: "premium", palette: 4, motion: 14, platform: "twitter", frame: "tablet", pro: true },
  { name: "Tweet Premium", layer: "premium", palette: 8, motion: 15, platform: "twitter", frame: "browser", pro: true, social: true },
];
const ARROW_GLYPHS = ["↘", "↗", "↙", "↖", "→", "←", "↑", "↓", "➜", "➤", "⮕", "👉"];
const EMOJI_GLYPHS = ["🔥", "✨", "🚀", "⭐", "💎", "✅", "🎉", "⚡", "👀", "🏆", "💰", "❤️"];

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

// Normalize user input to a secure URL. Bare hosts ("example.com") get an
// https:// prefix; http:// is upgraded to https:// (we only capture secure
// sites); non-web schemes and hostless input are rejected (-> null).
function toHttps(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  const scheme = s.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (scheme) {
    if (!/^https?$/i.test(scheme[1])) return null; // ftp:, javascript:, etc.
    s = s.replace(/^http:\/\//i, "https://");
  } else {
    s = "https://" + s.replace(/^\/+/, "");
  }
  try {
    const u = new URL(s);
    return u.hostname.includes(".") ? u.href : null; // need a real domain
  } catch {
    return null;
  }
}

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

const SECTION_COLORS = [
  { bg: "bg-blue-950/60", border: "border-blue-700", text: "text-blue-300", hover: "hover:bg-blue-900/80", glow: "shadow-lg shadow-blue-900/50" },
  { bg: "bg-emerald-950/60", border: "border-emerald-700", text: "text-emerald-300", hover: "hover:bg-emerald-900/80", glow: "shadow-lg shadow-emerald-900/50" },
  { bg: "bg-purple-950/60", border: "border-purple-700", text: "text-purple-300", hover: "hover:bg-purple-900/80", glow: "shadow-lg shadow-purple-900/50" },
  { bg: "bg-rose-950/60", border: "border-rose-700", text: "text-rose-300", hover: "hover:bg-rose-900/80", glow: "shadow-lg shadow-rose-900/50" },
  { bg: "bg-amber-950/60", border: "border-amber-700", text: "text-amber-300", hover: "hover:bg-amber-900/80", glow: "shadow-lg shadow-amber-900/50" },
  { bg: "bg-cyan-950/60", border: "border-cyan-700", text: "text-cyan-300", hover: "hover:bg-cyan-900/80", glow: "shadow-lg shadow-cyan-900/50" },
  { bg: "bg-violet-950/60", border: "border-violet-700", text: "text-violet-300", hover: "hover:bg-violet-900/80", glow: "shadow-lg shadow-violet-900/50" },
  { bg: "bg-teal-950/60", border: "border-teal-700", text: "text-teal-300", hover: "hover:bg-teal-900/80", glow: "shadow-lg shadow-teal-900/50" },
];

function PanelSection({ title, children, index, isActive, onOpen }: { title: string; children: React.ReactNode; index: number; isActive: boolean; onOpen: () => void }) {
  const color = SECTION_COLORS[index % SECTION_COLORS.length];

  return (
    <details open={isActive} onToggle={(e) => { if (e.currentTarget.open) onOpen(); }} className={`group rounded-xl border ${color.border} ${color.bg} shadow-sm shadow-black/20 transition-shadow ${isActive ? color.glow : ""}`}>
      <summary className={`flex cursor-pointer list-none items-center justify-between rounded-xl px-3 py-2.5 text-xs font-bold uppercase tracking-wide ${color.text} transition ${color.hover} [&::-webkit-details-marker]:hidden`}>
        <span>{title}</span>
        <span className="opacity-60 transition group-open:rotate-90">›</span>
      </summary>
      <div className="space-y-3 border-t border-zinc-900 px-3 py-3">
        {children}
      </div>
    </details>
  );
}

export default function App() {
  const canvasEl = useRef<HTMLCanvasElement>(null); // hidden full-composite — the export/share source
  const bgCanvasEl = useRef<HTMLCanvasElement>(null); // visible backdrop layer (motion composites on top of this)
  const fgCanvasEl = useRef<HTMLCanvasElement>(null); // visible device + overlays, transparent bg, on top of motion
  const overlayEl = useRef<HTMLCanvasElement>(null);
  const bgFileRef = useRef<HTMLInputElement>(null);
  const studio = useRef<Canvas | null>(null); // full mockup (bg+device) — kept current for PNG/GIF/MP4 export
  const bgStudio = useRef<Canvas | null>(null); // backdrop-only display layer
  const fgStudio = useRef<Canvas | null>(null); // foreground-only display layer
  const captureRun = useRef(0);
  const renderRun = useRef(0);
  const paintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRender = useRef<Parameters<typeof renderMockup>[1] | null>(null);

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
  const [scales, setScales] = useState<number[]>([]); // per-capture device size in the combined grid (1 = default)
  const [rotations, setRotations] = useState<number[]>([]); // per-capture rotation in the combined grid (0 = default)
  const [activeSlide, setActiveSlide] = useState(0);

  // Global style (applies to every slide).
  const [colors, setColors] = useState<[string, string]>(["#27272a", "#09090b"]);
  const [title, setTitle] = useState("");
  const [logo, setLogo] = useState<string | null>(null);
  const [siteLogo, setSiteLogo] = useState<string | null>(null);
  const [logoPos, setLogoPos] = useState<LogoPosition>({ x: 0, y: 0, scale: 1, opacity: 1 });
  const [titleOffset, setTitleOffset] = useState<Offset>({ x: 0, y: 0 });
  const [titleShadow, setTitleShadow] = useState(1);
  const [platform, setPlatform] = useState<PlatformKey>("twitter");
  const [crop, setCrop] = useState<Crop>({ x: 0.3, y: 0.25, w: 0.4, h: 0.3 });
  const [background, setBackground] = useState<BgStyle>("gradient");
  const [bgImage, setBgImage] = useState<string | null>(null);
  const [credit, setCredit] = useState(true); // "made with HypeIt" tag (Pro can hide)
  const [proPreview, setProPreview] = useState(false); // showing a Pro look to a free user
  const [deviceShadow, setDeviceShadow] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [tilt3d, setTilt3d] = useState(false);
  // Social-post card mode (renders an X launch-tweet card instead of a device).
  // The card itself is free (watermarked when not Pro); animated + clean export
  // ride the existing GIF/MP4 + watermark gates.
  const [socialMode, setSocialMode] = useState(false);
  const [cardTheme, setCardTheme] = useState<"light" | "dark">("dark");
  const [cardName, setCardName] = useState("");
  const [cardHandle, setCardHandle] = useState("");
  const [cardBody, setCardBody] = useState("");
  const [cardVerified, setCardVerified] = useState(true);
  const [cardEmbed, setCardEmbed] = useState(true);
  const [titlePos, setTitlePos] = useState<"top" | "bottom">("bottom");
  const [titleFont, setTitleFont] = useState<TitleFont>("mono");
  const [titleColor, setTitleColor] = useState("#fafafa");
  const [animationEffect, setAnimationEffect] = useState<AnimationEffect>("float");
  const [bgMotion, setBgMotion] = useState<BgMotion>("none");
  const [bgMotionIntensity, setBgMotionIntensity] = useState(0.6);
  const [activeLook, setActiveLook] = useState<string | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [exportingGif, setExportingGif] = useState(false);
  const [exportingMp4, setExportingMp4] = useState(false);
  const [proNote, setProNote] = useState("");
  const [showUrlPanel, setShowUrlPanel] = useState(true);
  const [hypeLayers, setHypeLayers] = useState<HypeLayer[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [activeSectionIndex, setActiveSectionIndex] = useState<number | null>(null);

  const primary = captures[0] ?? null;
  const isCombined = captures.length > 1 && activeSlide >= captures.length;
  const activeCapture = isCombined ? null : captures[activeSlide] ?? null;
  const activeFrame = frames[activeSlide] ?? "phone";

  function setActiveFrame(f: FrameKind) {
    setFrames((cur) => cur.map((x, i) => (i === activeSlide ? f : x)));
  }
  function setFrameAt(index: number, frame: FrameKind) {
    setFrames((cur) => captures.map((_capture, i) => (i === index ? frame : cur[i] ?? "browser")));
  }
  function moveLogo(dx: number, dy: number) {
    setLogoPos((cur) => ({ ...cur, x: cur.x + dx, y: cur.y + dy }));
  }
  function applyFrameMix(mix: FrameKind[]) {
    setFrames(() => captures.map((_capture, i) => mix[i % mix.length]));
  }
  async function useLogoTemplate(dataUrl: string) {
    setLogo(await rasterizeLogo(dataUrl));
  }
  function restoreSiteLogo() {
    if (siteLogo) setLogo(siteLogo);
  }
  function refreshStudio() {
    window.location.reload();
  }
  function layerColors() {
    const accent = primary?.brand.dominantColors?.[0] ?? colors[0] ?? "#f97316";
    const dark = luma(rgbParts(accent)) > 0.62 ? "#09090b" : "#fafafa";
    return { accent, dark };
  }
  function templateMode(): TemplateMode {
    if (isCombined) return "combined";
    if (activeFrame === "browser") return "browser";
    if (activeFrame === "tablet") return "tablet";
    return "phone";
  }
  function anchors(mode = templateMode()) {
    if (mode === "combined") return {
      headline: { x: 0.5, y: 0.09, size: 0.58 },
      badge: { x: 0.19, y: 0.12, size: 0.72 },
      price: { x: 0.82, y: 0.12, size: 0.78 },
      cta: { x: 0.5, y: 0.84, size: 0.78 },
      arrow: { x: 0.82, y: 0.84, size: 0.74 },
      emoji: { x: 0.13, y: 0.87, size: 0.74 },
    };
    if (mode === "browser") return {
      headline: { x: 0.5, y: 0.12, size: 0.68 },
      badge: { x: 0.18, y: 0.2, size: 0.74 },
      price: { x: 0.82, y: 0.2, size: 0.82 },
      cta: { x: 0.78, y: 0.78, size: 0.82 },
      arrow: { x: 0.28, y: 0.34, size: 0.82 },
      emoji: { x: 0.18, y: 0.78, size: 0.78 },
    };
    if (mode === "tablet") return {
      headline: { x: 0.5, y: 0.12, size: 0.7 },
      badge: { x: 0.21, y: 0.22, size: 0.76 },
      price: { x: 0.78, y: 0.22, size: 0.82 },
      cta: { x: 0.76, y: 0.76, size: 0.84 },
      arrow: { x: 0.31, y: 0.32, size: 0.82 },
      emoji: { x: 0.19, y: 0.76, size: 0.78 },
    };
    return {
      headline: { x: 0.5, y: 0.11, size: 0.56 },
      badge: { x: 0.24, y: 0.17, size: 0.62 },
      price: { x: 0.78, y: 0.18, size: 0.68 },
      cta: { x: 0.5, y: 0.80, size: 0.72 },
      arrow: { x: 0.3, y: 0.34, size: 0.86 },
      emoji: { x: 0.18, y: 0.78, size: 0.68 },
    };
  }
  function makeHypeLayer(kind: HypeLayerKind, text: string | undefined, patch: Partial<HypeLayer> = {}, mode = templateMode()): HypeLayer {
    const { accent, dark } = layerColors();
    const pos = anchors(mode)[kind];
    const defaults: Record<HypeLayerKind, Partial<HypeLayer>> = {
      headline: { text: text || primary?.brand.title || title || "Launch-ready in minutes", ...pos, color: "#ffffff", bgColor: accent },
      cta: { text: text || "Get it now", ...pos, color: dark, bgColor: accent },
      emoji: { text: text || "🔥", ...pos, color: "#ffffff", bgColor: accent },
      arrow: { text: text || "↘", ...pos, color: accent, bgColor: accent },
      badge: { text: text || "NEW", ...pos, color: dark, bgColor: accent },
      price: { text: text || "$19", ...pos, color: dark, bgColor: accent },
    };
    return {
      id: crypto.randomUUID(),
      kind,
      text: defaults[kind].text ?? "Hype",
      x: defaults[kind].x ?? 0.5,
      y: defaults[kind].y ?? 0.5,
      size: defaults[kind].size ?? 1,
      color: defaults[kind].color ?? "#ffffff",
      bgColor: defaults[kind].bgColor ?? accent,
      opacity: 1,
      visible: true,
      ...patch,
    };
  }
  function addHypeLayer(kind: HypeLayerKind, text?: string) {
    const layer = makeHypeLayer(kind, text);
    setHypeLayers((cur) => [...cur, layer]);
    setSelectedLayerId(layer.id);
  }
  function applyLayerTemplate(template: "launch" | "sale" | "feature" | "social" | "premium", palette = HYPE_PALETTES[0], mode = templateMode()) {
    const headlineText = primary?.brand.title || title || "Built for launch";
    const a = anchors(mode);
    const templateLayers: HypeLayer[] = template === "launch" ? [
      makeHypeLayer("badge", "NEW DROP", { ...a.badge, bgColor: palette.accent, color: palette.ink }, mode),
      makeHypeLayer("headline", headlineText, { ...a.headline, color: palette.soft, bgColor: palette.accent }, mode),
      makeHypeLayer("cta", "Try it now", { ...a.cta, bgColor: palette.accent, color: palette.ink }, mode),
    ] : template === "sale" ? [
      makeHypeLayer("badge", "LIMITED", { ...a.badge, bgColor: "#ef4444", color: "#ffffff" }, mode),
      makeHypeLayer("price", "$19", { ...a.price, size: a.price.size + 0.12, bgColor: palette.accent, color: palette.ink }, mode),
      makeHypeLayer("headline", "Launch deal is live", { ...a.headline, y: mode === "combined" ? 0.91 : mode === "phone" ? 0.79 : 0.84, size: a.headline.size - 0.05, color: palette.soft, bgColor: palette.accent }, mode),
      makeHypeLayer("cta", "Get the deal", { ...a.cta, y: mode === "combined" ? 0.84 : mode === "phone" ? 0.9 : 0.74, bgColor: palette.accent, color: palette.ink }, mode),
    ] : template === "feature" ? [
      makeHypeLayer("badge", "FEATURED", { ...a.badge, y: mode === "combined" ? a.badge.y : 0.78, bgColor: palette.accent, color: palette.ink }, mode),
      makeHypeLayer("headline", "Feature highlight", { ...a.headline, color: palette.soft, bgColor: palette.accent }, mode),
      makeHypeLayer("cta", "See why", { ...a.cta, bgColor: palette.accent, color: palette.ink }, mode),
    ] : template === "social" ? [
      makeHypeLayer("emoji", "✨", { ...a.emoji, color: palette.accent }, mode),
      makeHypeLayer("badge", "SHARE THIS", { ...a.badge, x: mode === "combined" ? 0.82 : 0.78, bgColor: palette.accent, color: palette.ink }, mode),
      makeHypeLayer("headline", "Made to post fast", { ...a.headline, y: mode === "combined" ? 0.91 : 0.83, color: palette.soft, bgColor: palette.accent }, mode),
      makeHypeLayer("cta", "Post it", { ...a.cta, x: mode === "combined" ? 0.5 : 0.24, y: mode === "combined" ? 0.84 : 0.74, bgColor: palette.accent, color: palette.ink }, mode),
    ] : [
      makeHypeLayer("badge", "PRO", { ...a.badge, bgColor: palette.accent, color: palette.ink }, mode),
      makeHypeLayer("headline", "Premium product moment", { ...a.headline, color: palette.soft, bgColor: palette.accent }, mode),
      makeHypeLayer("price", "$49", { ...a.price, bgColor: palette.accent, color: palette.ink }, mode),
      makeHypeLayer("cta", "Upgrade now", { ...a.cta, x: mode === "combined" ? 0.5 : 0.25, bgColor: palette.accent, color: palette.ink }, mode),
    ];
    setHypeLayers(templateLayers);
    setSelectedLayerId(templateLayers[templateLayers.length - 1]?.id ?? null);
  }
  function updateHypeLayer(id: string, patch: Partial<HypeLayer>) {
    setHypeLayers((cur) => cur.map((layer) => (layer.id === id ? { ...layer, ...patch } : layer)));
  }
  function deleteHypeLayer(id: string) {
    setHypeLayers((cur) => cur.filter((layer) => layer.id !== id));
    setSelectedLayerId((cur) => (cur === id ? null : cur));
  }
  function applyPreset(p: Preset) {
    setBackground(p.background);
    setTitleFont(p.titleFont);
    setTitleColor(p.titleColor);
    setTitlePos(p.titlePos);
    setDeviceShadow(p.deviceShadow);
    setZoom(p.zoom);
    setRotation(p.rotation ?? 0);
    setTilt3d(p.tilt3d ?? false);
    if (p.colors) setColors(p.colors);
  }
  function saveCurrentBrandKit() {
    saveBrandKit({ colors, logo: logo ?? siteLogo, titleFont, titleColor });
    setTick("Brand kit saved — apply it on any capture.");
  }
  function applyBrandKit() {
    const k = loadBrandKit();
    if (!k) { setTick("No brand kit saved yet — save one first."); return; }
    setColors(k.colors);
    if (k.logo) { setLogo(k.logo); }
    setTitleFont(k.titleFont);
    setTitleColor(k.titleColor);
    setTick("Brand kit applied.");
  }
  function onBgImagePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setBgImage(String(reader.result));
    reader.readAsDataURL(file);
  }
  // Return the current capture to its freshly-loaded clean look (no re-fetch):
  // device + single title, brand colors, everything else cleared to defaults.
  function resetStudio() {
    const cap = captures[activeSlide] ?? captures[0];
    if (cap) {
      setColors(pickColors(cap.brand.dominantColors));
      setTitle(cap.brand.title || "");
      const brandName = cap.brand.title?.split(/[|–—\-·]/)[0].trim() || cap.host;
      setCardName(brandName);
      setCardHandle(cap.host.replace(/^www\./, "").split(".")[0]);
      setCardBody(cap.brand.headline || cap.brand.description || `We just shipped ${brandName} \u{1F680}`);
    }
    setHypeLayers([]);
    setSelectedLayerId(null);
    setSocialMode(false);
    setBgImage(null);
    setZoom(1); setRotation(0); setTilt3d(false); setRotations([]);
    setBackground("gradient");
    setTitleFont("mono"); setTitleColor("#fafafa"); setTitlePos("bottom");
    setTitleOffset({ x: 0, y: 0 }); setTitleShadow(1);
    setDeviceShadow(1);
    setLogo(siteLogo);
    setLogoPos({ x: 0, y: 0, scale: 1, opacity: 1 });
    setActiveFrame("phone");
    setActiveLook(null);
    setProPreview(false);
    setBgMotion("none");
    setCredit(true);
    setTick("Reset to the default look.");
  }
  function applyMotionTemplate(template: (typeof MOTION_TEMPLATES)[number]) {
    setBackground(template.background);
    setAnimationEffect(template.effect);
    setBgMotion(template.motion);
    setBgMotionIntensity(template.intensity);
    if (template.colors) setColors(template.colors);
  }
  function applyTemplatePack(pack: (typeof TEMPLATE_PACKS)[number]) {
    const mode = isCombined ? "combined" : pack.frame === "browser" || pack.frame === "tablet" ? pack.frame : "phone";
    if (pack.platform) setPlatform(pack.platform);
    if (pack.frame && !isCombined) setActiveFrame(pack.frame);
    applyMotionTemplate(MOTION_TEMPLATES[pack.motion]);
    applyLayerTemplate(pack.layer, HYPE_PALETTES[pack.palette], mode);
    // Social packs flip to the launch-card; others ensure device mode.
    setSocialMode(!!pack.social);
  }

  // Unified "Looks" catalog for the carousel: full template packs, then style-only
  // presets, then motion-only looks. Premium-tier looks are tagged `pro` and gated
  // by the paywall seam (canUse) — unlocked while IS_PRO is true.
  // Stable swatch fallback — must NOT be the live `colors` state, or applying a
  // look (which calls setColors) would recolor every other tile in the carousel.
  const swatchFallback: [string, string] = ["#3f3f46", "#18181b"];
  const looks: LookItem[] = [
    ...TEMPLATE_PACKS.map((p) => {
      const m = MOTION_TEMPLATES[p.motion];
      return {
        name: p.name, kind: "pack" as const, pro: p.pro ?? p.layer === "premium",
        swatch: { colors: m.colors ?? swatchFallback, motion: m.motion },
        apply: () => applyTemplatePack(p),
      };
    }),
    ...PRESETS.map((p) => ({
      name: p.name, kind: "style" as const, pro: p.pro,
      swatch: { colors: p.colors ?? swatchFallback, motion: "none" as BgMotion },
      apply: () => applyPreset(p),
    })),
    ...MOTION_TEMPLATES.map((m) => ({
      name: m.name, kind: "motion" as const,
      pro: ["colorrays", "neonwave", "starfield", "fireworks", "ripple"].includes(m.motion),
      swatch: { colors: m.colors ?? swatchFallback, motion: m.motion },
      apply: () => applyMotionTemplate(m),
    })),
  ];

  // All looks for the single under-canvas Quick Hype strip: packs first (fast
  // full looks), then style presets, then motion — free before Pro within each.
  const kindOrder: Record<LookItem["kind"], number> = { pack: 0, style: 1, motion: 2 };
  const featuredLooks = [...looks].sort((a, b) =>
    kindOrder[a.kind] !== kindOrder[b.kind] ? kindOrder[a.kind] - kindOrder[b.kind] : Number(!!a.pro) - Number(!!b.pro)
  );

  function pickLook(item: LookItem) {
    // Pro looks still APPLY for free users (real preview) but flag a PRO preview
    // overlay; export stays Pro-gated server-side. Non-Pro clears the flag.
    const locked = !!item.pro && !canUse("premiumEffects");
    item.apply();
    setActiveLook(item.name);
    setProPreview(locked);
    if (locked) flashPro(`"${item.name}" is Pro — preview shown. Upgrade to export it clean.`);
  }

  useEffect(() => {
    if (canvasEl.current && !studio.current) studio.current = createStudio(canvasEl.current);
    if (bgCanvasEl.current && !bgStudio.current) bgStudio.current = createStudio(bgCanvasEl.current);
    if (fgCanvasEl.current && !fgStudio.current) fgStudio.current = createStudio(fgCanvasEl.current);
    return () => {
      studio.current?.dispose();
      bgStudio.current?.dispose();
      fgStudio.current?.dispose();
      studio.current = bgStudio.current = fgStudio.current = null;
    };
  }, []);

  // Auth on load: consume a magic-link ?token (then clean the URL), otherwise
  // resolve any stored session. Failures fall back to signed-out (no throw).
  useEffect(() => {
    // If signed in but free, reconcile against Dodo by email once — self-heals
    // paid users the webhook missed (direct payment-link buys carry no user_id).
    const healIfFree = async (a: Account | null) => {
      if (a && a.plan !== "pro") {
        const plan = await syncBilling();
        if (plan === "pro") return await fetchMe();
      }
      return a;
    };

    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");
    if (token) {
      // verifyMagic returns plan "free"; refresh from /me for the true plan
      // (a returning Pro user must not be shown free until reload).
      verifyMagic(token)
        .then(() => fetchMe())
        .then(healIfFree)
        .then(setAccount)
        .catch(() => {})
        .finally(() => window.history.replaceState({}, "", "/studio"));
    } else if (params.get("upgraded")) {
      // Returned from checkout. Reconcile against Dodo a few times until the
      // plan flips to pro (webhook may be async/missed; sync is the backstop).
      window.history.replaceState({}, "", "/studio");
      let tries = 0;
      const poll = async () => {
        const plan = await syncBilling();
        const a = await fetchMe();
        setAccount(a);
        if (plan !== "pro" && a?.plan !== "pro" && ++tries < 5) setTimeout(poll, 2000);
      };
      poll().catch(() => {});
    } else {
      fetchMe().then(healIfFree).then(setAccount).catch(() => {});
    }
  }, []);

  // Keep the feature gates in sync with the signed-in plan (signed-out = free).
  useEffect(() => { setPlan(account?.plan); }, [account]);

  function flashPro(msg: string) {
    setProNote(msg);
    setTimeout(() => setProNote(""), 4000);
  }
  // Run `action` if the plan unlocks `feature`, else surface an upgrade nudge.
  function gatePro(feature: ProFeature, label: string, action: () => void) {
    if (canUse(feature)) action();
    else flashPro(`${label} is a Pro feature — upgrade to unlock.`);
  }

  useEffect(() => {
    if (status !== "ready" || hypeLayers.length === 0) return;
    const a = anchors();
    setHypeLayers((cur) => cur.map((layer) => {
      const anchor = a[layer.kind];
      return anchor ? { ...layer, x: anchor.x, y: anchor.y, size: Math.min(layer.size, anchor.size + 0.18) } : layer;
    }));
  }, [activeFrame, isCombined]);

  // Re-render the active slide whenever inputs change.
  useEffect(() => {
    if (status !== "ready" || captures.length === 0 || !studio.current) return;
    const run = ++renderRun.current;
    // A headline hype layer IS the title — suppress the plain title when one is
    // visible so they never render on top of each other (load + templates).
    const hasHeadline = hypeLayers.some((l) => l.kind === "headline" && l.visible !== false);
    const common = {
      colors, title: hasHeadline ? "" : title, logo, logoPos, titleShadow, platform, crop,
      background, bgImage, deviceShadow, zoom, rotation, tilt3d, titlePos, titleFont, titleColor, titleOffset, hypeLayers,
      watermark: account?.plan !== "pro", // free + signed-out get the tiled mark
      credit, // "made with HypeIt" tag — on by default; Pro can hide
      proPreview, // free user previewing a Pro look → PRO badge
    };
    // Preview is a 3-layer stack so live motion composites BEHIND the device,
    // matching the GIF/MP4 export: bg canvas (backdrop) → motion overlay → fg
    // canvas (device + overlays, transparent). The hidden `studio` keeps the
    // full composite current for the still PNG / GIF / MP4 export source.
    // Renders are sequential — renderMockup sets module-level globals (rotation,
    // tilt, shadow), so parallel renders would race them.
    const paint = async (opts: Parameters<typeof renderMockup>[1]) => {
      const c = studio.current;
      if (!c) return;
      const current = () => run === renderRun.current;
      await renderMockup(c, opts); // full composite (export source)
      if (!current()) return;
      if (bgStudio.current) await renderMockup(bgStudio.current, { ...opts, layer: "bg" });
      if (!current()) return;
      if (fgStudio.current) await renderMockup(fgStudio.current, { ...opts, layer: "fg" });
    };
    if (isCombined) {
      const gridItems = captures.map((c, i) => {
        const frame = frames[i] ?? "browser";
        return { frame, screenshot: frame === "phone" ? c.shots.mobile : c.shots.desktop, scale: scales[i] ?? 1, rotation: rotations[i] ?? 0 };
      });
      const opts = { ...common, screenshot: gridItems[0].screenshot, gridItems, frame: "browser" as FrameKind };
      latestRender.current = opts;
      if (paintTimer.current) clearTimeout(paintTimer.current);
      paintTimer.current = setTimeout(() => paint(opts), 80);
    } else {
      const c = captures[activeSlide] ?? captures[0];
      const f = frames[activeSlide] ?? "phone";
      const screenshot = f === "phone" ? c.shots.mobile : c.shots.desktop;
      const socialCard = socialMode
        ? {
            network: "x" as const,
            theme: cardTheme,
            name: cardName || c.brand.title || c.host,
            handle: cardHandle || c.host.replace(/^www\./, "").split(".")[0],
            body: cardBody || c.brand.headline || c.brand.title || "",
            avatar: siteLogo || logo,
            verified: cardVerified,
            embedScreenshot: cardEmbed,
            replies: 18, reposts: 124, likes: 980,
          }
        : undefined;
      // Embed the desktop shot in the card (landscape reads better as media).
      const opts = { ...common, screenshot: socialMode ? c.shots.desktop : screenshot, frame: f, socialCard };
      latestRender.current = opts;
      if (paintTimer.current) clearTimeout(paintTimer.current);
      paintTimer.current = setTimeout(() => paint(opts), 80);
    }
  }, [status, captures, frames, scales, rotations, activeSlide, isCombined, colors, title, logo, logoPos, titleShadow, platform, crop, background, bgImage, deviceShadow, zoom, rotation, tilt3d, titlePos, titleFont, titleColor, titleOffset, hypeLayers, account?.plan, socialMode, cardTheme, cardName, cardHandle, cardBody, cardVerified, cardEmbed, siteLogo, credit, proPreview]);

  // Live background-motion preview: animate the motion onto the middle overlay
  // canvas, reusing the exact draw fn the GIF export uses so they match. The
  // overlay is `absolute inset-0` over the bg canvas, so it already matches the
  // responsive display size via CSS — we only sync its pixel buffer each frame.
  useEffect(() => {
    const overlay = overlayEl.current;
    if (!overlay || status !== "ready" || bgMotion === "none") {
      const ctx = overlay?.getContext("2d");
      if (ctx && overlay) ctx.clearRect(0, 0, overlay.width, overlay.height);
      return;
    }
    const ctx = overlay.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const PERIOD = 2600; // ms per motion loop
    const start = performance.now();

    const frame = () => {
      const cssW = overlay.clientWidth;
      const cssH = overlay.clientHeight;
      if (cssW > 0 && cssH > 0) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const bw = Math.round(cssW * dpr);
        const bh = Math.round(cssH * dpr);
        if (overlay.width !== bw || overlay.height !== bh) { overlay.width = bw; overlay.height = bh; }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssW, cssH);
        const t = ((performance.now() - start) % PERIOD) / PERIOD;
        drawMotionBackground(ctx, bgMotion, t, cssW, cssH, bgMotionIntensity, colors);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [status, bgMotion, bgMotionIntensity, colors, activeSlide, isCombined]);

  async function onCapture() {
    const primary = toHttps(url);
    if (!primary) {
      setStatus("error");
      setError("Enter a valid site, e.g. example.com");
      return;
    }
    setUrl(primary); // reflect the normalized (https) URL back in the field
    const run = ++captureRun.current;
    const urls = [primary, ...extraUrls.map(toHttps).filter((u): u is string => u !== null)];
    setShowUrlPanel(true);
    setStatus("capturing");
    setError("");
    setTick(`Starting ${urls.length} capture${urls.length === 1 ? "" : "s"}…`);
    try {
      const results = await Promise.allSettled(
        urls.map((u, i) => capture(u, (s) => {
          if (captureRun.current === run) setTick(`Page ${i + 1}/${urls.length}: ${s}`);
        }))
      );
      if (captureRun.current !== run) return;
      const captures = results
        .filter((r): r is PromiseFulfilledResult<CaptureResult> => r.status === "fulfilled")
        .map((r) => r.value);
      const failures = results
        .map((r, i) => r.status === "rejected" ? `${i + 1}. ${urls[i]}: ${String(r.reason?.message || r.reason)}` : null)
        .filter(Boolean);
      if (captures.length === 0) {
        throw new Error(failures[0] || "No URLs captured.");
      }

      // Product-ready guard: when the scraper flags a blank/failed render but the
      // page exposes an og:image, use that as the shot so the mockup is never
      // empty. Proxied through the API for an untainted (exportable) canvas.
      await Promise.all(captures.map(async (c) => {
        if (c.brand.quality?.weakRender && c.brand.ogImage) {
          const proxied = await fetchFavicon(c.brand.ogImage);
          if (proxied) c.shots = { mobile: proxied, desktop: proxied };
        }
      }));

      const r = captures[0];
      setCaptures(captures);
      setFrames(captures.map((_capture, i) => (i === 0 ? "phone" : "browser")));
      setScales(captures.map(() => 1));
      setRotations(captures.map(() => 0));
      setActiveSlide(0);
      setColors(pickColors(r.brand.dominantColors));
      setTitle(r.brand.title || "");
      // Auto-fill the social card from brand data (editable afterwards).
      const brandName = r.brand.title?.split(/[|–—\-·]/)[0].trim() || r.host;
      const baseHandle = r.host.replace(/^www\./, "").split(".")[0];
      setCardName(brandName);
      setCardHandle(baseHandle);
      setCardBody(r.brand.headline || r.brand.description || `We just shipped ${brandName} \u{1F680}`);
      setLogo(null);
      setSiteLogo(null);
      // Clean default: device + a single title. Hype layers are opt-in via the
      // Quick Hype carousel (avoids the title showing twice + pile-up on load).
      setHypeLayers([]);
      setSelectedLayerId(null);
      setStatus("ready");
      setShowUrlPanel(false);
      setTick(failures.length ? `Captured ${captures.length}/${urls.length}. ${failures.length} failed.` : `Captured ${captures.length}/${urls.length}.`);
      setError(failures.length ? failures.join(" | ") : "");
      const fav =
        r.brand.favicons.find((f) => /\.(png|jpe?g|webp)(\?|$)/i.test(f.href)) ||
        r.brand.favicons.find((f) => !/\.svg/i.test(f.href));
      if (fav) fetchFavicon(fav.href).then((d) => {
        if (captureRun.current === run && d) {
          setSiteLogo(d);
          setLogo(d);
        }
      });
    } catch (e) {
      setShowUrlPanel(true);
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

  // Render the backdrop + foreground as separate layers (so motion composites
  // BEHIND the device), then restore the normal display. Returns data URLs.
  async function renderLayers(): Promise<{ bgUrl: string; fgUrl: string } | null> {
    const c = studio.current;
    const opts = latestRender.current;
    if (!c || !opts) return null;
    await renderMockup(c, { ...opts, layer: "bg" });
    const bgUrl = c.toDataURL({ format: "png", multiplier: 1 });
    await renderMockup(c, { ...opts, layer: "fg" });
    const fgUrl = c.toDataURL({ format: "png", multiplier: 1 });
    await renderMockup(c, opts); // restore the on-screen composite
    return { bgUrl, fgUrl };
  }

  async function onExportGif() {
    if (!studio.current || exportingGif) return;
    if (!isPro()) return flashPro("Animated GIF export is a Pro feature — upgrade to unlock.");
    setExportingGif(true);
    try {
      const layers = await renderLayers();
      if (layers) await exportGif(layers.bgUrl, layers.fgUrl, `hypeit-${shareHost}-${animationEffect}.gif`, animationEffect, bgMotion, bgMotionIntensity, colors);
    } finally {
      setExportingGif(false);
    }
  }

  async function onExportMp4() {
    if (!studio.current || exportingMp4) return;
    if (!isPro()) return flashPro("MP4 video export is a Pro feature — upgrade to unlock.");
    setExportingMp4(true);
    try {
      const layers = await renderLayers();
      if (layers) await exportMp4(layers.bgUrl, layers.fgUrl, `hypeit-${shareHost}-${bgMotion}.mp4`, bgMotion, bgMotionIntensity, colors);
    } catch (e) {
      flashPro(String((e as Error).message));
    } finally {
      setExportingMp4(false);
    }
  }

  const isReady = status === "ready";
  const shareHost = isCombined ? "combined" : activeCapture?.host ?? "site";

  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="border-b border-zinc-800 px-4 py-3 lg:py-4 sticky top-0 bg-zinc-950/95 backdrop-blur z-40">
        <div className="max-w-[90rem] mx-auto flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 lg:gap-0">
          <button onClick={refreshStudio} className="text-2xl lg:text-3xl font-semibold tracking-tight lg:text-center transition hover:text-white" title="Refresh HypeIt">
            Hype<span className="text-zinc-500">It</span>
          </button>
          <div className="flex items-center gap-2 justify-between lg:justify-end">
            <AuthBar account={account} onChange={setAccount} />
            <button onClick={refreshStudio} className="rounded-md border border-zinc-800 px-2.5 py-1 text-xs font-semibold text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-100">
              Refresh
            </button>
          </div>
        </div>
      </header>

      {/* URL Input */}
      <div className="border-b border-zinc-800 bg-zinc-900/40">
        <details open={showUrlPanel || !isReady} onToggle={(e) => setShowUrlPanel(e.currentTarget.open)} className="max-w-[90rem] mx-auto px-4 py-3">
          <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold uppercase tracking-wide text-zinc-500 transition hover:text-zinc-200 [&::-webkit-details-marker]:hidden">
            <span>{isReady ? `${captures.length} URL${captures.length === 1 ? "" : "s"} loaded` : "Add URL"}</span>
            <span className="normal-case text-zinc-600">{showUrlPanel || !isReady ? "Collapse" : "Edit URLs"}</span>
          </summary>
        <div className="space-y-2 pt-3">
          <div className="flex gap-2">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && onCapture()}
              placeholder="your-deployed-site.com"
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
                placeholder={`another-page.com (page ${i + 2})`}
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
                onClick={() => gatePro("multiUrl", "Multi-page mockups", () => addExtraUrl())}
                className="text-xs text-zinc-500 hover:text-zinc-200 border border-zinc-800 hover:border-zinc-600 rounded px-2 py-1"
              >
                + add page <span className="text-zinc-600">{isPro() ? "(up to 4)" : "PRO"}</span>
              </button>
            )}
            {primary?.brand.links?.slice(0, 6).map((l) => (
              <button
                key={l.href}
                onClick={() => extraUrls.length < 3 && gatePro("multiUrl", "Multi-page mockups", () => addExtraUrl(l.href))}
                disabled={extraUrls.length >= 3 || extraUrls.includes(l.href)}
                title={l.href}
                className="text-xs text-zinc-400 bg-zinc-900 border border-zinc-800 rounded px-2 py-1 hover:border-zinc-600 hover:text-zinc-200 disabled:opacity-40"
              >
                + {l.label || l.href}
              </button>
            ))}
          </div>
        </div>
        </details>
        {(status === "error" || (status === "ready" && error)) && (
          <div className="mt-3 max-w-[90rem] mx-auto flex items-start gap-3 flex-wrap">
            <p className="text-red-400 text-xs flex-1 min-w-[12rem]">⚠ {error}</p>
            <button
              onClick={() => onCapture()}
              className="rounded-md border border-zinc-800 px-2.5 py-1 text-xs font-semibold text-zinc-400 transition hover:border-zinc-600 hover:text-zinc-100 whitespace-nowrap"
              title="Re-run the capture without losing your URLs"
            >
              ↻ Re-HypeIt
            </button>
          </div>
        )}
        {proNote && <p className="text-amber-400 text-xs mt-3 max-w-[90rem] mx-auto">⚡ {proNote}</p>}
      </div>

      {/* Studio: [ Sources | Canvas | Style ] on desktop. */}
      <div className="flex-1 flex flex-col lg:flex-row px-4 py-6 max-w-[90rem] mx-auto w-full gap-6">
        {/* Left — Sources / pages / logo / layout (desktop) */}
        <aside className={`hidden lg:block w-60 shrink-0 space-y-4 overflow-y-auto max-h-[calc(100vh-220px)] ${isReady ? "" : "opacity-40 pointer-events-none"}`}>
          {SourcesPanel()}
          {LayoutPanel()}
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
          <div className={`sticky top-[68px] z-30 mx-auto w-full max-w-full overflow-hidden rounded-lg bg-zinc-950/95 pb-2 [--preview-max-h:35vh] lg:static lg:z-auto lg:max-w-3xl lg:bg-transparent lg:pb-0 lg:[--preview-max-h:70vh] ${status === "capturing" ? "hidden" : ""}`}>
            <div className="relative bg-zinc-900/40 border border-zinc-800 rounded-lg p-3">
              {/* 3-layer preview stack so live motion composites BEHIND the device,
                  matching export: backdrop (in-flow, defines height) → motion → device. */}
              <div
                className="relative mx-auto"
                style={{
                  width: `min(100%, calc((var(--preview-max-h) - 1.5rem) * ${PLATFORMS[platform].width} / ${PLATFORMS[platform].height}))`,
                }}
              >
                {/* Hidden full composite — the still-PNG / GIF / MP4 export source. */}
                <div className="hidden"><canvas ref={canvasEl} /></div>
                {/* Backdrop layer — in-flow, sets the responsive box every layer tracks.
                    aspect-ratio pins the CSS height so Fabric's large inline px height
                    (set by setCSSDimensions on every render) doesn't overflow the box. */}
                <div
                  className="relative z-0 [&_.canvas-container]:!h-full [&_.canvas-container]:!w-full [&_canvas]:!block [&_canvas]:!h-full [&_canvas]:!w-full"
                  style={{ aspectRatio: `${PLATFORMS[platform].width} / ${PLATFORMS[platform].height}` }}
                >
                  <canvas ref={bgCanvasEl} />
                </div>
                {/* Live motion — animates bgMotion between the backdrop and the device.
                    `inset-0` matches the backdrop box; the loop only syncs its buffer. */}
                <canvas ref={overlayEl} className="pointer-events-none absolute inset-0 z-10 h-full w-full" style={{ borderRadius: 12 }} />
                {/* Device + overlays (transparent bg) — on top, overlaps via CSS. */}
                <div className="pointer-events-none absolute inset-0 z-20 [&_.canvas-container]:!h-full [&_.canvas-container]:!w-full [&_canvas]:!block [&_canvas]:!h-full [&_canvas]:!w-full">
                  <canvas ref={fgCanvasEl} />
                </div>
                {status === "idle" && (
                  <p className="absolute inset-0 z-30 flex items-center justify-center text-zinc-600 text-sm">
                    Paste a public URL to generate a mockup.
                  </p>
                )}
              </div>
            </div>
          </div>

          {isReady && (
            <div className="mx-auto w-full lg:max-w-3xl rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-zinc-300">⚡ Quick Hype</span>
                <button onClick={resetStudio} className="rounded border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-200" title="Reset to the default look">
                  ↺ Reset
                </button>
              </div>
              <LooksCarousel items={featuredLooks} activeName={activeLook} onPick={pickLook} />
            </div>
          )}

          <div className={`lg:hidden rounded-lg border border-zinc-800 bg-zinc-950/80 p-4 space-y-5 ${isReady ? "" : "opacity-40 pointer-events-none"}`}>
            {SourcesPanel()}
            {LayoutPanel()}
            <div className="border-t border-zinc-800 pt-4 space-y-4">{StylePanel()}</div>
          </div>
        </div>

        {/* Right — Style (desktop) */}
        <aside className={`hidden lg:block w-64 shrink-0 space-y-4 overflow-y-auto max-h-[calc(100vh-220px)] ${isReady ? "" : "opacity-40 pointer-events-none"}`}>
          {StylePanel()}
        </aside>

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
        <PanelSection title="Pages" index={0} isActive={activeSectionIndex === 0} onOpen={() => setActiveSectionIndex(0)}>
            <div className="space-y-2">
              {captures.map((c, i) => (
                <div key={i} className={`rounded border p-2 ${activeSlide === i ? "border-zinc-500 bg-zinc-900" : "border-zinc-800 bg-zinc-900/40"}`}>
                  <button onClick={() => setActiveSlide(i)} className="block w-full truncate text-left text-xs text-zinc-200 mb-1.5" title={c.host}>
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
                        className={`text-[10px] rounded px-1 py-1 border capitalize transition ${frames[i] === f ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-600"}`}
                      >
                        {f.slice(0, 4)}
                      </button>
                    ))}
                  </div>
                  {isCombined && (
                    <div className="mt-1.5 space-y-1.5">
                      <div>
                        <label className="text-[10px] text-zinc-500 block mb-0.5">Size · {Math.round((scales[i] ?? 1) * 100)}%</label>
                        <input
                          type="range" min="0.6" max="1.5" step="0.05" value={scales[i] ?? 1}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            setScales((cur) => captures.map((_, idx) => (idx === i ? v : cur[idx] ?? 1)));
                          }}
                          className="w-full"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-zinc-500 block mb-0.5">Rotation · {rotations[i] ?? 0}°</label>
                        <input
                          type="range" min="-30" max="30" step="1" value={rotations[i] ?? 0}
                          onChange={(e) => {
                            const v = parseInt(e.target.value);
                            setRotations((cur) => captures.map((_, idx) => (idx === i ? v : cur[idx] ?? 0)));
                          }}
                          className="w-full"
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {captures.length > 1 && (
                <button
                  onClick={() => gatePro("premiumLayouts", "Combined grid", () => setActiveSlide(captures.length))}
                  className={`w-full text-left text-xs rounded border px-2 py-2 transition ${isCombined ? "border-zinc-500 bg-zinc-900 text-zinc-100 font-semibold" : "border-zinc-800 bg-zinc-900/40 text-zinc-300 hover:border-zinc-600"}`}
                >
                  {isCombined ? "▸ " : ""}Combined grid <span className="text-zinc-600">PRO</span>
                </button>
              )}
            </div>
          </PanelSection>
        )}

        <PanelSection title="Logo" index={1} isActive={activeSectionIndex === 1} onOpen={() => setActiveSectionIndex(1)}>
          <input type="file" accept="image/*" onChange={onLogoFile} className="text-xs w-full file:mr-2 file:py-1 file:px-2 file:rounded file:border file:border-zinc-800 file:text-xs file:bg-zinc-900 file:text-zinc-100 hover:file:border-zinc-600" />
          {siteLogo && (
            <button onClick={restoreSiteLogo} className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-2 text-xs font-semibold text-zinc-100 transition hover:border-zinc-500 hover:bg-zinc-800">
              Restore site logo
            </button>
          )}
          <div className="grid grid-cols-2 gap-1">
            {SOCIAL_LOGOS.map((item) => (
              <button key={item.name} onClick={() => useLogoTemplate(item.dataUrl)} className="flex items-center gap-2 rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-left text-[11px] text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-100" title={`Insert ${item.name} logo`}>
                <img src={item.dataUrl} alt="" className="h-4 w-4 rounded-sm" />
                <span className="truncate">{item.name}</span>
              </button>
            ))}
          </div>

          {logo && (
            <>
              <div>
                <label className="text-xs text-zinc-600 block mb-2">Position</label>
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
                <label className="text-xs text-zinc-600 block mb-1">Scale</label>
                <input type="range" min="0.5" max="2" step="0.1" value={logoPos.scale} onChange={(e) => setLogoPos({ ...logoPos, scale: parseFloat(e.target.value) })} className="w-full" />
                <span className="text-xs text-zinc-600">{(logoPos.scale * 100).toFixed(0)}%</span>
              </div>
              <div>
                <label className="text-xs text-zinc-600 block mb-1">Opacity</label>
                <input type="range" min="0" max="1" step="0.05" value={logoPos.opacity} onChange={(e) => setLogoPos({ ...logoPos, opacity: parseFloat(e.target.value) })} className="w-full" />
                <span className="text-xs text-zinc-600">{(logoPos.opacity * 100).toFixed(0)}%</span>
              </div>
            </>
          )}
        </PanelSection>
      </>
    );
  }

  function HypeLayersPanel() {
    const selected = hypeLayers.find((layer) => layer.id === selectedLayerId) ?? hypeLayers[0] ?? null;
    const swatches = ["#ffffff", "#09090b", layerColors().accent, ...(primary?.brand.dominantColors ?? [])].slice(0, 7);

    return (
      <PanelSection title="Hype Layers ✦" index={2} isActive={activeSectionIndex === 2} onOpen={() => setActiveSectionIndex(2)}>
        <div>
          <label className="mb-2 block text-xs text-zinc-600">Layout templates</label>
          <div className="grid grid-cols-2 gap-1">
            <button onClick={() => applyLayerTemplate("launch", HYPE_PALETTES[0])} className="rounded-lg border border-zinc-700 bg-zinc-100 px-2 py-2 text-left text-xs font-bold text-zinc-950 hover:bg-white">Launch Stack</button>
            <button onClick={() => applyLayerTemplate("sale", HYPE_PALETTES[1])} className="rounded-lg border border-rose-500/60 bg-rose-500/15 px-2 py-2 text-left text-xs font-bold text-rose-100 hover:bg-rose-500/25">Sale Drop</button>
            <button onClick={() => applyLayerTemplate("feature", HYPE_PALETTES[2])} className="rounded-lg border border-emerald-400/50 bg-emerald-400/15 px-2 py-2 text-left text-xs font-bold text-emerald-100 hover:bg-emerald-400/25">Feature Callout</button>
            <button onClick={() => applyLayerTemplate("social", HYPE_PALETTES[3])} className="rounded-lg border border-sky-400/50 bg-sky-400/15 px-2 py-2 text-left text-xs font-bold text-sky-100 hover:bg-sky-400/25">Social Blast</button>
            <button onClick={() => applyLayerTemplate("premium", HYPE_PALETTES[4])} className="rounded-lg border border-fuchsia-400/50 bg-fuchsia-400/15 px-2 py-2 text-left text-xs font-bold text-fuchsia-100 hover:bg-fuchsia-400/25">Premium</button>
            <button onClick={() => setHypeLayers([])} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-2 text-left text-xs text-zinc-500 hover:border-zinc-600 hover:text-zinc-200">Clear</button>
          </div>
        </div>

        <div>
          <label className="mb-2 block text-xs text-zinc-600">Palette templates</label>
          <div className="grid grid-cols-5 gap-1">
            {HYPE_PALETTES.map((palette) => (
              <button key={palette.name} onClick={() => {
                if (hypeLayers.length === 0) applyLayerTemplate("launch", palette);
                else setHypeLayers((cur) => cur.map((layer) => ({ ...layer, bgColor: ["cta", "badge", "price"].includes(layer.kind) ? palette.accent : layer.bgColor, color: layer.kind === "headline" ? palette.soft : ["cta", "badge", "price"].includes(layer.kind) ? palette.ink : palette.accent })));
              }} className="rounded border border-zinc-800 bg-zinc-950 p-1 hover:border-zinc-500" title={palette.name}>
                <span className="block h-5 rounded" style={{ background: palette.accent }} />
              </button>
            ))}
          </div>
        </div>

        <details className="group rounded-lg border border-zinc-900 bg-zinc-950/50">
          <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-xs font-semibold text-zinc-500 hover:text-zinc-200 [&::-webkit-details-marker]:hidden">
            <span>Fine tune layers</span>
            <span className="transition group-open:rotate-90">›</span>
          </summary>
          <div className="space-y-3 border-t border-zinc-900 p-3">
            <div>
              <label className="mb-1 block text-xs text-zinc-600">Add one layer</label>
              <div className="grid grid-cols-3 gap-1">
                {(["headline", "cta", "emoji", "arrow", "badge", "price"] as HypeLayerKind[]).map((kind) => (
                  <button key={kind} onClick={() => addHypeLayer(kind)} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-[10px] capitalize text-zinc-400 hover:border-zinc-600 hover:text-zinc-100">
                    {kind}
                  </button>
                ))}
              </div>
            </div>

            {hypeLayers.length > 0 && (
              <div className="space-y-1">
                <label className="block text-xs text-zinc-600">Layers</label>
                {hypeLayers.map((layer) => (
                  <div key={layer.id} className={`flex items-center gap-1 rounded border px-1 py-1 ${selected?.id === layer.id ? "border-zinc-100 bg-zinc-100 text-zinc-950" : "border-zinc-800 bg-zinc-900 text-zinc-400"}`}>
                    <button onClick={() => updateHypeLayer(layer.id, { visible: layer.visible === false })} className="w-7 rounded px-1 py-1 text-xs hover:bg-black/10" title={layer.visible === false ? "Show layer" : "Hide layer"}>
                      {layer.visible === false ? "◌" : "●"}
                    </button>
                    <button onClick={() => setSelectedLayerId(layer.id)} className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left text-[11px]">
                      <span className="truncate">{layer.kind}: {layer.text}</span>
                      <span>{Math.round(layer.opacity * 100)}%</span>
                    </button>
                  </div>
                ))}
              </div>
            )}

            {selected && (
              <div className="space-y-3 rounded border border-zinc-900 bg-zinc-950/60 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-300 capitalize">{selected.kind}</span>
                  <button onClick={() => deleteHypeLayer(selected.id)} className="text-xs text-zinc-500 hover:text-red-300">Delete</button>
                </div>
                <input value={selected.text} onChange={(e) => updateHypeLayer(selected.id, { text: e.target.value })} className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 focus:outline-none focus:border-zinc-600" />
                {(selected.kind === "arrow" || selected.kind === "emoji") && (
                  <div className="flex flex-wrap gap-1">
                    {(selected.kind === "arrow" ? ARROW_GLYPHS : EMOJI_GLYPHS).map((g) => (
                      <button key={g} onClick={() => updateHypeLayer(selected.id, { text: g })} className="h-7 w-7 rounded border border-zinc-800 bg-zinc-950 text-sm hover:border-zinc-500">
                        {g}
                      </button>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-600">X</label>
                    <input type="range" min="0.05" max="0.95" step="0.01" value={selected.x} onChange={(e) => updateHypeLayer(selected.id, { x: parseFloat(e.target.value) })} className="w-full" />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-600">Y</label>
                    <input type="range" min="0.05" max="0.95" step="0.01" value={selected.y} onChange={(e) => updateHypeLayer(selected.id, { y: parseFloat(e.target.value) })} className="w-full" />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-600">Size</label>
                    <input type="range" min="0.55" max="1.8" step="0.05" value={selected.size} onChange={(e) => updateHypeLayer(selected.id, { size: parseFloat(e.target.value) })} className="w-full" />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-600">Opacity</label>
                    <input type="range" min="0" max="1" step="0.05" value={selected.opacity} onChange={(e) => updateHypeLayer(selected.id, { opacity: parseFloat(e.target.value) })} className="w-full" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-zinc-600">Text<input type="color" value={toHex(selected.color)} onChange={(e) => updateHypeLayer(selected.id, { color: e.target.value })} className="mt-1 h-8 w-full rounded border border-zinc-800 bg-transparent" /></label>
                  <label className="text-xs text-zinc-600">Fill<input type="color" value={toHex(selected.bgColor)} onChange={(e) => updateHypeLayer(selected.id, { bgColor: e.target.value })} className="mt-1 h-8 w-full rounded border border-zinc-800 bg-transparent" /></label>
                </div>
                <div className="flex flex-wrap gap-1">
                  {swatches.map((c, i) => (
                    <button key={`${c}-${i}`} onClick={() => updateHypeLayer(selected.id, { bgColor: c })} className="h-6 w-6 rounded border border-zinc-700 hover:border-zinc-400" style={{ background: c }} title={c} />
                  ))}
                </div>
              </div>
            )}
          </div>
        </details>
      </PanelSection>
    );
  }

  // ---- Right panel: global styling + share ----
  // Layout & Effects lives in the LEFT column alongside pages/logo (size, tilt,
  // shadows, credit) — separate from the right-column style panels.
  function LayoutPanel() {
    return (
      <PanelSection title="Layout & Effects" index={10} isActive={activeSectionIndex === 10} onOpen={() => setActiveSectionIndex(10)}>
        <label className="block text-xs text-zinc-600">Title Position</label>
        <div className="grid grid-cols-2 gap-1">
          {(["top", "bottom"] as const).map((p) => (
            <button key={p} onClick={() => setTitlePos(p)} className={`text-xs rounded px-2 py-1.5 border capitalize transition ${titlePos === p ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
              {p}
            </button>
          ))}
        </div>
        <div>
          <label className="text-xs text-zinc-600 block mb-1">Device size</label>
          <input type="range" min="0.5" max="2" step="0.05" value={zoom} onChange={(e) => setZoom(parseFloat(e.target.value))} className="w-full" />
          <span className="text-xs text-zinc-600">{(zoom * 100).toFixed(0)}%</span>
        </div>
        <div>
          <label className="text-xs text-zinc-600 block mb-1">Rotation</label>
          <input type="range" min="-30" max="30" step="1" value={rotation} onChange={(e) => setRotation(parseInt(e.target.value))} className="w-full" />
          <span className="text-xs text-zinc-600">{rotation}°</span>
        </div>
        <div className="flex items-center justify-between">
          <label className="text-xs text-zinc-600">3D tilt</label>
          <button onClick={() => setTilt3d((v) => !v)} className={`text-xs rounded px-2 py-1 border transition ${tilt3d ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
            {tilt3d ? "On" : "Off"}
          </button>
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
        <div className="flex items-center justify-between border-t border-zinc-900 pt-2">
          <span className="text-xs text-zinc-400">"made with HypeIt" tag <span className="rounded bg-amber-400/90 px-1 text-[8px] font-bold text-amber-950">PRO</span></span>
          <button
            onClick={() => credit ? gatePro("removeCredit", "Hiding the tag", () => setCredit(false)) : setCredit(true)}
            className={`text-xs rounded px-2 py-1 border transition ${credit ? "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600" : "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold"}`}
          >
            {credit ? "Shown" : "Hidden"}
          </button>
        </div>
      </PanelSection>
    );
  }

  function StylePanel() {
    return (
      <>
        <PanelSection title="Platform" index={3} isActive={activeSectionIndex === 3} onOpen={() => setActiveSectionIndex(3)}>
          <p className="mb-1.5 text-[10px] text-zinc-600">Output size — matches where you'll post.</p>
          <div className="grid grid-cols-3 gap-1.5">
            {(Object.keys(PLATFORMS) as PlatformKey[]).map((k) => {
              const p = PLATFORMS[k];
              const on = platform === k;
              const short = k === "producthunt" ? "Product Hunt" : k === "twitter" ? "X" : "Instagram";
              const ratio = p.label.split("·")[1]?.trim() ?? "";
              return (
                <button key={k} onClick={() => setPlatform(k)} title={`${short} · ${p.width}×${p.height}`}
                  className={`flex flex-col items-center gap-1.5 rounded-lg border px-1 py-2 transition ${on ? "bg-zinc-100 border-zinc-100" : "bg-zinc-900 border-zinc-800 hover:border-zinc-600"}`}>
                  <span className="flex h-7 w-full items-center justify-center">
                    <span style={{ aspectRatio: `${p.width}/${p.height}` }} className={`block h-7 max-w-full rounded-[3px] border ${on ? "border-zinc-400 bg-zinc-400/70" : "border-zinc-600 bg-zinc-700"}`} />
                  </span>
                  <span className={`text-[10px] font-semibold leading-none ${on ? "text-zinc-950" : "text-zinc-200"}`}>{short === "Product Hunt" ? "PH" : short === "Instagram" ? "IG" : "X"}</span>
                  <span className={`text-[8px] leading-none ${on ? "text-zinc-600" : "text-zinc-500"}`}>{ratio}</span>
                </button>
              );
            })}
          </div>
        </PanelSection>

        {!isCombined && (
          <PanelSection title="Social Card" index={4} isActive={activeSectionIndex === 4} onOpen={() => setActiveSectionIndex(4)}>
            <div className="flex items-center justify-between">
              <span className="text-xs text-zinc-400">Render as an X launch-card <span className="text-[9px] uppercase tracking-wide text-emerald-500">Free</span></span>
              <button onClick={() => setSocialMode((v) => !v)} className={`text-xs rounded px-3 py-1 border transition ${socialMode ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
                {socialMode ? "On" : "Off"}
              </button>
            </div>
            {socialMode && (
              <div className="space-y-2 pt-1">
                <div className="grid grid-cols-2 gap-1">
                  {(["dark", "light"] as const).map((t) => (
                    <button key={t} onClick={() => setCardTheme(t)} className={`text-xs rounded px-2 py-1.5 border capitalize transition ${cardTheme === t ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
                      {t}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input value={cardName} onChange={(e) => setCardName(e.target.value)} placeholder="Name" className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600" />
                  <input value={cardHandle} onChange={(e) => setCardHandle(e.target.value)} placeholder="handle" className="bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600" />
                </div>
                <textarea value={cardBody} onChange={(e) => setCardBody(e.target.value)} placeholder="Post text" rows={2} className="w-full resize-none bg-zinc-900 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600" />
                <div className="grid grid-cols-2 gap-1">
                  <button onClick={() => setCardVerified((v) => !v)} className={`text-xs rounded px-2 py-1.5 border transition ${cardVerified ? "bg-sky-500/15 text-sky-300 border-sky-700" : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-600"}`}>
                    {cardVerified ? "✓ Verified" : "Verified off"}
                  </button>
                  <button onClick={() => setCardEmbed((v) => !v)} className={`text-xs rounded px-2 py-1.5 border transition ${cardEmbed ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
                    {cardEmbed ? "Embed shot" : "No media"}
                  </button>
                </div>
                <p className="text-[10px] leading-relaxed text-zinc-600">Clean export + animated card are <span className="text-amber-400">Pro</span>. Free cards carry the HypeIt mark.</p>
              </div>
            )}
          </PanelSection>
        )}

        {HypeLayersPanel()}

        {!isCombined && (
          <PanelSection title="Frame" index={5} isActive={activeSectionIndex === 5} onOpen={() => setActiveSectionIndex(5)}>
            <div className={`grid grid-cols-2 gap-1 ${socialMode ? "opacity-40 pointer-events-none" : ""}`}>
              {(["phone", "tablet", "browser", "isolate"] as FrameKind[]).map((f) => (
                <button key={f} onClick={() => setActiveFrame(f)} className={`text-xs rounded px-2 py-1.5 border capitalize transition ${activeFrame === f ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
                  {f}
                </button>
              ))}
            </div>
          </PanelSection>
        )}

        {isCombined && (
          <PanelSection title="Combined Frames" index={6} isActive={activeSectionIndex === 6} onOpen={() => setActiveSectionIndex(6)}>
            <div className="grid grid-cols-2 gap-1">
              <button onClick={() => applyFrameMix(["phone", "browser", "tablet", "browser"])} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600">Mixed</button>
              <button onClick={() => applyFrameMix(["browser"])} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600">Browsers</button>
              <button onClick={() => applyFrameMix(["phone"])} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600">Phones</button>
              <button onClick={() => applyFrameMix(["tablet", "phone"])} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600">Mobile</button>
            </div>
            <div className="space-y-2">
              {captures.map((c, i) => (
                <div key={`${c.host}-${i}`} className="rounded border border-zinc-900 bg-zinc-950/60 p-2">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] text-zinc-400" title={c.host}>{i + 1}. {c.host}</span>
                    <span className="text-[10px] uppercase tracking-wide text-zinc-600">{frames[i] ?? "browser"}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {COMBINED_FRAME_OPTIONS.map((f) => (
                    <button key={f} onClick={() => setFrameAt(i, f)} className={`rounded border px-1 py-1.5 text-[10px] capitalize ${frames[i] === f ? "border-zinc-100 bg-zinc-100 text-zinc-950" : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-600 hover:text-zinc-100"}`} title={`${c.host}: ${f}`}>
                      {f}
                    </button>
                  ))}
                  </div>
                </div>
              ))}
            </div>
          </PanelSection>
        )}

        <PanelSection title="Text" index={7} isActive={activeSectionIndex === 7} onOpen={() => setActiveSectionIndex(7)}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Enter mockup title" className="w-full bg-zinc-900 border border-zinc-800 rounded px-2 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-zinc-600" />
          <div className="grid grid-cols-2 gap-3">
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

          <div className="mt-1 rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5">
            <div className="mb-1.5 flex items-center gap-1.5">
              <span className="text-xs font-semibold text-zinc-200">Brand kit</span>
              <span className="rounded bg-amber-400/90 px-1 text-[8px] font-bold text-amber-950">PRO</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button onClick={() => gatePro("brandKit", "Brand kit", saveCurrentBrandKit)} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 transition hover:border-zinc-600">Save current</button>
              <button onClick={() => gatePro("brandKit", "Brand kit", applyBrandKit)} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-300 transition hover:border-zinc-600">Apply kit</button>
            </div>
            <p className="mt-1 text-[10px] text-zinc-600">Saves your colors, logo, font &amp; title color — reuse on any capture.</p>
          </div>
        </PanelSection>

        <PanelSection title="Typography" index={8} isActive={activeSectionIndex === 8} onOpen={() => setActiveSectionIndex(8)}>
          <div className="grid grid-cols-2 gap-1">
            {(Object.keys(TITLE_FONTS) as TitleFont[]).map((f) => (
              <button key={f} onClick={() => setTitleFont(f)} style={{ fontFamily: TITLE_FONTS[f] }} className={`text-xs rounded px-2 py-1.5 border capitalize transition ${titleFont === f ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
                {f}
              </button>
            ))}
          </div>
        </PanelSection>

        <PanelSection title="Color & Backdrop" index={9} isActive={activeSectionIndex === 9} onOpen={() => setActiveSectionIndex(9)}>
          <label className="block text-xs text-zinc-600">Font Color</label>
          <div className="flex flex-wrap items-center gap-1">
            {["#fafafa", "#000000", ...(primary?.brand.dominantColors ?? [])].slice(0, 7).map((c, i) => (
              <button key={`${c}-${i}`} title={c} onClick={() => setTitleColor(c)} className={`h-7 w-7 rounded border transition ${titleColor === c ? "border-zinc-100 ring-1 ring-zinc-100" : "border-zinc-700 hover:border-zinc-500"}`} style={{ background: c }} />
            ))}
            <input type="color" value={toHex(titleColor)} onChange={(e) => setTitleColor(e.target.value)} className="h-7 w-7 bg-transparent cursor-pointer rounded border border-zinc-700" title="Custom color" />
          </div>
          <label className="block text-xs text-zinc-600">Gradient Colors</label>
          <div className="flex gap-2">
            {[0, 1].map((i) => (
              <input key={i} type="color" value={toHex(colors[i])} onChange={(e) => {
                const next = [...colors] as [string, string];
                next[i] = e.target.value;
                setColors(next);
              }} className="h-10 flex-1 bg-transparent cursor-pointer rounded border border-zinc-800" title={i === 0 ? "Top color" : "Bottom color"} />
            ))}
          </div>
          {primary && primary.brand.dominantColors.length > 0 && (
            <div className="flex gap-1 flex-wrap">
              {primary.brand.dominantColors.map((c, i) => (
                <button key={i} title={c} onClick={() => setColors([c, colors[1]])} className="h-6 w-6 rounded border border-zinc-700 hover:border-zinc-500 transition" style={{ background: c }} />
              ))}
            </div>
          )}
          <label className="block text-xs text-zinc-600">Backdrop</label>
          <div className="grid grid-cols-3 gap-1">
            {(["gradient", "solid", "radial", "grid", "burst", "glass", "dots", "vignette", "neon", "mesh"] as BgStyle[]).map((b) => (
              <button key={b} onClick={() => setBackground(b)} className={`text-xs rounded px-2 py-1.5 border capitalize transition ${!bgImage && background === b ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
                {b}
              </button>
            ))}
          </div>

          <input ref={bgFileRef} type="file" accept="image/*" className="hidden" onChange={onBgImagePick} />
          <div className="mt-2 flex items-center gap-1.5">
            <button onClick={() => gatePro("customBg", "Custom background", () => bgFileRef.current?.click())} className={`flex-1 text-xs rounded px-2 py-1.5 border transition ${bgImage ? "bg-amber-500/15 text-amber-300 border-amber-700" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
              {bgImage ? "Custom image ✓" : "Upload image"}
            </button>
            <span className="rounded bg-amber-400/90 px-1 text-[8px] font-bold text-amber-950">PRO</span>
            {bgImage && <button onClick={() => setBgImage(null)} className="text-xs rounded px-2 py-1.5 border bg-zinc-900 border-zinc-800 text-zinc-400 transition hover:border-zinc-600">Clear</button>}
          </div>
        </PanelSection>

        <PanelSection title="GIF Animation" index={11} isActive={activeSectionIndex === 11} onOpen={() => setActiveSectionIndex(11)}>
          <div className="grid grid-cols-3 gap-1">
            {(["float", "pop", "spotlight", "drift", "pulse", "slide", "zoom", "swing", "bounce", "fade", "glide"] as AnimationEffect[]).map((effect) => (
              <button key={effect} onClick={() => setAnimationEffect(effect)} className={`text-xs rounded px-2 py-1.5 border capitalize transition ${animationEffect === effect ? "bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold" : "bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-600"}`}>
                {effect}
              </button>
            ))}
          </div>
          <div>
            <label className="mb-1 block text-xs text-zinc-600">Moving background</label>
            <div className="grid grid-cols-3 gap-1">
              {(["none", "aurora", "sparkle", "lightning", "sweep", "grain", "starfield", "confetti", "colorcycle", "neonwave", "colorrays", "dotdrift", "dotwave", "dotscan", "fireworks", "ripple"] as BgMotion[]).map((motion) => (
                <button key={motion} onClick={() => setBgMotion(motion)} className={`rounded border px-2 py-1.5 text-xs capitalize transition ${bgMotion === motion ? "border-zinc-100 bg-zinc-100 text-zinc-950 font-semibold" : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600"}`}>
                  {motion}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-xs text-zinc-600 block mb-1">Motion intensity</label>
            <input type="range" min="0" max="1" step="0.05" value={bgMotionIntensity} onChange={(e) => setBgMotionIntensity(parseFloat(e.target.value))} className="w-full" />
            <span className="text-xs text-zinc-600">{(bgMotionIntensity * 100).toFixed(0)}%</span>
          </div>
          <button onClick={onExportGif} disabled={!isReady || exportingGif} className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 transition hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50">
            {exportingGif ? "Rendering GIF…" : isPro() ? "Export GIF" : "Export GIF — Pro"}
          </button>
          <button onClick={onExportMp4} disabled={!isReady || exportingMp4 || bgMotion === "none"} title={bgMotion === "none" ? "Pick a moving background first" : "Smooth MP4 of the moving background"} className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-100 transition hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50">
            {exportingMp4 ? "Rendering MP4…" : isPro() ? "Export MP4" : "Export MP4 — Pro"}
          </button>
        </PanelSection>

        <div className="border-t border-zinc-800 pt-4">
          <ShareBar canvas={studio.current} title={title} host={shareHost} />
        </div>
      </>
    );
  }
}
