// One-click "Quick Hype" style templates. Each applies a coherent look in a
// single tap — backdrop + font + title color/position + device shadow/zoom.
// Gradient colors are left to the brand auto-pick unless the preset overrides.

import type { BgStyle, TitleFont } from "./mockup";

export interface Preset {
  name: string;
  background: BgStyle;
  titleFont: TitleFont;
  titleColor: string;
  titlePos: "top" | "bottom";
  deviceShadow: number;
  zoom: number;
  colors?: [string, string]; // optional fixed palette (else keep brand colors)
  rotation?: number; // device tilt in degrees (default 0)
  tilt3d?: boolean; // 3D perspective skew (Pro looks)
  pro?: boolean; // gated behind the paywall
}

export const PRESETS: Preset[] = [
  // Free looks — bumped zooms so the device reads larger than before.
  { name: "Clean", background: "gradient", titleFont: "sans", titleColor: "#fafafa", titlePos: "top", deviceShadow: 0.8, zoom: 1.1 },
  { name: "Mono", background: "solid", titleFont: "mono", titleColor: "#fafafa", titlePos: "top", deviceShadow: 0.5, zoom: 1.15 },
  { name: "Spotlight", background: "radial", titleFont: "serif", titleColor: "#ffffff", titlePos: "bottom", deviceShadow: 1, zoom: 1.05 },
  { name: "Punch", background: "gradient", titleFont: "condensed", titleColor: "#ffffff", titlePos: "top", deviceShadow: 1, zoom: 1.2, colors: ["#111827", "#000000"] },
  { name: "Soft", background: "radial", titleFont: "rounded", titleColor: "#f8fafc", titlePos: "bottom", deviceShadow: 0.6, zoom: 1.0, colors: ["#475569", "#0f172a"] },
  { name: "Launch", background: "burst", titleFont: "condensed", titleColor: "#ffffff", titlePos: "top", deviceShadow: 1, zoom: 1.15, colors: ["#ef4444", "#111827"] },
  { name: "Grid", background: "grid", titleFont: "mono", titleColor: "#e5e7eb", titlePos: "top", deviceShadow: 0.75, zoom: 1.05, colors: ["#0f172a", "#020617"] },
  { name: "Glass", background: "glass", titleFont: "sans", titleColor: "#ffffff", titlePos: "bottom", deviceShadow: 0.9, zoom: 1.0, colors: ["#0891b2", "#111827"] },
  { name: "PH", background: "solid", titleFont: "sans", titleColor: "#ffffff", titlePos: "top", deviceShadow: 0.8, zoom: 1.1, colors: ["#da552f", "#1f130f"] },
  { name: "Insta", background: "radial", titleFont: "rounded", titleColor: "#ffffff", titlePos: "bottom", deviceShadow: 0.9, zoom: 1.0, colors: ["#d62976", "#4f5bd5"] },
  // New free looks.
  { name: "Dusk", background: "radial", titleFont: "serif", titleColor: "#fff7ed", titlePos: "bottom", deviceShadow: 0.9, zoom: 1.1, colors: ["#f97316", "#1c1917"] },
  { name: "Terminal", background: "solid", titleFont: "mono", titleColor: "#22c55e", titlePos: "top", deviceShadow: 0.4, zoom: 1.15, colors: ["#0a0a0a", "#0a0a0a"] },
  { name: "Ice", background: "gradient", titleFont: "rounded", titleColor: "#082f49", titlePos: "top", deviceShadow: 0.7, zoom: 1.1, colors: ["#e0f2fe", "#0369a1"] },
  { name: "Mist", background: "dots", titleFont: "sans", titleColor: "#f1f5f9", titlePos: "bottom", deviceShadow: 0.6, zoom: 1.0, colors: ["#334155", "#0f172a"] },
  { name: "Lava", background: "burst", titleFont: "condensed", titleColor: "#fee2e2", titlePos: "top", deviceShadow: 1, zoom: 1.2, colors: ["#dc2626", "#450a0a"] },
  { name: "Chalk", background: "solid", titleFont: "serif", titleColor: "#1c1917", titlePos: "top", deviceShadow: 0.5, zoom: 1.05, colors: ["#fafaf9", "#fafaf9"] },
  // Pro looks — premium backdrops, oversized devices, perspective.
  { name: "Neon", background: "neon", titleFont: "condensed", titleColor: "#f0abfc", titlePos: "bottom", deviceShadow: 1, zoom: 1.4, colors: ["#0f0524", "#1e0a3c"], pro: true },
  { name: "Cinema", background: "vignette", titleFont: "serif", titleColor: "#fafafa", titlePos: "bottom", deviceShadow: 1, zoom: 1.5, colors: ["#1c1917", "#000000"], pro: true },
  { name: "Holo", background: "mesh", titleFont: "rounded", titleColor: "#ffffff", titlePos: "top", deviceShadow: 0.9, zoom: 1.3, rotation: -8, colors: ["#312e81", "#0f172a"], pro: true },
  { name: "Tilt", background: "gradient", titleFont: "sans", titleColor: "#ffffff", titlePos: "bottom", deviceShadow: 1, zoom: 1.35, tilt3d: true, colors: ["#0ea5e9", "#0f172a"], pro: true },
];
