import { expect, test } from "bun:test";
import { pulseAt, pulseEnv, thinKicks, MAX_SCALE, MAX_GAIN } from "../src/lyricpulse";

test("peaks on the kick and is gone after 0.12 s", () => {
  const k = [1, 2];
  const on = pulseAt(k, 1, { on: true, strength: 1 });
  expect(on.scale).toBeCloseTo(1 + MAX_SCALE); expect(on.gain).toBeCloseTo(1 + MAX_GAIN);
  expect(pulseEnv(k, 1.06)).toBeGreaterThan(0); expect(pulseEnv(k, 1.13)).toBe(0); expect(pulseEnv(k, 0.5)).toBe(0);
});
test("off or strength 0 leaves cards alone", () => {
  expect(pulseAt([1], 1, { on: false, strength: 1 })).toEqual({ scale: 1, gain: 1 });
  expect(pulseAt([1], 1, { on: true, strength: 0 })).toEqual({ scale: 1, gain: 1 });
});
test("never more than 2.5 pulses per second", () => {
  const dense = Array.from({ length: 400 }, (_, i) => i * 0.05);
  const t = thinKicks(dense);
  for (let i = 1; i < t.length; i++) expect(t[i]! - t[i - 1]!).toBeGreaterThanOrEqual(0.5 - 1e-9);
  for (let s = 0; s < 19; s++) expect(t.filter((x) => x >= s && x < s + 1).length).toBeLessThanOrEqual(3);
});
