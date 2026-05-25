// Paywall seams. No enforcement yet — flip IS_PRO to false later and gate the
// features tagged below. Phase 2 (auth + billing) reads the real plan here.

export const IS_PRO = true; // dev: everything unlocked

export const PRO_FEATURES = {
  multiUrl: "Compose up to 4 pages in one mockup",
  premiumLayouts: "Grid + hero-thumbnail multi-source layouts",
  premiumEffects: "Radial backdrop, tilt, shadow tuning",
} as const;

export type ProFeature = keyof typeof PRO_FEATURES;

/** Whether a pro-tagged feature is usable in the current plan. */
export const canUse = (_f: ProFeature): boolean => IS_PRO;
