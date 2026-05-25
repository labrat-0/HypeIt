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
}

export const PRESETS: Preset[] = [
  { name: "Clean", background: "gradient", titleFont: "sans", titleColor: "#fafafa", titlePos: "top", deviceShadow: 0.8, zoom: 1 },
  { name: "Mono", background: "solid", titleFont: "mono", titleColor: "#fafafa", titlePos: "top", deviceShadow: 0.5, zoom: 1.05 },
  { name: "Spotlight", background: "radial", titleFont: "serif", titleColor: "#ffffff", titlePos: "bottom", deviceShadow: 1, zoom: 0.95 },
  { name: "Punch", background: "gradient", titleFont: "condensed", titleColor: "#ffffff", titlePos: "top", deviceShadow: 1, zoom: 1.1, colors: ["#111827", "#000000"] },
  { name: "Soft", background: "radial", titleFont: "rounded", titleColor: "#f8fafc", titlePos: "bottom", deviceShadow: 0.6, zoom: 0.9, colors: ["#475569", "#0f172a"] },
  { name: "Launch", background: "burst", titleFont: "condensed", titleColor: "#ffffff", titlePos: "top", deviceShadow: 1, zoom: 1.05, colors: ["#ef4444", "#111827"] },
  { name: "Grid", background: "grid", titleFont: "mono", titleColor: "#e5e7eb", titlePos: "top", deviceShadow: 0.75, zoom: 0.95, colors: ["#0f172a", "#020617"] },
  { name: "Glass", background: "glass", titleFont: "sans", titleColor: "#ffffff", titlePos: "bottom", deviceShadow: 0.9, zoom: 0.9, colors: ["#0891b2", "#111827"] },
  { name: "PH", background: "solid", titleFont: "sans", titleColor: "#ffffff", titlePos: "top", deviceShadow: 0.8, zoom: 1, colors: ["#da552f", "#1f130f"] },
  { name: "Insta", background: "radial", titleFont: "rounded", titleColor: "#ffffff", titlePos: "bottom", deviceShadow: 0.9, zoom: 0.92, colors: ["#d62976", "#4f5bd5"] },
];
