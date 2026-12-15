import assert from "node:assert/strict";
import { test } from "node:test";
import { COVER_HIT_MULTIPLIER, coverMultiplierForRange } from "../src/cover_policy";
import { COVER_COMPLETE, COVER_MODERATE } from "../src/map_objects";

test("moderate cover eases from four tiles to the five-tile cutoff", () => {
  const moderate = (range: number) => coverMultiplierForRange(range, COVER_MODERATE);
  assert.equal(moderate(4), 0.5);
  assert.equal(moderate(5), COVER_HIT_MULTIPLIER);
  assert.ok(Math.abs(moderate(5 - 0.0001) - moderate(5)) < 0.0001);
  const reachableRanges = [4, Math.hypot(4, 1), Math.hypot(3, 3), Math.hypot(4, 2), 5];
  const values = reachableRanges.map(moderate);
  for (let i = 1; i < values.length; i++) assert.ok(values[i] < values[i - 1]);
});

test("complete cover curve and moderate cover outside the transition stay unchanged", () => {
  const complete = (range: number) => coverMultiplierForRange(range, COVER_COMPLETE);
  const moderate = (range: number) => coverMultiplierForRange(range, COVER_MODERATE);
  for (const range of [1, 2, 3, 4, 5, 6, 12]) assert.equal(moderate(range), complete(range));
  for (const nearCutoff of [4, Math.hypot(4, 2), 4.9999]) assert.equal(complete(nearCutoff), 0.5);
  assert.equal(complete(5), COVER_HIT_MULTIPLIER);
});
