// Paywall feature gates. The current plan is set from the signed-in account
// (App calls setPlan on auth change); signed-out defaults to free. Export volume
// is enforced server-side (POST /exports); these gates lock Pro-only features in
// the UI. Client locks are bypassable — the server export gate is the real one.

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

let currentPlan: "free" | "pro" = "free";

export const setPlan = (plan: "free" | "pro" | undefined) => {
  currentPlan = plan === "pro" ? "pro" : "free";
};
export const isPro = (): boolean => currentPlan === "pro";

/** Whether a Pro-tagged feature is usable in the current plan. */
export const canUse = (_f: ProFeature): boolean => currentPlan === "pro";
