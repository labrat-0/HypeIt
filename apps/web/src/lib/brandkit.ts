// Brand kit (Pro): persist a reusable look — brand colors, logo, title font and
// color — to localStorage so a user can apply their identity to any capture in
// one tap. Single slot for v1. All reads/writes swallow errors (private mode,
// quota) and degrade to "no kit".

import type { TitleFont } from "./mockup";

const KEY = "hype_brandkit";

export interface BrandKit {
  colors: [string, string];
  logo: string | null; // data URL
  titleFont: TitleFont;
  titleColor: string;
}

export function saveBrandKit(kit: BrandKit): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(kit));
  } catch {
    /* private mode / quota — ignore */
  }
}

export function loadBrandKit(): BrandKit | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const k = JSON.parse(raw) as BrandKit;
    if (!Array.isArray(k.colors) || k.colors.length !== 2) return null;
    return k;
  } catch {
    return null;
  }
}

export function hasBrandKit(): boolean {
  return loadBrandKit() !== null;
}
