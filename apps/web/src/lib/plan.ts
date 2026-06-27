// Feature catalog. HypeIt is fully open when self-hosted — there is no paywall,
// so every feature is always usable. The map below is kept only for the labels
// the UI still references; the gate helpers are unconditionally unlocked.

export const PRO_FEATURES = {
  multiUrl: "Compose up to 4 pages in one mockup",
  premiumLayouts: "Combined grid + multi-source layouts",
  premiumEffects: "Premium motion backdrops",
  proTemplates: "Premium device templates (neon, cinema, 3D tilt)",
  brandKit: "Save & reuse your brand colors, logo and fonts",
  customBg: "Upload a custom background image",
  removeCredit: "Hide the 'made with HypeIt' tag",
  gif: "Animated GIF export",
} as const;

export type ProFeature = keyof typeof PRO_FEATURES;

// All features unlocked — kept as functions so existing call sites are unchanged.
export const isPro = (): boolean => true;

/** Whether a feature is usable. Always true now that everything is open. */
export const canUse = (_f: ProFeature): boolean => true;
