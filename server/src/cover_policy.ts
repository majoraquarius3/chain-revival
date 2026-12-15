/** Server-authoritative cover hit curve. */
import { COVER_MODERATE } from "./map_objects";

export const COVER_HIT_MULTIPLIER = 0.005;
export const COVER_RANGE_LIMIT = 5;
export const COVER_NEAR_FLOOR = 0.5;
export const OBJECT_COVER_STRENGTH = 1.0;

export function coverMultiplierForRange(combatRange: number, coverType: number): number {
  const limit = Math.max(COVER_RANGE_LIMIT, 1);
  const r = Math.max(combatRange, 1);
  let mult: number;
  if (r >= limit) {
    mult = COVER_HIT_MULTIPLIER;
  } else {
    mult = ((COVER_HIT_MULTIPLIER - 1.0) * (r - 1.0)) / limit + 1.0;
    mult = Math.max(mult, COVER_NEAR_FLOOR);
    // Ease only moderate cover through the last tile before the legacy
    // cutoff. Preserve 1–4 tile behavior, long-range and complete cover.
    if (coverType === COVER_MODERATE && r > limit - 1) {
      const t = r - (limit - 1);
      const blend = t * t * (3 - 2 * t);
      mult += (COVER_HIT_MULTIPLIER - mult) * blend;
    }
  }
  return clamp(mult * OBJECT_COVER_STRENGTH, 0, 1);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}
