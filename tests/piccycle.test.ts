import { describe, expect, test } from "bun:test";
import {
  buildPicTimes, filterHits, picSwapEvery, picTriggerFromHits, hitsFromPicTrigger,
  swapsAlignToOnsets, looksLikeFixedInterval, picStepsBetween, PIC_TRIGGERS,
} from "../src/piccycle";
import type { HitMap, BeatGrid, Features } from "../src/hits";

const grid: BeatGrid = { bpm: 120, offset: 0.0, period: 0.5, perBar: 4 };

/** Irregular kick pattern (not a fixed interval). */
const kicks = [0.5, 1.0, 1.5, 2.25, 2.75, 3.5, 4.0, 4.5, 5.1, 5.6, 6.5, 7.0];
const snares = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0];
const hats = [0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75];
const hits: HitMap = { kick: kicks, snare: snares, cymbal: hats, guitar: [] };

function featStub(dur = 8): Features {
  const hop = 0.005, n = Math.ceil(dur / hop);
  const bass = new Float32Array(n), mid = new Float32Array(n), hi = new Float32Array(n), energy = new Float32Array(n);
  for (const t of kicks) { const i = Math.round(t / hop); if (i < n) bass[i] = 1; }
  for (const t of snares) { const i = Math.round(t / hop); if (i < n) mid[i] = 0.9; }
  for (const t of hats) { const i = Math.round(t / hop); if (i < n) hi[i] = 0.8; }
  for (let i = 0; i < n; i++) energy[i] = Math.max(bass[i]!, mid[i]!, hi[i]!);
  return { hop, bass, mid, hi, energy };
}

const an = { hits, grid, duration: 8, feat: featStub() };

describe("piccycle triggers", () => {
  test("kick mode uses raw onsets — no metronome fill between sparse kicks", () => {
    const t = buildPicTimes(an, "kick", { sensitivity: 1, minGap: 0.05 });
    // Every kick kept; no grid inserts at 0.0, 3.0, etc.
    for (const k of kicks) expect(t).toContain(k);
    expect(t.filter((x) => x > 6.5 && x < 7.0)).toEqual([]); // gap between 6.5 and 7.0 has no fill
    expect(looksLikeFixedInterval(t, 0.02)).toBe(false);
  });

  test("snare / hihat / any pick the right bands", () => {
    expect(buildPicTimes(an, "snare", { sensitivity: 1, minGap: 0.05 })).toEqual(snares);
    const hh = buildPicTimes(an, "hihat", { sensitivity: 1, minGap: 0.05 });
    for (const h of hats) expect(hh).toContain(h);
    const any = buildPicTimes(an, "any", { sensitivity: 1, minGap: 0.05 });
    expect(any.length).toBeGreaterThan(kicks.length);
  });

  test("every beat / bar follow the grid", () => {
    const beats = buildPicTimes(an, "beat", { minGap: 0.05 });
    expect(beats[0]).toBe(0);
    expect(beats[1]).toBe(0.5);
    expect(looksLikeFixedInterval(beats.slice(0, 8), 0.01)).toBe(true);
    const bars = buildPicTimes(an, "bar", { minGap: 0.05 });
    expect(bars[0]).toBe(0);
    expect(bars[1]).toBe(2.0); // 4 beats * 0.5
  });

  test("sensitivity drops weak hits; minGap merges close ones", () => {
    const times = [1, 1.05, 2, 3, 4];
    const scores = [0.2, 0.9, 0.5, 0.5, 0.5];
    const kept = filterHits(times, scores, 1, 0.08);
    expect(kept).toContain(1.05); // louder of the pair
    expect(kept).not.toContain(1);
    const few = filterHits(times, scores, 0, 0.08);
    expect(few.length).toBeLessThanOrEqual(2);
  });

  test("hit modes swap every onset; grid modes still thin with calm mayhem", () => {
    expect(picSwapEvery("kick", 0.45)).toBe(1);
    expect(picSwapEvery("snare", 0.9)).toBe(1);
    expect(picSwapEvery("kick", 0.1)).toBe(2);
    expect(picSwapEvery("beat", 0.45)).toBe(4);
    expect(picSwapEvery("bar", 0.9)).toBe(1);
  });

  test("swaps on kicks align to onsets and are not a fixed interval", () => {
    const triggers = buildPicTimes(an, "kick", { sensitivity: 1, minGap: 0.05 });
    const every = picSwapEvery("kick", 0.45);
    const swaps: number[] = [];
    let prev = -1, steps = 0;
    for (const t of triggers) {
      steps++;
      if (steps % every === 0) {
        const idx = Math.floor(steps / every) - 1;
        if (idx !== prev) { swaps.push(t); prev = idx; }
      }
    }
    // Simpler: every trigger is a swap when every=1
    const cutTimes = triggers.filter((_, i) => (i + 1) % every === 0);
    expect(swapsAlignToOnsets(cutTimes, kicks, 0.001)).toBe(true);
    expect(looksLikeFixedInterval(cutTimes, 0.02)).toBe(false);
    expect(picStepsBetween(triggers, 0, 2.0, 1)).toBe(triggers.filter((t) => t > 0 && t <= 2).length);
  });

  test("legacy hits strings map onto pic triggers", () => {
    expect(picTriggerFromHits("cymbal")).toBe("hihat");
    expect(picTriggerFromHits("all")).toBe("any");
    expect(hitsFromPicTrigger("hihat")).toBe("cymbal");
    expect(PIC_TRIGGERS).toContain("kick");
  });
});
