// Fabric.js mockup compositor. Renders a phone device frame holding the captured
// screenshot on a gradient background, sized to a target platform aspect. All
// compositing is client-side; export is a local canvas->PNG download.

import { Canvas, Group, Rect, FabricImage, Gradient, Textbox, Shadow, Circle, Pattern, filters } from "fabric";
import { GIFEncoder, quantize, applyPalette } from "gifenc";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";

// Target platforms. Beyond dimensions, each carries layout tuning so the output
// is composed for that platform's conventions — not one layout naively scaled.
//   deviceH    fraction of canvas height the device occupies (breathing room)
//   titleSize  title font size
//   titleAlign "left" (landscape, title in a corner) | "center" (square)
export const PLATFORMS = {
  twitter: { width: 1600, height: 900, label: "X · 16:9", deviceH: 0.82, titleSize: 36, titleAlign: "left" },
  producthunt: { width: 1600, height: 800, label: "Product Hunt · 2:1", deviceH: 0.78, titleSize: 40, titleAlign: "left" },
  instagram: { width: 1200, height: 1200, label: "Instagram · 1:1", deviceH: 0.66, titleSize: 46, titleAlign: "center" },
} as const;

export type PlatformKey = keyof typeof PLATFORMS;

export type FrameKind = "phone" | "tablet" | "browser" | "isolate";

// Curated, render-safe font stacks. Canvas export only renders fonts the system
// already has, so these are all web-safe families (no async font loading needed).
export const TITLE_FONTS = {
  mono: "ui-monospace, 'SF Mono', Menlo, monospace",
  sans: "system-ui, -apple-system, 'Segoe UI', sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  rounded: "'Trebuchet MS', 'Segoe UI', system-ui, sans-serif",
  condensed: "'Arial Narrow', 'Helvetica Neue', sans-serif",
} as const;
export type TitleFont = keyof typeof TITLE_FONTS;

// Normalized (0..1) crop region for the isolator.
export interface Crop { x: number; y: number; w: number; h: number; }

export type BgStyle = "gradient" | "solid" | "radial" | "grid" | "burst" | "glass" | "dots" | "vignette" | "neon" | "mesh";
export type AnimationEffect = "float" | "pop" | "spotlight" | "drift" | "pulse" | "slide" | "zoom" | "swing" | "bounce" | "fade" | "glide";
export type BgMotion = "none" | "aurora" | "sparkle" | "lightning" | "sweep" | "grain" | "starfield" | "confetti" | "colorcycle" | "dotdrift" | "fireworks" | "ripple" | "neonwave" | "colorrays" | "dotwave" | "dotscan";
export type HypeLayerKind = "headline" | "cta" | "emoji" | "arrow" | "badge" | "price";

export interface HypeLayer {
  id: string;
  kind: HypeLayerKind;
  text: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  size: number; // multiplier
  color: string;
  bgColor: string;
  opacity: number;
  visible?: boolean;
}

export interface MockupOptions {
  screenshot: string; // data URL: mobile for phone, desktop for browser/isolate
  colors: [string, string]; // gradient stops
  platform: PlatformKey;
  frame: FrameKind;
  crop?: Crop; // required when frame === "isolate"
  title?: string;
  logo?: string | null; // data URL
  logoPos?: { x: number; y: number; scale: number; opacity: number };
  titleOffset?: { x: number; y: number };
  titleShadow?: number; // 0-1 intensity multiplier
  background?: BgStyle; // backdrop style (default "gradient")
  bgImage?: string | null; // Pro: data URL used as the backdrop instead of a style
  deviceShadow?: number; // 0-1 device drop-shadow intensity (default 1)
  zoom?: number; // 0.5-2.0 device size multiplier (default 1; >1.15 = oversized/cropped)
  rotation?: number; // device tilt in degrees (default 0; clamped -30..30)
  tilt3d?: boolean; // Pro: left-facing 3D perspective skew on the device
  titlePos?: "top" | "bottom"; // title vertical placement (default "top")
  titleFont?: TitleFont; // title font family (default "mono")
  titleColor?: string; // title fill color (default "#fafafa")
  screenshots?: string[]; // 2-4 shots → grid layout (overrides single `screenshot`)
  gridItems?: { screenshot: string; frame: FrameKind; scale?: number; rotation?: number }[]; // 2-4 framed shots for combined layouts (per-item scale + rotation)
  hypeLayers?: HypeLayer[];
  watermark?: boolean; // free/signed-out: tile a diagonal "HypeIt" mark over the output
  credit?: boolean; // small "made with HypeIt" pill, bottom-right (default true; Pro can hide)
  proPreview?: boolean; // free user previewing a Pro look — stamp a PRO badge
  layer?: "all" | "bg" | "fg"; // "bg"=backdrop only, "fg"=device+overlays on transparent (default "all")
  socialCard?: SocialCard; // when set, render a social-post card INSTEAD of a device
}

// Social-post card (launch-tweet style). The differentiator: auto-built from the
// captured URL — favicon→avatar, brand headline→body, captured screenshot embedded
// as the post media. Renders instead of the device frame when present.
export interface SocialCard {
  network: "x"; // room to grow: linkedin | instagram | producthunt
  theme: "light" | "dark";
  name: string; // display name (brand / site name)
  handle: string; // @handle
  body: string; // post text (brand headline)
  avatar?: string | null; // data URL (favicon)
  verified?: boolean;
  likes?: number;
  reposts?: number;
  replies?: number;
  embedScreenshot?: boolean; // embed the captured screenshot as post media
}

const BEZEL = "#0a0a0a";
const FALLBACK: [string, string] = ["#27272a", "#09090b"];

// Device drop-shadow intensity, set per-render so the draw helpers stay
// signature-stable. 1 = full strength, 0 = none.
let SHADOW_SCALE = 1;

// Device transform (rotation + 3D tilt), set per-render. The single-device draw
// helpers wrap their bezel+screenshot in a Group and apply this — kept module-
// level so helper signatures don't churn. Grids ignore it (composed layouts).
let DEVICE_ROTATION = 0; // degrees
let DEVICE_TILT3D = false;

// Wrap a freshly-built device (bezel + clipped screenshot, already positioned in
// canvas coords) in a Group and apply the per-render rotation/tilt. Returns the
// group so the caller adds it instead of the individual objects.
// NOTE: the screenshot's clipPath MUST be absolutePositioned:false so the clip
// rotates with the group — an absolute clip stays in canvas space and would
// leave the screenshot unclipped once tilted.
function deviceGroup(objs: object[]): Group {
  const g = new Group(objs as never[], { selectable: false, evented: false });
  if (DEVICE_TILT3D) g.set({ skewY: -10, skewX: 3, scaleX: g.scaleX * 0.9 });
  if (DEVICE_ROTATION) g.rotate(DEVICE_ROTATION);
  return g;
}

export function createStudio(el: HTMLCanvasElement): Canvas {
  return new Canvas(el, {
    width: PLATFORMS.twitter.width,
    height: PLATFORMS.twitter.height,
    selection: false,
    enableRetinaScaling: false, // export multiplier handles DPR explicitly
  });
}

const _imgCache = new Map<string, HTMLImageElement>();

async function loadImage(dataUrl: string): Promise<FabricImage> {
  let el = _imgCache.get(dataUrl);
  if (!el) {
    el = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = dataUrl;
    });
    _imgCache.set(dataUrl, el);
  }
  return new FabricImage(el);
}

export async function renderMockup(canvas: Canvas, opts: MockupOptions): Promise<void> {
  canvas.clear();
  const plat = PLATFORMS[opts.platform];
  const { width: W, height: H } = plat;
  canvas.setDimensions({ width: W, height: H }); // resize per platform

  SHADOW_SCALE = opts.deviceShadow ?? 1;
  DEVICE_ROTATION = Math.max(-30, Math.min(30, opts.rotation ?? 0));
  DEVICE_TILT3D = opts.tilt3d ?? false;
  const zoom = Math.max(0.5, Math.min(2.0, opts.zoom ?? 1));
  const layer = opts.layer ?? "all";

  // Background layer: a custom uploaded image (cover-fit) takes precedence;
  // otherwise gradient (default), flat solid, or radial depth + style effects.
  // Skipped for the "fg" layer so motion can composite behind a transparent device.
  const [c0, c1] = opts.colors[0] && opts.colors[1] ? opts.colors : FALLBACK;
  if (layer !== "fg") {
    if (opts.bgImage) {
      await drawBgImage(canvas, opts.bgImage, W, H);
    } else {
      const bg = new Rect({ left: 0, top: 0, width: W, height: H, selectable: false, evented: false });
      bg.set("fill", makeBackground(opts.background ?? "gradient", c0, c1, W, H));
      canvas.add(bg);
      drawBackgroundEffect(canvas, opts.background ?? "gradient", c0, W, H);
    }
  }
  // Backdrop-only render: stop here (motion + foreground composite on top later).
  if (layer === "bg") { canvas.renderAll(); return; }

  // Social-post card replaces the device entirely when present.
  if (opts.socialCard) {
    await drawSocialCard(canvas, opts.socialCard, opts.screenshot, W, H, zoom);
    if (opts.watermark) {
      const wm = new Rect({ left: 0, top: 0, width: W, height: H, selectable: false, evented: false });
      wm.set("fill", new Pattern({ source: makeWatermarkTile(), repeat: "repeat" }));
      canvas.add(wm);
    }
    if (opts.credit !== false) drawCredit(canvas, W, H);
    if (opts.proPreview) drawProBadge(canvas, W);
    canvas.renderAll();
    return;
  }

  // Multi-source grid (2-4 shots) takes precedence over the single device frame.
  const gridItems = opts.gridItems?.filter((item) => item.screenshot) ?? [];
  const multi = opts.screenshots?.filter(Boolean) ?? [];
  if (gridItems.length > 1) {
    await drawFramedGrid(canvas, gridItems.slice(0, 4), W, H, zoom, opts.titlePos === "bottom");
  } else if (multi.length > 1) {
    await drawGrid(canvas, multi.slice(0, 4), W, H, zoom, opts.titlePos === "bottom");
  } else {
    // Device frame: derive size from the screenshot aspect so it never stretches.
    // `zoom` scales the height fraction the device occupies.
    const dh = plat.deviceH * zoom;
    const single = multi[0] ?? opts.screenshot;
    const img = await loadImage(single);
    const imgW = img.width ?? 780;
    const imgH = img.height ?? 1688;
    if (opts.frame === "isolate" && opts.crop)
      await drawIsolate(canvas, single, img, imgW, imgH, W, H, opts.crop, dh);
    else if (opts.frame === "browser") drawBrowser(canvas, img, imgW, imgH, W, H, dh);
    else if (opts.frame === "tablet") drawTablet(canvas, img, imgW / imgH, imgW, W, H, dh);
    else drawPhone(canvas, img, imgW / imgH, imgW, W, H, dh);
  }

  // Title — width-capped Textbox so long titles wrap. Horizontal align follows
  // the platform; vertical placement follows opts.titlePos (top default).
  if (opts.title) {
    const centered = plat.titleAlign === "center";
    const shadowIntensity = opts.titleShadow ?? 1;
    const top = (opts.titlePos === "bottom" ? H - plat.titleSize - 56 : 48) + (opts.titleOffset?.y ?? 0);
    const left = (centered ? W / 2 : 56) + (opts.titleOffset?.x ?? 0);
    canvas.add(
      new Textbox(opts.title.slice(0, 90), {
        left,
        top,
        originX: centered ? "center" : "left",
        textAlign: centered ? "center" : "left",
        width: Math.round(W * (centered ? 0.86 : 0.6)),
        fontSize: plat.titleSize,
        lineHeight: 1.1,
        fontFamily: TITLE_FONTS[opts.titleFont ?? "mono"],
        fontWeight: "600",
        fill: opts.titleColor ?? "#fafafa",
        selectable: false,
        evented: false,
        shadow: new Shadow({ color: `rgba(0,0,0,${0.4 * shadowIntensity})`, blur: Math.round(8 * shadowIntensity), offsetX: 0, offsetY: Math.round(2 * shadowIntensity) }),
      })
    );
  }

  // Logo, positioned and scaled per opts.logoPos (default: top-right).
  if (opts.logo) {
    const logo = await loadImage(opts.logo);
    const baseSize = 96;
    const s = (baseSize / Math.max(logo.width ?? baseSize, logo.height ?? baseSize)) * (opts.logoPos?.scale ?? 1);
    const baseX = W - baseSize - 48;
    const baseY = 40;
    const x = baseX + (opts.logoPos?.x ?? 0);
    const y = baseY + (opts.logoPos?.y ?? 0);
    logo.set({
      left: x, top: y, scaleX: s, scaleY: s, opacity: opts.logoPos?.opacity ?? 1,
      selectable: false, evented: false,
    });
    canvas.add(logo);
  }

  drawHypeLayers(canvas, opts.hypeLayers ?? [], W, H);

  // Free/signed-out: tile a diagonal "HypeIt" mark over everything (top layer)
  // so the preview — and any screenshot of it — is watermarked. Pro is clean.
  if (opts.watermark) {
    const wm = new Rect({ left: 0, top: 0, width: W, height: H, selectable: false, evented: false });
    wm.set("fill", new Pattern({ source: makeWatermarkTile(), repeat: "repeat" }));
    canvas.add(wm);
  }

  if (opts.credit !== false) drawCredit(canvas, W, H);
  if (opts.proPreview) drawProBadge(canvas, W);

  canvas.renderAll();
}

// Small "made with HypeIt" credit pill, bottom-right. Branding on every render
// (default on; Pro can hide). Subtle so it never fights the content.
function drawCredit(canvas: Canvas, W: number, H: number) {
  const fs = Math.max(16, Math.round(W * 0.014));
  const padX = Math.round(fs * 0.7);
  const padY = Math.round(fs * 0.45);
  const text = "⚡ made with HypeIt";
  const tw = measureTextWidth(text, fs, TITLE_FONTS.sans, "700");
  const w = tw + padX * 2;
  const h = fs + padY * 2;
  const margin = Math.round(W * 0.02);
  const left = W - w - margin;
  const top = H - h - margin;
  canvas.add(new Rect({
    left, top, width: w, height: h, rx: h / 2, ry: h / 2,
    fill: "rgba(0,0,0,0.42)", selectable: false, evented: false,
  }));
  canvas.add(new Textbox(text, {
    left: left + padX, top: top + padY, width: tw + 4, fontSize: fs,
    fontFamily: TITLE_FONTS.sans, fontWeight: "700", fill: "rgba(255,255,255,0.92)",
    selectable: false, evented: false,
  }));
}

// "PRO" badge stamped when a free user previews a Pro look (top-right).
function drawProBadge(canvas: Canvas, W: number) {
  const fs = Math.max(20, Math.round(W * 0.02));
  const padX = Math.round(fs * 0.6);
  const padY = Math.round(fs * 0.35);
  const text = "PRO PREVIEW";
  const tw = measureTextWidth(text, fs, TITLE_FONTS.sans, "800");
  const w = tw + padX * 2;
  const h = fs + padY * 2;
  const margin = Math.round(W * 0.02);
  const left = W - w - margin;
  const top = margin;
  canvas.add(new Rect({
    left, top, width: w, height: h, rx: Math.round(h * 0.28), ry: Math.round(h * 0.28),
    fill: "#f59e0b", selectable: false, evented: false,
    shadow: new Shadow({ color: "rgba(0,0,0,0.4)", blur: 16, offsetX: 0, offsetY: 4 }),
  }));
  canvas.add(new Textbox(text, {
    left: left + padX, top: top + padY, width: tw + 4, fontSize: fs,
    fontFamily: TITLE_FONTS.sans, fontWeight: "800", fill: "#3a2206",
    selectable: false, evented: false,
  }));
}

let _watermarkTile: HTMLCanvasElement | null = null;

// Repeating diagonal "HypeIt" tile used as a watermark pattern over free output.
function makeWatermarkTile(): HTMLCanvasElement {
  if (_watermarkTile) return _watermarkTile;
  const tile = document.createElement("canvas");
  tile.width = 360;
  tile.height = 220;
  const ctx = tile.getContext("2d");
  if (!ctx) return tile;
  ctx.translate(tile.width / 2, tile.height / 2);
  ctx.rotate((-28 * Math.PI) / 180);
  ctx.font = "700 40px system-ui, -apple-system, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(0,0,0,0.13)";
  ctx.fillText("HypeIt", 1.5, 1.5);
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  ctx.fillText("HypeIt", 0, 0);
  _watermarkTile = tile;
  return tile;
}

function addLayerText(canvas: Canvas, text: string, left: number, top: number, options: Partial<ConstructorParameters<typeof Textbox>[1]>) {
  canvas.add(new Textbox(text, {
    left,
    top,
    originX: "center",
    originY: "center",
    textAlign: "center",
    selectable: false,
    evented: false,
    ...options,
  }));
}

function drawHypeLayers(canvas: Canvas, layers: HypeLayer[], W: number, H: number) {
  for (const layer of layers) {
    if (layer.visible === false || layer.opacity <= 0) continue;
    const left = layer.x * W;
    const top = layer.y * H;
    const opacity = layer.opacity;
    const shadow = new Shadow({ color: "rgba(0,0,0,0.35)", blur: 18, offsetX: 0, offsetY: 8 });

    if (layer.kind === "headline") {
      const fontSize = Math.round(58 * layer.size);
      const width = W * Math.min(0.42, 0.26 + layer.size * 0.12);
      const height = fontSize * 1.35;
      canvas.add(new Rect({
        left,
        top,
        originX: "center",
        originY: "center",
        width: width + 64,
        height,
        rx: 28,
        ry: 28,
        fill: "rgba(0,0,0,0.28)",
        opacity: Math.min(0.86, opacity),
        selectable: false,
        evented: false,
        shadow,
      }));
      canvas.add(new Rect({
        left: left - width * 0.48,
        top,
        originX: "center",
        originY: "center",
        width: 8,
        height: height * 0.58,
        rx: 8,
        ry: 8,
        fill: layer.bgColor,
        opacity,
        selectable: false,
        evented: false,
      }));
      addLayerText(canvas, layer.text, left, top, {
        width,
        fontSize,
        fontFamily: TITLE_FONTS.rounded,
        fontWeight: "800",
        fill: layer.color,
        opacity,
      });
      continue;
    }

    if (layer.kind === "emoji" || layer.kind === "arrow") {
      addLayerText(canvas, layer.text, left, top, {
        width: W * 0.22,
        fontSize: Math.round((layer.kind === "arrow" ? 112 : 78) * layer.size),
        fontFamily: "system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif",
        fontWeight: "800",
        fill: layer.color,
        opacity,
        shadow,
      });
      continue;
    }

    const fontSize = Math.round((layer.kind === "cta" ? 34 : layer.kind === "price" ? 42 : 30) * layer.size);
    const baseW = W * (layer.kind === "cta" ? 0.13 + layer.size * 0.06 : 0.08 + layer.size * 0.055);
    const maxW = W * (layer.kind === "cta" ? 0.34 : 0.24);
    const width = Math.min(maxW, Math.max(baseW, layer.text.length * fontSize * 0.45 + 54));
    const height = fontSize + (layer.kind === "badge" ? 28 : 38);

    if (layer.kind === "cta") {
      const radius = height / 2;
      canvas.add(new Rect({
        left: left + 8, top: top + 10, originX: "center", originY: "center",
        width, height, rx: radius, ry: radius, fill: "rgba(0,0,0,0.28)",
        opacity, selectable: false, evented: false,
      }));
      canvas.add(new Rect({
        left, top, originX: "center", originY: "center",
        width, height, rx: radius, ry: radius, fill: layer.bgColor,
        opacity, selectable: false, evented: false, shadow,
      }));
      canvas.add(new Rect({
        left, top: top - height * 0.18, originX: "center", originY: "center",
        width: width * 0.86, height: height * 0.28, rx: radius, ry: radius,
        fill: "rgba(255,255,255,0.16)", opacity, selectable: false, evented: false,
      }));
      addLayerText(canvas, layer.text, left, top + 1, {
        width: width - height * 0.5,
        fontSize,
        lineHeight: 1,
        fontFamily: TITLE_FONTS.sans,
        fontWeight: "900",
        fill: layer.color,
        opacity,
      });
      continue;
    }

    if (layer.kind === "badge") {
      const angle = -6;
      canvas.add(new Rect({
        left: left + 5, top: top + 7, originX: "center", originY: "center",
        width: width * 1.08, height, rx: 12, ry: 12, angle,
        fill: "rgba(0,0,0,0.25)", opacity, selectable: false, evented: false,
      }));
      canvas.add(new Rect({
        left, top, originX: "center", originY: "center",
        width: width * 1.08, height, rx: 12, ry: 12, angle,
        fill: layer.bgColor, opacity, selectable: false, evented: false, shadow,
      }));
      canvas.add(new Rect({
        left: left - width * 0.42, top, originX: "center", originY: "center",
        width: 10, height: height * 0.82, rx: 4, ry: 4, angle,
        fill: layer.color, opacity: opacity * 0.9, selectable: false, evented: false,
      }));
      addLayerText(canvas, layer.text.toUpperCase(), left + 4, top, {
        width,
        fontSize,
        lineHeight: 1,
        fontFamily: TITLE_FONTS.condensed,
        fontWeight: "900",
        fill: layer.color,
        opacity,
        angle,
      });
      continue;
    }

    const radius = 18;
    canvas.add(new Rect({
      left: left + 7, top: top + 9, originX: "center", originY: "center",
      width, height, rx: radius, ry: radius, fill: "rgba(0,0,0,0.25)",
      opacity, selectable: false, evented: false,
    }));
    canvas.add(new Rect({
      left, top, originX: "center", originY: "center",
      width, height, rx: radius, ry: radius, fill: layer.bgColor,
      opacity, selectable: false, evented: false, shadow,
    }));
    canvas.add(new Circle({
      left: left - width / 2 + height * 0.42, top, originX: "center", originY: "center",
      radius: height * 0.13, fill: "rgba(0,0,0,0.32)", opacity,
      selectable: false, evented: false,
    }));
    canvas.add(new Rect({
      left: left - width / 2 + height * 0.72, top, originX: "center", originY: "center",
      width: 2, height: height * 0.55, fill: "rgba(255,255,255,0.22)", opacity,
      selectable: false, evented: false,
    }));
    addLayerText(canvas, layer.text, left + height * 0.18, top + 1, {
      width: width - height,
      fontSize,
      lineHeight: 1,
      fontFamily: TITLE_FONTS.sans,
      fontWeight: "900",
      fill: layer.color,
      opacity,
    });
  }
}

const dropShadow = () =>
  new Shadow({
    color: `rgba(0,0,0,${0.55 * SHADOW_SCALE})`,
    blur: Math.round(60 * SHADOW_SCALE),
    offsetX: 0,
    offsetY: Math.round(30 * SHADOW_SCALE),
  });

// Custom backdrop: cover-fit an uploaded image to fill the canvas.
async function drawBgImage(canvas: Canvas, dataUrl: string, W: number, H: number) {
  const img = await loadImage(dataUrl);
  const iw = img.width ?? W;
  const ih = img.height ?? H;
  const cover = Math.max(W / iw, H / ih);
  img.set({
    left: (W - iw * cover) / 2, top: (H - ih * cover) / 2,
    scaleX: cover, scaleY: cover, selectable: false, evented: false,
  });
  canvas.add(img);
}

// Backdrop fill: diagonal gradient, flat solid (c0), or radial (c0 center -> c1).
function makeBackground(style: BgStyle, c0: string, c1: string, W: number, H: number) {
  if (style === "solid") return c0;
  if (style === "radial")
    return new Gradient({
      type: "radial",
      coords: { x1: W / 2, y1: H / 2, r1: 0, x2: W / 2, y2: H / 2, r2: Math.max(W, H) * 0.75 },
      colorStops: [
        { offset: 0, color: c0 },
        { offset: 1, color: c1 },
      ],
    });
  return new Gradient({
    type: "linear",
    coords: { x1: 0, y1: 0, x2: W, y2: H },
    colorStops: [
      { offset: 0, color: c0 },
      { offset: 1, color: c1 },
    ],
  });
}

function drawBackgroundEffect(canvas: Canvas, style: BgStyle, accent: string, W: number, H: number) {
  if (style === "grid") {
    const step = Math.round(Math.min(W, H) / 12);
    for (let x = -step; x < W + step; x += step) {
      canvas.add(new Rect({ left: x, top: 0, width: 1, height: H, fill: "rgba(255,255,255,0.07)", selectable: false, evented: false }));
    }
    for (let y = -step; y < H + step; y += step) {
      canvas.add(new Rect({ left: 0, top: y, width: W, height: 1, fill: "rgba(255,255,255,0.06)", selectable: false, evented: false }));
    }
  }
  if (style === "dots") {
    // Dot-matrix backdrop — dev/technical aesthetic over the gradient fill.
    const step = Math.round(Math.min(W, H) / 22);
    for (let y = step; y < H; y += step) {
      for (let x = step; x < W; x += step) {
        canvas.add(new Circle({ left: x, top: y, radius: Math.max(1.5, step * 0.06), fill: "rgba(255,255,255,0.10)", selectable: false, evented: false }));
      }
    }
  }
  if (style === "burst") {
    for (let i = 0; i < 18; i++) {
      const a = (Math.PI * 2 * i) / 18;
      const ray = new Rect({
        left: W / 2,
        top: H / 2,
        width: Math.max(W, H),
        height: Math.max(14, H * 0.025),
        originX: "left",
        originY: "center",
        angle: (a * 180) / Math.PI,
        fill: i % 2 ? "rgba(255,255,255,0.035)" : "rgba(255,255,255,0.07)",
        selectable: false,
        evented: false,
      });
      canvas.add(ray);
    }
  }
  if (style === "vignette") {
    // Cinematic: dark radial fade from a clear center to heavy black edges.
    canvas.add(new Rect({
      left: 0, top: 0, width: W, height: H, selectable: false, evented: false,
      fill: new Gradient({
        type: "radial",
        coords: { x1: W / 2, y1: H / 2, r1: Math.min(W, H) * 0.22, x2: W / 2, y2: H / 2, r2: Math.max(W, H) * 0.72 },
        colorStops: [
          { offset: 0, color: "rgba(0,0,0,0)" },
          { offset: 1, color: "rgba(0,0,0,0.72)" },
        ],
      }),
    }));
  }
  if (style === "neon") {
    // Cyberpunk: concentric glow rings in the accent color, behind the device.
    const cx = W / 2;
    const cy = H * 0.46;
    for (let i = 0; i < 3; i++) {
      const r = Math.max(W, H) * (0.2 + i * 0.11);
      canvas.add(new Circle({
        left: cx, top: cy, radius: r, originX: "center", originY: "center",
        fill: "transparent", stroke: accent, strokeWidth: Math.max(1, 4 - i),
        opacity: 0.55 - i * 0.14,
        shadow: new Shadow({ color: accent, blur: 48, offsetX: 0, offsetY: 0 }),
        selectable: false, evented: false,
      }));
    }
  }
  if (style === "mesh") {
    // Iridescent mesh-gradient wallpaper: soft colored blobs at the corners.
    const blobs: [number, number, string][] = [
      [W * 0.2, H * 0.24, accent],
      [W * 0.82, H * 0.2, "#a855f7"],
      [W * 0.78, H * 0.82, "#22d3ee"],
      [W * 0.22, H * 0.8, "#f472b6"],
    ];
    for (const [bx, by, col] of blobs) {
      const r = Math.max(W, H) * 0.5;
      canvas.add(new Circle({
        left: bx, top: by, radius: r, originX: "center", originY: "center",
        fill: new Gradient({
          type: "radial",
          coords: { x1: 0, y1: 0, r1: 0, x2: 0, y2: 0, r2: r },
          colorStops: [
            { offset: 0, color: `${col}88` },
            { offset: 1, color: `${col}00` },
          ],
        }),
        selectable: false, evented: false,
      }));
    }
  }
  if (style === "glass") {
    canvas.add(new Circle({
      left: W * 0.12,
      top: H * 0.1,
      radius: Math.max(W, H) * 0.34,
      fill: new Gradient({
        type: "radial",
        coords: { x1: 0, y1: 0, r1: 0, x2: 0, y2: 0, r2: Math.max(W, H) * 0.34 },
        colorStops: [
          { offset: 0, color: "rgba(255,255,255,0.18)" },
          { offset: 0.55, color: "rgba(255,255,255,0.04)" },
          { offset: 1, color: "rgba(255,255,255,0)" },
        ],
      }),
      selectable: false,
      evented: false,
    }));
    canvas.add(new Rect({
      left: W * 0.08,
      top: H * 0.12,
      width: W * 0.84,
      height: H * 0.76,
      rx: 36,
      ry: 36,
      fill: `${accent}20`,
      stroke: "rgba(255,255,255,0.14)",
      strokeWidth: 2,
      selectable: false,
      evented: false,
    }));
  }
}

// Portrait phone: rounded bezel + screenshot clipped to the rounded screen.
function drawPhone(canvas: Canvas, img: FabricImage, shotAspect: number, imgW: number, W: number, H: number, heightFrac: number) {
  const screenH = Math.round(H * heightFrac);
  const screenW = Math.round(screenH * shotAspect);
  const pad = 14;
  const radius = 52;
  const frameLeft = Math.round((W - (screenW + pad * 2)) / 2);
  const frameTop = Math.round((H - (screenH + pad * 2)) / 2);

  const bezel = new Rect({
    left: frameLeft, top: frameTop, width: screenW + pad * 2, height: screenH + pad * 2,
    rx: radius, ry: radius, fill: BEZEL, selectable: false, evented: false, shadow: dropShadow(),
  });

  const screenLeft = frameLeft + pad;
  const screenTop = frameTop + pad;
  const scale = screenW / imgW;
  img.set({
    left: screenLeft, top: screenTop, scaleX: scale, scaleY: scale, selectable: false, evented: false,
    clipPath: relClip(imgW, img.height ?? screenH / scale, screenW / scale, screenH / scale, (radius - pad) / scale),
  });
  canvas.add(deviceGroup([bezel, img]));
}

// A clipPath positioned relative to the image (NOT absolute) so it rotates with
// the device group. The image's local origin is its center, so the top-left of
// the visible screen region sits at (-natW/2, -natH/2). width/height are in the
// image's own unscaled pixels (screen size / scale). Top-aligned: shows the hero.
function relClip(natW: number, natH: number, clipW: number, clipH: number, r: number): Rect {
  return new Rect({ left: -natW / 2, top: -natH / 2, width: clipW, height: clipH, rx: r, ry: r });
}

// Tablet: like the phone bezel but wider, thicker, gentler corners — uses the
// landscape desktop shot. Width-driven (fit to canvas width) so wide shots fill.
function drawTablet(canvas: Canvas, img: FabricImage, shotAspect: number, imgW: number, W: number, H: number, heightFrac: number) {
  const pad = 22;
  const radius = 34;
  // Fit by height first, then clamp to a max width so it never bleeds edge-to-edge.
  let screenH = Math.round(H * heightFrac);
  let screenW = Math.round(screenH * shotAspect);
  const maxW = Math.round(W * 0.86);
  if (screenW > maxW) { screenW = maxW; screenH = Math.round(screenW / shotAspect); }
  const frameLeft = Math.round((W - (screenW + pad * 2)) / 2);
  const frameTop = Math.round((H - (screenH + pad * 2)) / 2);

  const bezel = new Rect({
    left: frameLeft, top: frameTop, width: screenW + pad * 2, height: screenH + pad * 2,
    rx: radius, ry: radius, fill: BEZEL, selectable: false, evented: false, shadow: dropShadow(),
  });

  const screenLeft = frameLeft + pad;
  const screenTop = frameTop + pad;
  const scale = screenW / imgW;
  img.set({
    left: screenLeft, top: screenTop, scaleX: scale, scaleY: scale, selectable: false, evented: false,
    clipPath: relClip(imgW, img.height ?? screenH / scale, screenW / scale, screenH / scale, (radius - pad / 2) / scale),
  });
  canvas.add(deviceGroup([bezel, img]));
}

// Landscape browser window: title-bar with traffic-light dots + screenshot below.
function drawBrowser(canvas: Canvas, img: FabricImage, imgW: number, imgH: number, W: number, H: number, heightFrac: number) {
  const bar = 44;
  const radius = 22;
  const maxH = H * (heightFrac + 0.06);
  const winW = Math.round(W * 0.84);
  const contentH = Math.round((winW * imgH) / imgW);
  const winH = contentH + bar;
  // Fit within the platform's height budget if the page is very tall.
  const fit = winH > maxH ? maxH / winH : 1;
  const fw = Math.round(winW * fit);
  const fh = Math.round(winH * fit);
  const fbar = Math.round(bar * fit);
  const left = Math.round((W - fw) / 2);
  const top = Math.round((H - fh) / 2);

  // Window body + rounded clip.
  const body = new Rect({
    left, top, width: fw, height: fh, rx: radius, ry: radius, fill: "#18181b",
    selectable: false, evented: false, shadow: dropShadow(),
  });
  // Traffic lights.
  const dots = ["#ff5f57", "#febc2e", "#28c840"].map((c, i) =>
    new Circle({
      left: left + 20 + i * 24, top: top + fbar / 2 - 7, radius: 7, fill: c,
      selectable: false, evented: false,
    })
  );

  // Screenshot below the bar, clipped (top-rounded handled by body radius cover).
  const scale = fw / imgW;
  img.set({
    left, top: top + fbar, scaleX: scale, scaleY: scale, selectable: false, evented: false,
    clipPath: relClip(imgW, img.height ?? (fh - fbar) / scale, fw / scale, (fh - fbar) / scale, 0),
  });
  canvas.add(deviceGroup([body, ...dots, img]));
}

// Multi-source grid: 2-4 screenshots, each in a rounded browser-style card on
// the shared backdrop. 2 → side by side; 3-4 → 2×2. Cards cover-fit + top-clip
// so every tile is the page's hero, not a stretched thumbnail.
async function drawGrid(canvas: Canvas, shots: string[], W: number, H: number, zoom: number, titleBottom: boolean) {
  const n = shots.length;
  const cols = n === 2 ? 2 : 2;
  const rows = Math.ceil(n / cols);
  const gap = Math.round(W * 0.03);
  const margin = Math.round(W * 0.06 * (2 - zoom)); // zoom shrinks margin → bigger cards
  // Leave headroom for the title strip on whichever edge it sits.
  const topPad = titleBottom ? margin : Math.round(margin * 1.6);
  const botPad = titleBottom ? Math.round(margin * 1.6) : margin;
  const gridW = W - margin * 2;
  const gridH = H - topPad - botPad;
  const cellW = Math.floor((gridW - gap * (cols - 1)) / cols);
  const cellH = Math.floor((gridH - gap * (rows - 1)) / rows);
  const radius = 16;

  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    // Center a lone last item that would otherwise sit left in its row.
    const itemsInRow = Math.min(cols, n - r * cols);
    const rowW = itemsInRow * cellW + (itemsInRow - 1) * gap;
    const rowLeft = margin + Math.round((gridW - rowW) / 2);
    const left = rowLeft + c * (cellW + gap);
    const top = topPad + r * (cellH + gap);

    const img = await loadImage(shots[i]);
    const iw = img.width ?? cellW;
    const ih = img.height ?? cellH;
    const cover = Math.max(cellW / iw, cellH / ih);
    img.set({
      left: left + (cellW - iw * cover) / 2,
      top, // top-align so the hero shows, not the vertical center
      scaleX: cover, scaleY: cover, selectable: false, evented: false,
      shadow: dropShadow(),
      clipPath: new Rect({ left, top, width: cellW, height: cellH, rx: radius, ry: radius, absolutePositioned: true }),
    });
    canvas.add(img);
  }
}

async function drawFramedGrid(
  canvas: Canvas,
  items: { screenshot: string; frame: FrameKind; scale?: number; rotation?: number }[],
  W: number,
  H: number,
  zoom: number,
  titleBottom: boolean
) {
  const n = items.length;
  const cols = 2;
  const rows = Math.ceil(n / cols);
  const gap = Math.round(W * 0.035);
  const margin = Math.round(W * 0.06 * (2 - zoom));
  const topPad = titleBottom ? margin : Math.round(margin * 1.6);
  const botPad = titleBottom ? Math.round(margin * 1.6) : margin;
  const gridW = W - margin * 2;
  const gridH = H - topPad - botPad;
  const cellW = Math.floor((gridW - gap * (cols - 1)) / cols);
  const cellH = Math.floor((gridH - gap * (rows - 1)) / rows);

  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const itemsInRow = Math.min(cols, n - r * cols);
    const rowW = itemsInRow * cellW + (itemsInRow - 1) * gap;
    const rowLeft = margin + Math.round((gridW - rowW) / 2);
    const left = rowLeft + c * (cellW + gap);
    const top = topPad + r * (cellH + gap);
    const img = await loadImage(items[i].screenshot);
    drawMiniFrame(canvas, img, items[i].frame, left, top, cellW, cellH, items[i].scale ?? 1, items[i].rotation ?? 0);
  }
}

function drawMiniFrame(canvas: Canvas, img: FabricImage, frame: FrameKind, left: number, top: number, cellW: number, cellH: number, scale = 1, rotation = 0) {
  // Per-device sizing: scale the device within its cell, anchored on the cell
  // centre so the grid layout stays put while each device grows/shrinks.
  const s = Math.max(0.5, Math.min(2, scale));
  if (s !== 1) {
    const sw = cellW * s, sh = cellH * s;
    left += (cellW - sw) / 2;
    top += (cellH - sh) / 2;
    cellW = sw;
    cellH = sh;
  }
  const iw = img.width ?? cellW;
  const ih = img.height ?? cellH;
  const kind = frame === "isolate" ? "browser" : frame;
  const inset = Math.round(Math.min(cellW, cellH) * 0.05);
  const boxLeft = left + inset, boxTop = top + inset;
  const boxW = cellW - inset * 2, boxH = cellH - inset * 2;

  if (kind === "phone") {
    const pad = 8, radius = 24;
    const screenH = boxH - pad * 2;
    const screenW = Math.min(boxW - pad * 2, Math.round(screenH * (iw / ih)));
    const frameW = screenW + pad * 2, frameH = screenH + pad * 2;
    const frameLeft = boxLeft + Math.round((boxW - frameW) / 2), frameTop = boxTop;
    const screenLeft = frameLeft + pad, screenTop = frameTop + pad;
    const sc = screenW / iw;
    const bezel = new Rect({ left: frameLeft, top: frameTop, width: frameW, height: frameH, rx: radius, ry: radius, fill: BEZEL, selectable: false, evented: false, shadow: dropShadow() });
    img.set({ left: screenLeft, top: screenTop, scaleX: sc, scaleY: sc, selectable: false, evented: false });
    if (!rotation) {
      img.set({ clipPath: new Rect({ left: screenLeft, top: screenTop, width: screenW, height: screenH, rx: radius - pad, ry: radius - pad, absolutePositioned: true }) });
      canvas.add(bezel);
      canvas.add(img);
      return;
    }
    // Rotation: relative clip so it rotates with the image inside the group.
    img.set({ clipPath: relClip(iw, ih, iw, screenH / sc, (radius - pad) / sc) });
    const g = new Group([bezel, img] as never[], { selectable: false, evented: false });
    g.rotate(rotation);
    canvas.add(g);
    return;
  }

  const bar = kind === "browser" ? 24 : 0;
  const radius = kind === "tablet" ? 22 : 14;
  const pad = kind === "tablet" ? 10 : 0;
  const body = new Rect({ left: boxLeft, top: boxTop, width: boxW, height: boxH, rx: radius, ry: radius, fill: kind === "tablet" ? BEZEL : "#18181b", selectable: false, evented: false, shadow: dropShadow() });
  const dots = kind === "browser"
    ? (["#ff5f57", "#febc2e", "#28c840"] as const).map((color, i) =>
        new Circle({ left: boxLeft + 14 + i * 16, top: boxTop + bar / 2 - 4, radius: 4, fill: color, selectable: false, evented: false })
      )
    : [];
  const screenLeft = boxLeft + pad, screenTop = boxTop + bar + pad;
  const screenW = boxW - pad * 2, screenH = boxH - bar - pad * 2;
  const cover = Math.max(screenW / iw, screenH / ih);
  img.set({ left: screenLeft + (screenW - iw * cover) / 2, top: screenTop, scaleX: cover, scaleY: cover, selectable: false, evented: false });

  if (!rotation) {
    img.set({ clipPath: new Rect({ left: screenLeft, top: screenTop, width: screenW, height: screenH, rx: Math.max(8, radius - pad), ry: Math.max(8, radius - pad), absolutePositioned: true }) });
    canvas.add(body);
    dots.forEach(d => canvas.add(d));
    canvas.add(img);
    return;
  }
  // Rotation: relative clip — positioned in image natural-coordinate space so it
  // rotates with the image when the group is rotated.
  img.set({ clipPath: new Rect({ left: -screenW / (2 * cover), top: -ih / 2, width: screenW / cover, height: screenH / cover, rx: Math.max(8, radius - pad) / cover, ry: Math.max(8, radius - pad) / cover }) });
  const g = new Group([body, ...dots, img] as never[], { selectable: false, evented: false });
  g.rotate(rotation);
  canvas.add(g);
}

// Isolator: blurred+darkened full screenshot behind a crisp, framed crop of the
// chosen region — the "macro feature shot". crop is normalized (0..1).
async function drawIsolate(
  canvas: Canvas, dataUrl: string, card: FabricImage,
  imgW: number, imgH: number, W: number, H: number, crop: Crop, heightFrac: number
) {
  // Background: cover-fit the full shot, blur + dark scrim for focus.
  const bg = await loadImage(dataUrl);
  const cover = Math.max(W / imgW, H / imgH);
  bg.set({
    left: (W - imgW * cover) / 2, top: (H - imgH * cover) / 2,
    scaleX: cover, scaleY: cover, selectable: false, evented: false,
  });
  bg.filters = [new filters.Blur({ blur: 0.18 })];
  bg.applyFilters();
  canvas.add(bg);
  canvas.add(new Rect({ left: 0, top: 0, width: W, height: H, fill: "rgba(0,0,0,0.5)", selectable: false, evented: false }));

  // Foreground: crop the region via Fabric's cropX/cropY + sized width/height.
  const cw = Math.max(8, Math.round(crop.w * imgW));
  const ch = Math.max(8, Math.round(crop.h * imgH));
  const scale = Math.min((W * 0.72) / cw, (H * (heightFrac + 0.08)) / ch);
  const dispW = cw * scale;
  const dispH = ch * scale;
  const left = (W - dispW) / 2;
  const top = (H - dispH) / 2;
  card.set({
    cropX: Math.round(crop.x * imgW), cropY: Math.round(crop.y * imgH),
    width: cw, height: ch, left, top, scaleX: scale, scaleY: scale,
    selectable: false, evented: false, shadow: dropShadow(),
    clipPath: relClip(cw, ch, cw, ch, 18 / scale),
  });
  canvas.add(deviceGroup([card]));
}

// Shared offscreen 2d context for text metrics (matches Fabric's canvas text).
let _measureCtx: CanvasRenderingContext2D | null = null;
function measureCtx(): CanvasRenderingContext2D {
  if (!_measureCtx) _measureCtx = document.createElement("canvas").getContext("2d")!;
  return _measureCtx;
}
function measureTextWidth(text: string, fontSize: number, family: string, weight: string): number {
  const ctx = measureCtx();
  ctx.font = `${weight} ${fontSize}px ${family}`;
  return ctx.measureText(text).width;
}
// Measured wrap height: greedily wrap words to `width`, count lines.
function measureWrapHeight(text: string, width: number, fontSize: number, family: string, weight: string, lineHeight: number): number {
  const ctx = measureCtx();
  ctx.font = `${weight} ${fontSize}px ${family}`;
  let lines = 1;
  let cur = "";
  for (const word of text.split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(next).width > width && cur) { lines++; cur = word; }
    else cur = next;
  }
  return Math.ceil(lines * fontSize * lineHeight);
}

// Social-post card (X / launch-tweet style). Drawn centered on the backdrop. The
// captured screenshot embeds as the post media — the auto-from-URL differentiator.
async function drawSocialCard(canvas: Canvas, card: SocialCard, screenshot: string, W: number, H: number, zoom: number) {
  const dark = card.theme === "dark";
  const cardBg = dark ? "#15202b" : "#ffffff";
  const textCol = dark ? "#e7e9ea" : "#0f1419";
  const muted = dark ? "#71767b" : "#536471";
  const border = dark ? "#38444d" : "#cfd9de";
  const accent = "#1d9bf0"; // X blue

  // Objects collected then grouped so the card resizes (zoom) and rotates as one.
  const objs: object[] = [];

  // Card box: ~58% canvas width × zoom, centered. Media height is the flex slack
  // so the whole card fits within ~90% of the canvas height (no overflow).
  const cw = Math.round(W * 0.58 * Math.max(0.6, Math.min(1.6, zoom)));
  const pad = Math.round(cw * 0.045);
  const left = Math.round((W - cw) / 2);
  const avatarR = Math.round(cw * 0.05);

  const bodyFont = Math.round(cw * 0.042);
  const nameFont = Math.round(cw * 0.04);
  const bodyW = cw - pad * 2;
  const mediaW = bodyW;
  // Body height from real measured wrap (canvas text metrics).
  const bodyH = measureWrapHeight(card.body, bodyW, bodyFont, TITLE_FONTS.sans, "400", 1.35);
  const headerH = avatarR * 2;
  const actionsH = Math.round(cw * 0.06);
  const gap = Math.round(pad * 0.7);
  // Everything except the media; media absorbs remaining height up to a cap.
  const fixedH = pad * 2 + headerH + gap + bodyH + (card.embedScreenshot ? gap : 0) + gap + actionsH;
  const mediaH = card.embedScreenshot
    ? Math.max(0, Math.min(Math.round(mediaW * 0.56), Math.round(H * 0.9) - fixedH))
    : 0;
  const ch = fixedH + mediaH;
  const top = Math.round((H - ch) / 2);

  // Card background + border + shadow.
  objs.push(new Rect({
    left, top, width: cw, height: ch, rx: Math.round(cw * 0.03), ry: Math.round(cw * 0.03),
    fill: cardBg, stroke: border, strokeWidth: 1, selectable: false, evented: false,
    shadow: new Shadow({ color: "rgba(0,0,0,0.35)", blur: 50, offsetX: 0, offsetY: 24 }),
  }));

  // Header: avatar + name/handle.
  const ax = left + pad;
  const ay = top + pad;
  if (card.avatar) {
    const av = await loadImage(card.avatar);
    const s = (avatarR * 2) / Math.max(av.width ?? 1, av.height ?? 1);
    av.set({
      left: ax, top: ay, scaleX: s, scaleY: s, selectable: false, evented: false,
      clipPath: new Circle({ radius: Math.min(av.width ?? avatarR, av.height ?? avatarR) / 2, originX: "center", originY: "center" }),
    });
    objs.push(av);
  } else {
    objs.push(new Circle({ left: ax, top: ay, radius: avatarR, fill: accent, selectable: false, evented: false }));
  }
  const nameLeft = ax + avatarR * 2 + Math.round(pad * 0.6);
  objs.push(new Textbox(card.name, {
    left: nameLeft, top: ay + Math.round(avatarR * 0.2), width: bodyW * 0.6, fontSize: nameFont,
    fontFamily: TITLE_FONTS.sans, fontWeight: "800", fill: textCol, selectable: false, evented: false,
  }));
  objs.push(new Textbox(card.handle.startsWith("@") ? card.handle : `@${card.handle}`, {
    left: nameLeft, top: ay + Math.round(avatarR * 1.05), width: bodyW * 0.6, fontSize: Math.round(nameFont * 0.82),
    fontFamily: TITLE_FONTS.sans, fill: muted, selectable: false, evented: false,
  }));
  if (card.verified) {
    const nameW = measureTextWidth(card.name, nameFont, TITLE_FONTS.sans, "800");
    const vx = nameLeft + nameW + Math.round(nameFont * 0.3);
    objs.push(new Circle({ left: vx, top: ay + Math.round(avatarR * 0.32), radius: Math.round(nameFont * 0.42), fill: accent, selectable: false, evented: false }));
  }

  // Body text.
  const bodyTop = ay + headerH + gap;
  objs.push(new Textbox(card.body, {
    left: ax, top: bodyTop, width: bodyW, fontSize: bodyFont, lineHeight: 1.35,
    fontFamily: TITLE_FONTS.sans, fill: textCol, selectable: false, evented: false,
  }));

  // Embedded screenshot as post media (rounded, cover-fit, top-aligned). Relative
  // clip so it scales/rotates with the grouped card.
  if (card.embedScreenshot) {
    const mediaTop = bodyTop + bodyH + gap;
    const img = await loadImage(screenshot);
    const iw = img.width ?? mediaW;
    const ih = img.height ?? mediaH;
    const cover = Math.max(mediaW / iw, mediaH / ih);
    img.set({
      left: ax + (mediaW - iw * cover) / 2, top: mediaTop, scaleX: cover, scaleY: cover,
      selectable: false, evented: false,
      clipPath: relClip(iw, ih, mediaW / cover, mediaH / cover, 18 / cover),
    });
    objs.push(img);
    objs.push(new Rect({
      left: ax, top: mediaTop, width: mediaW, height: mediaH, rx: 18, ry: 18,
      fill: "transparent", stroke: border, strokeWidth: 1, selectable: false, evented: false,
    }));
  }

  // Action row: reply / repost / like with counts.
  const actTop = top + ch - pad - Math.round(actionsH * 0.5);
  const fmt = (n?: number) => (n == null ? "" : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));
  const actions: [string, number | undefined][] = [
    ["\u{1F4AC}", card.replies], ["\u{1F501}", card.reposts], ["❤", card.likes],
  ];
  actions.forEach(([icon, n], i) => {
    const x = ax + i * Math.round(bodyW / 3.2);
    objs.push(new Textbox(`${icon}  ${fmt(n)}`, {
      left: x, top: actTop, width: Math.round(bodyW / 3.4), fontSize: Math.round(bodyFont * 0.78),
      fontFamily: "system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif", fill: muted,
      selectable: false, evented: false,
    }));
  });

  // Group so zoom (already in cw) + rotation apply as one unit.
  const g = new Group(objs as never[], { selectable: false, evented: false });
  if (DEVICE_ROTATION) g.rotate(DEVICE_ROTATION);
  canvas.add(g);
}

/** Export the current canvas as a PNG and trigger a local download.
 * `multiplier` scales resolution (2 = retina default; Pro can pick 3-4 for crisp
 * large images). Exports are Pro-only and the canvas is clean (no watermark). */
export function exportPng(canvas: Canvas, filename: string, multiplier = 2): void {
  const url = canvas.toDataURL({ format: "png", multiplier });
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}

/** The current canvas as a PNG File — for the Web Share API. */
export async function exportFile(canvas: Canvas, filename: string, multiplier = 2): Promise<File> {
  const url = canvas.toDataURL({ format: "png", multiplier });
  const blob = await (await fetch(url)).blob();
  return new File([blob], filename, { type: "image/png" });
}

function loadBitmap(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function easeOutBack(t: number) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// Parse #rrggbb / rgb()/rgba() into an [r,g,b] triplet for tinting effects with
// the brand palette. Falls back when the color is missing or unparseable.
function toRGB(color: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!color) return fallback;
  const h = color.replace("#", "");
  if (/^[0-9a-f]{6}$/i.test(h)) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  const m = color.match(/rgba?\(([^)]+)\)/i);
  if (m) { const p = m[1].split(",").map((n) => parseFloat(n)); return [p[0], p[1], p[2]]; }
  return fallback;
}

// Animated backdrop overlay, drawn each frame. Used by both the live studio
// preview and the GIF export so the two always match. `colors` are the brand
// gradient stops — newer effects tint with them so motion reads on-brand.
export function drawMotionBackground(ctx: CanvasRenderingContext2D, motion: BgMotion, t: number, w: number, h: number, intensity: number, colors: [string, string] = ["#22d3ee", "#a855f7"]) {
  const a = Math.max(0, Math.min(1, intensity));
  if (motion === "none" || a <= 0) return;
  const c0 = toRGB(colors[0], [34, 211, 238]);
  const c1 = toRGB(colors[1], [168, 85, 247]);
  ctx.save();
  ctx.globalCompositeOperation = "screen";

  if (motion === "aurora") {
    for (let i = 0; i < 3; i++) {
      const x = w * (0.18 + i * 0.32 + Math.sin(t * Math.PI * 2 + i) * 0.08);
      const y = h * (0.22 + Math.cos(t * Math.PI * 2 + i * 1.7) * 0.11);
      const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * 0.42);
      g.addColorStop(0, `rgba(${i === 0 ? "34,211,238" : i === 1 ? "244,114,182" : "250,204,21"},${0.2 * a})`);
      g.addColorStop(0.55, `rgba(255,255,255,${0.045 * a})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
  } else if (motion === "sparkle") {
    ctx.fillStyle = `rgba(255,255,255,${0.18 * a})`;
    for (let i = 0; i < 28; i++) {
      const x = ((i * 97 + t * w * 0.28) % (w + 40)) - 20;
      const y = (Math.sin(i * 12.989) * 43758.5453 % 1) * h;
      const r = 1 + ((i * 7) % 4);
      ctx.globalAlpha = (0.2 + Math.abs(Math.sin(t * Math.PI * 2 + i)) * 0.8) * a;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (motion === "lightning") {
    // Jagged forked bolts striking in sequence — bright flash, branches, afterglow.
    const bolts = 4;
    const segs = 9;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const frac = (n: number) => { const r = Math.sin(n) * 43758.5453; return r - Math.floor(r); };
    // Draw a single jagged path from (sx,0) downward, with optional forks.
    const bolt = (seed: number, sx: number, spread: number, flash: number, fork: boolean) => {
      let x = sx, y = 0;
      const pts: [number, number][] = [[x, y]];
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 1; s <= segs; s++) {
        x = sx + (frac(seed + s * 12.9898) - 0.5) * w * spread;
        y = (h * s) / segs;
        ctx.lineTo(x, y);
        pts.push([x, y]);
      }
      const [rr, gg, bb] = seed % 2 ? c0 : c1;
      ctx.shadowColor = `rgba(255,255,255,${flash * a})`;
      ctx.shadowBlur = w * 0.045;
      ctx.strokeStyle = `rgba(${rr},${gg},${bb},${flash * 0.95 * a})`;
      ctx.lineWidth = Math.max(3, w * 0.009);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${flash * 0.95 * a})`; // hot white core
      ctx.lineWidth = Math.max(1.5, w * 0.003);
      ctx.stroke();
      // A branch off a mid joint.
      if (fork) {
        const [bx, by] = pts[Math.floor(segs * 0.5)];
        ctx.beginPath();
        ctx.moveTo(bx, by);
        let fx = bx, fy = by;
        for (let s = 1; s <= 4; s++) {
          fx = bx + (frac(seed + 99 + s * 7.7) - 0.3) * w * 0.12;
          fy = by + (h * 0.4 * s) / 4;
          ctx.lineTo(fx, fy);
        }
        ctx.strokeStyle = `rgba(255,255,255,${flash * 0.7 * a})`;
        ctx.lineWidth = Math.max(1, w * 0.0022);
        ctx.stroke();
      }
      ctx.shadowBlur = 0;
    };
    for (let i = 0; i < bolts; i++) {
      const local = (t - i / bolts + 1) % 1;
      const flash = Math.max(0, 1 - local * 5); // slightly longer afterglow
      if (flash <= 0.01) continue;
      const seed = i * 928.37 + 11.3;
      const sx = w * (0.15 + frac(seed) * 0.7);
      bolt(seed, sx, 0.18, flash, frac(seed + 3) > 0.4);
      // Brighter full-screen flash so the strike reads as "thunder".
      ctx.fillStyle = `rgba(255,255,255,${flash * 0.16 * a})`;
      ctx.fillRect(0, 0, w, h);
    }
  } else if (motion === "sweep") {
    const x = -w * 0.35 + t * w * 1.7;
    const g = ctx.createLinearGradient(x, 0, x + w * 0.32, h);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.5, `rgba(255,255,255,${0.24 * a})`);
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else if (motion === "grain") {
    ctx.globalCompositeOperation = "overlay";
    for (let y = 0; y < h; y += 6) {
      for (let x = 0; x < w; x += 6) {
        const n = Math.sin((x * 12.9898 + y * 78.233 + t * 900) * 0.01) * 43758.5453;
        ctx.fillStyle = `rgba(255,255,255,${((n - Math.floor(n)) * 0.08) * a})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
  } else if (motion === "starfield") {
    // Twinkling, slow-drifting colored stars — launch-night vibe.
    for (let i = 0; i < 48; i++) {
      const sx = Math.sin(i * 12.989) * 43758.5453;
      const sy = Math.sin(i * 78.233) * 12543.123;
      const fx = sx - Math.floor(sx);
      const fy = sy - Math.floor(sy);
      const x = ((fx * w + t * w * 0.04 * (1 + (i % 3))) % (w + 30)) - 15;
      const y = fy * h;
      const twinkle = 0.2 + Math.abs(Math.sin(t * Math.PI * 2 * (1 + (i % 4) * 0.3) + i)) * 0.8;
      const [r, g, b] = i % 3 === 0 ? c0 : i % 3 === 1 ? c1 : [255, 255, 255];
      ctx.fillStyle = `rgba(${r},${g},${b},${twinkle * a})`;
      ctx.beginPath();
      ctx.arc(x, y, 0.7 + (i % 4) * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (motion === "confetti") {
    // Falling, tumbling colored confetti — "we launched" energy. Drawn opaque so
    // the colors read true rather than washing out under the screen blend.
    ctx.globalCompositeOperation = "source-over";
    const palette: [number, number, number][] = [c0, c1, [255, 255, 255], [244, 114, 182]];
    for (let i = 0; i < 36; i++) {
      const s = Math.sin(i * 91.7) * 9999;
      const fx = s - Math.floor(s);
      const speed = 0.4 + (i % 5) * 0.12;
      const y = ((t * speed + i / 36) % 1.1) * (h + 40) - 20;
      const x = fx * w + Math.sin(t * Math.PI * 2 + i) * 18;
      const [r, g, b] = palette[i % palette.length];
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * Math.PI * 2 * (1 + (i % 3)) + i);
      ctx.fillStyle = `rgba(${r},${g},${b},${0.85 * a})`;
      ctx.fillRect(-3, -5, 6, 10);
      ctx.restore();
    }
  } else if (motion === "neonwave") {
    // Flowing diagonal neon gradient bands — vivid, hue-shifting, premium.
    const bands = 5;
    const hue = (t * 120) % 360;
    for (let i = 0; i < bands; i++) {
      const off = ((t + i / bands) % 1) * (w + h) - h * 0.5;
      const g = ctx.createLinearGradient(off, 0, off + w * 0.22, h);
      const hh = (hue + i * 60) % 360;
      g.addColorStop(0, `hsla(${hh},95%,60%,0)`);
      g.addColorStop(0.5, `hsla(${hh},95%,62%,${0.22 * a})`);
      g.addColorStop(1, `hsla(${hh},95%,60%,0)`);
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(0, 0);
      ctx.fillRect(off, 0, w * 0.22, h);
      ctx.restore();
    }
  } else if (motion === "colorrays") {
    // Rotating light rays from center, hue-cycling — energetic launch beams.
    const rays = 12;
    const hue = (t * 180) % 360;
    ctx.translate(w / 2, h * 0.42);
    ctx.rotate(t * Math.PI * 2 * 0.15);
    for (let i = 0; i < rays; i++) {
      const ang = (Math.PI * 2 * i) / rays;
      const len = Math.max(w, h);
      const g = ctx.createLinearGradient(0, 0, Math.cos(ang) * len, Math.sin(ang) * len);
      const hh = (hue + i * (360 / rays)) % 360;
      g.addColorStop(0, `hsla(${hh},95%,62%,${0.16 * a})`);
      g.addColorStop(1, `hsla(${hh},95%,62%,0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, len, ang - 0.12, ang + 0.12);
      ctx.closePath();
      ctx.fill();
    }
  } else if (motion === "dotwave") {
    // Dot grid with a sine ripple in size/brightness — lively dev-matrix.
    const step = Math.max(22, Math.round(Math.min(w, h) / 18));
    for (let y = step; y < h; y += step) {
      for (let x = step; x < w; x += step) {
        const phase = Math.sin((x + y) * 0.01 - t * Math.PI * 2);
        const r = 1.2 + (phase + 1) * 1.6;
        ctx.fillStyle = `rgba(${c0[0]},${c0[1]},${c0[2]},${(0.25 + (phase + 1) * 0.3) * a})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (motion === "dotscan") {
    // Diagonal bright scan-line sweeping across a dim dot grid.
    const step = Math.max(22, Math.round(Math.min(w, h) / 18));
    const scan = ((t * (w + h)) % (w + h));
    for (let y = step; y < h; y += step) {
      for (let x = step; x < w; x += step) {
        const d = Math.abs((x + y) - scan);
        const hot = Math.max(0, 1 - d / (step * 2.2));
        const [r, g, b] = hot > 0.4 ? c1 : c0;
        ctx.fillStyle = `rgba(${r},${g},${b},${(0.18 + hot * 0.6) * a})`;
        ctx.beginPath();
        ctx.arc(x, y, 1.3 + hot * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (motion === "colorcycle") {
    // Hue-rotating gradient wash over the backdrop — cheap, very eye-catching.
    const hue = (t * 360) % 360;
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, `hsla(${hue},85%,55%,${0.16 * a})`);
    g.addColorStop(1, `hsla(${(hue + 90) % 360},85%,55%,${0.16 * a})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else if (motion === "dotdrift") {
    // Panning dot-matrix — dev/technical aesthetic, tinted with the brand color.
    const step = Math.max(22, Math.round(Math.min(w, h) / 16));
    const off = (t * step) % step;
    ctx.fillStyle = `rgba(${c0[0]},${c0[1]},${c0[2]},${0.5 * a})`;
    for (let y = -step + off; y < h + step; y += step) {
      for (let x = -step + off; x < w + step; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (motion === "fireworks") {
    // Staggered bursting particles — celebration / launch-party energy.
    const bursts = 4;
    for (let bi = 0; bi < bursts; bi++) {
      const phase = (t + bi / bursts) % 1;
      const sx = Math.sin(bi * 53.1) * 7331;
      const sy = Math.sin(bi * 17.7) * 911;
      const cx = (0.15 + (sx - Math.floor(sx)) * 0.7) * w;
      const cy = (0.15 + (sy - Math.floor(sy)) * 0.5) * h;
      const rad = phase * Math.max(w, h) * 0.28;
      const [r, g, b] = bi % 2 ? c0 : c1;
      ctx.fillStyle = `rgba(${r},${g},${b},${(1 - phase) * a})`;
      const parts = 14;
      for (let i = 0; i < parts; i++) {
        const ang = (Math.PI * 2 * i) / parts;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (motion === "ripple") {
    // Expanding concentric rings — elegant, premium pulse from the center.
    const rings = 4;
    ctx.lineWidth = Math.max(2, w * 0.005);
    for (let i = 0; i < rings; i++) {
      const phase = (t + i / rings) % 1;
      const [r, g, b] = i % 2 ? c0 : c1;
      ctx.strokeStyle = `rgba(${r},${g},${b},${(1 - phase) * 0.5 * a})`;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, phase * Math.max(w, h) * 0.55, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  ctx.restore();
}

// Apply a per-frame foreground transform to ctx (centered) for the given effect,
// returning the alpha to draw the foreground at. The fg is drawn at (0,0,w,h).
function applyFgTransform(ctx: CanvasRenderingContext2D, effect: AnimationEffect, t: number, w: number, h: number): number {
  const P = Math.PI * 2;
  const center = (s: number) => { ctx.translate(w / 2, h / 2); ctx.scale(s, s); ctx.translate(-w / 2, -h / 2); };
  switch (effect) {
    case "float": ctx.translate(0, Math.sin(t * P) * h * 0.018); center(0.975 + Math.sin(t * P) * 0.012); return 1;
    case "pop": center(0.92 + easeOutBack(Math.min(1, t * 1.25)) * 0.08); return 1;
    case "drift": ctx.translate(Math.sin(t * P) * w * 0.018, Math.cos(t * P) * h * 0.014); return 1;
    case "pulse": center(0.985 + (Math.sin(t * P) + 1) * 0.012); return 1;
    case "zoom": center(1 + 0.06 * Math.sin(t * P)); return 1;
    case "swing": ctx.translate(w / 2, h / 2); ctx.rotate(Math.sin(t * P) * 0.05); ctx.translate(-w / 2, -h / 2); return 1;
    case "bounce": ctx.translate(0, -Math.abs(Math.sin(t * Math.PI)) * h * 0.03); return 1;
    case "fade": return 0.5 + 0.5 * Math.abs(Math.sin(t * Math.PI));
    case "glide": { const e = easeOutBack(Math.min(1, t * 1.4)); ctx.translate((1 - e) * w * 0.1, 0); return Math.min(1, 0.3 + e); }
    case "slide": { const e = easeOutBack(Math.min(1, t * 1.35)); ctx.translate((1 - e) * -w * 0.08, 0); return Math.min(1, 0.25 + e); }
    default: return 1; // spotlight: no transform, overlay drawn after fg
  }
}

// Light/flash overlays that some effects paint OVER the composed frame.
function drawFgOverlay(ctx: CanvasRenderingContext2D, effect: AnimationEffect, t: number, w: number, h: number) {
  if (effect === "spotlight") {
    const x = w * (0.15 + 0.7 * t);
    const g = ctx.createRadialGradient(x, h * 0.42, 0, x, h * 0.42, Math.max(w, h) * 0.38);
    g.addColorStop(0, "rgba(255,255,255,0.22)");
    g.addColorStop(0.45, "rgba(255,255,255,0.05)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  } else if (effect === "pulse") {
    ctx.globalAlpha = 0.08 + Math.sin(t * Math.PI * 2) * 0.04;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;
  }
}

/** Animated GIF: backdrop + motion (behind) composited under the animated
 * foreground. `bgUrl`/`fgUrl` are the split layers from renderMockup. */
export async function exportGif(bgUrl: string, fgUrl: string, filename: string, effect: AnimationEffect, motion: BgMotion = "none", motionIntensity = 0.6, colors: [string, string] = ["#22d3ee", "#a855f7"]): Promise<void> {
  const bg = await loadBitmap(bgUrl);
  const fg = await loadBitmap(fgUrl);
  const maxW = 720;
  const scale = Math.min(1, maxW / bg.width);
  const w = Math.max(1, Math.round(bg.width * scale));
  const h = Math.max(1, Math.round(bg.height * scale));
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Could not create GIF canvas");

  const gif = GIFEncoder();
  const frames = 18;
  for (let i = 0; i < frames; i++) {
    const t = i / frames;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(bg, 0, 0, w, h);                                  // backdrop
    drawMotionBackground(ctx, motion, t, w, h, motionIntensity, colors); // motion BEHIND fg
    ctx.save();
    ctx.globalAlpha = applyFgTransform(ctx, effect, t, w, h);
    ctx.drawImage(fg, 0, 0, w, h);                                  // foreground
    ctx.restore();
    drawFgOverlay(ctx, effect, t, w, h);

    const data = ctx.getImageData(0, 0, w, h).data;
    const palette = quantize(data, 128);
    const index = applyPalette(data, palette);
    gif.writeFrame(index, w, h, { palette, delay: 70, repeat: 0 });
  }
  gif.finish();
  // Copy into a fresh Uint8Array so the buffer is a plain ArrayBuffer (gif.bytes()
  // is typed over ArrayBufferLike, which BlobPart rejects).
  const blob = new Blob([new Uint8Array(gif.bytes())], { type: "image/gif" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/**
 * Export a smooth MP4 (H.264 via WebCodecs) of the motion background. Unlike the
 * GIF, the foreground mockup is frozen — only the procedural background animates,
 * giving clean gradients + true color that GIF's 128-color palette can't.
 * Throws if WebCodecs is unavailable so the caller can fall back to GIF.
 */
export async function exportMp4(bgUrl: string, fgUrl: string, filename: string, motion: BgMotion, motionIntensity = 0.6, colors: [string, string] = ["#22d3ee", "#a855f7"]): Promise<void> {
  if (typeof VideoEncoder === "undefined") throw new Error("Video export needs a Chromium-based or recent browser. Try Export GIF instead.");

  const bg = await loadBitmap(bgUrl);
  const fg = await loadBitmap(fgUrl);
  const maxW = 720;
  const scale = Math.min(1, maxW / bg.width);
  // H.264 requires even dimensions.
  const w = Math.max(2, Math.round(bg.width * scale / 2) * 2);
  const h = Math.max(2, Math.round(bg.height * scale / 2) * 2);
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Could not create video canvas");

  const fps = 30;
  const totalFrames = 150; // 5s loop
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({ target, video: { codec: "avc", width: w, height: h }, fastStart: "in-memory" });
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => { throw e; },
  });
  encoder.configure({ codec: "avc1.42001f", width: w, height: h, bitrate: 2_500_000, framerate: fps });

  for (let i = 0; i < totalFrames; i++) {
    const t = i / totalFrames;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(bg, 0, 0, w, h);                                  // backdrop
    drawMotionBackground(ctx, motion, t, w, h, motionIntensity, colors); // motion BEHIND fg
    ctx.drawImage(fg, 0, 0, w, h);                                  // frozen foreground
    const frame = new VideoFrame(out, { timestamp: (i * 1e6) / fps, duration: 1e6 / fps });
    encoder.encode(frame, { keyFrame: i % 30 === 0 });
    frame.close();
  }
  await encoder.flush();
  encoder.close();
  muxer.finalize();

  const blob = new Blob([target.buffer], { type: "video/mp4" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
