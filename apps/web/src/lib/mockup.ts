// Fabric.js mockup compositor. Renders a phone device frame holding the captured
// screenshot on a gradient background, sized to a target platform aspect. All
// compositing is client-side; export is a local canvas->PNG download.

import { Canvas, Rect, FabricImage, Gradient, FabricText, Shadow } from "fabric";

export interface MockupOptions {
  screenshot: string; // data URL (mobile capture)
  colors: [string, string]; // gradient stops
  title?: string;
  logo?: string | null; // data URL
}

// Twitter/X landscape. Other platforms (PH 2:1, IG 1:1) are Phase 3.
export const PLATFORM = { width: 1600, height: 900 };

const BEZEL = "#0a0a0a";
const FALLBACK: [string, string] = ["#27272a", "#09090b"];

export function createStudio(el: HTMLCanvasElement): Canvas {
  return new Canvas(el, {
    width: PLATFORM.width,
    height: PLATFORM.height,
    selection: false,
    enableRetinaScaling: false, // export multiplier handles DPR explicitly
  });
}

async function loadImage(dataUrl: string): Promise<FabricImage> {
  return FabricImage.fromURL(dataUrl);
}

export async function renderMockup(canvas: Canvas, opts: MockupOptions): Promise<void> {
  canvas.clear();
  const { width: W, height: H } = PLATFORM;

  // Background gradient.
  const [c0, c1] = opts.colors[0] && opts.colors[1] ? opts.colors : FALLBACK;
  const bg = new Rect({ left: 0, top: 0, width: W, height: H, selectable: false, evented: false });
  bg.set(
    "fill",
    new Gradient({
      type: "linear",
      coords: { x1: 0, y1: 0, x2: W, y2: H },
      colorStops: [
        { offset: 0, color: c0 },
        { offset: 1, color: c1 },
      ],
    })
  );
  canvas.add(bg);

  // Device frame: derive screen size from the screenshot aspect so it never stretches.
  const img = await loadImage(opts.screenshot);
  const shotAspect = (img.width ?? 780) / (img.height ?? 1688);

  const screenH = Math.round(H * 0.82);
  const screenW = Math.round(screenH * shotAspect);
  const pad = 14; // bezel thickness
  const radius = 52;
  const frameW = screenW + pad * 2;
  const frameH = screenH + pad * 2;
  const frameLeft = Math.round((W - frameW) / 2);
  const frameTop = Math.round((H - frameH) / 2);

  const bezel = new Rect({
    left: frameLeft,
    top: frameTop,
    width: frameW,
    height: frameH,
    rx: radius,
    ry: radius,
    fill: BEZEL,
    selectable: false,
    evented: false,
    shadow: new Shadow({ color: "rgba(0,0,0,0.55)", blur: 60, offsetX: 0, offsetY: 30 }),
  });
  canvas.add(bezel);

  // Screenshot, scaled to screen width, clipped to the rounded screen rect,
  // top-aligned so the hero of the page shows.
  const screenLeft = frameLeft + pad;
  const screenTop = frameTop + pad;
  const scale = screenW / (img.width ?? 780);
  img.set({
    left: screenLeft,
    top: screenTop,
    scaleX: scale,
    scaleY: scale,
    selectable: false,
    evented: false,
    clipPath: new Rect({
      left: screenLeft,
      top: screenTop,
      width: screenW,
      height: screenH,
      rx: radius - pad,
      ry: radius - pad,
      absolutePositioned: true,
    }),
  });
  canvas.add(img);

  // Title, top-left.
  if (opts.title) {
    canvas.add(
      new FabricText(opts.title.slice(0, 60), {
        left: 64,
        top: 56,
        fontSize: 40,
        fontFamily: "ui-monospace, monospace",
        fontWeight: "600",
        fill: "#fafafa",
        selectable: false,
        evented: false,
        shadow: new Shadow({ color: "rgba(0,0,0,0.4)", blur: 8, offsetX: 0, offsetY: 2 }),
      })
    );
  }

  // Logo, top-right.
  if (opts.logo) {
    const logo = await loadImage(opts.logo);
    const target = 88;
    const s = target / Math.max(logo.width ?? target, logo.height ?? target);
    logo.set({ left: W - target - 56, top: 48, scaleX: s, scaleY: s, selectable: false, evented: false });
    canvas.add(logo);
  }

  canvas.renderAll();
}

/** Export the current canvas as a retina PNG and trigger a local download. */
export function exportPng(canvas: Canvas, filename: string): void {
  const url = canvas.toDataURL({ format: "png", multiplier: 2 });
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}
