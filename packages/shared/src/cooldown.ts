/**
 * Cooldown between campaigns, by how the contact has behaved (docs/CAMPAIGN-QUALITY.md, gap 1):
 * the people who respond may be messaged often; the people who never open anything are rested.
 * `days` is the minimum gap since our last message; `per30` the most sends in any 30 days.
 */
export const COOLDOWN_TIERS = {
  /** Read or replied to us in the last 30 days. */
  engaged: { days: 3, per30: 8 },
  /** Delivered at some point, but never read. */
  delivered: { days: 10, per30: 4 },
  /** Never delivered, or no sign of life in 90 days. */
  cold: { days: 30, per30: 2 },
} as const;
export type CooldownTier = keyof typeof COOLDOWN_TIERS;
/** How far back "read or replied" counts as engagement. */
export const COOLDOWN_ENGAGED_WINDOW_DAYS = 30;
