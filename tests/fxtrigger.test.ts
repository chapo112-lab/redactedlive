import { describe, expect, test } from "bun:test";
import {
  COMFORT_GAP, FAST_BEAT_GAP, allHitsEnabled, autoPictureCuts, gateHitStream, hitModeAfterHitsValue,
  peakHitRate, watchableGap, watchableMinGap,
} from "../src/fxtrigger";
import { buildPicTimes } from "../src/piccycle";
import type { BeatGrid, HitMap } from "../src/hits";

/**
 * Opening is a sparse kick pulse. When the arrangement picks up, hats and
 * strums fill every 16th. That is the Love Bizarre shape: on the beat at
 * first, then a transient pile the old clock fired one-for-one.
 */
function loveBizarreShape(dur = 8): HitMap {
  const kick: number[] = [];
  const snare: number[] = [];
  const cymbal: number[] = [];
  const guitar: number[] = [];
  for (let t = 0.5; t < dur; t += 0.5) kick.push(+t.toFixed(3));
  for (let t = 2.25; t < dur; t += 0.5) snare.push(+t.toFixed(3));
  for (let t = 2; t < dur; t += 0.06) cymbal.push(+t.toFixed(3));
  for (let t = 2; t < dur; t += 0.125) guitar.push(+t.toFixed(3));
  return { kick, snare, cymbal, guitar };
}

const grid: BeatGrid = { bpm: 120, offset: 0, period: 0.5, perBar: 4 };
const hits = loveBizarreShape();
const opts = { duration: 8, grid, gap: COMFORT_GAP };

function between(list: { t: number }[], a: number, b: number) {
  return list.filter((h) => h.t > a && h.t <= b);
}

describe("all-hits toggle", () => {
  test("leaving Any hit / beat / bar drops the merged stream", () => {
    expect(hitModeAfterHitsValue("all", "beat")).toBe("kick");
    expect(hitModeAfterHitsValue("all", "bar")).toBe("kick");
    expect(hitModeAfterHitsValue("random", "beat")).toBe("kick");
    expect(hitModeAfterHitsValue("any", "bar")).toBe("kick");
    // An explicit band the user already picked is left alone.
    expect(hitModeAfterHitsValue("snare", "beat")).toBe("snare");
    expect(hitModeAfterHitsValue("guitar", "bar")).toBe("guitar");
  });

  test("turning all-hits on and off selects the merged stream or one band", () => {
    expect(hitModeAfterHitsValue("kick", "all")).toBe("all");
    expect(hitModeAfterHitsValue("kick", "any")).toBe("all");
    expect(hitModeAfterHitsValue("all", "kick")).toBe("kick");
    expect(hitModeAfterHitsValue("all", "snare")).toBe("snare");
    expect(hitModeAfterHitsValue("all", "hihat")).toBe("cymbal");
    expect(hitModeAfterHitsValue("all", "random")).toBe("random");
    expect(allHitsEnabled("all")).toBe(true);
    expect(allHitsEnabled("any")).toBe(true);
    expect(allHitsEnabled("kick")).toBe(false);
    expect(allHitsEnabled("cymbal")).toBe(false);
  });

  test("kick mode ignores the hat/strum pile; all mode may use them but not stacked", () => {
    const kick = gateHitStream(hits, "kick", opts);
    const all = gateHitStream(hits, "all", opts);
    for (const h of kick) expect(h.band).toBe("kick");
    // Every musical kick in the opening survives (0.5s apart, above the comfort gap).
    for (const k of hits.kick.filter((t) => t <= 2)) expect(kick.map((h) => h.t)).toContain(k);
    const pickup = between(all, 2, 8);
    expect(pickup.length).toBeGreaterThan(between(kick, 2, 8).length);
    expect(pickup.some((h) => h.band !== "kick")).toBe(true);
    // A hat a few ms ahead of a kick must not also fire.
    const stacked = gateHitStream(
      { kick: [1], snare: [1.02], cymbal: [0.98, 1.04], guitar: [] },
      "all",
      { duration: 2, gap: COMFORT_GAP },
    );
    expect(stacked.filter((h) => h.t < 1.2)).toEqual([{ t: 1, band: "kick" }]);
    // Kick mode drops that leading hat; all mode keeps a later lone hat.
    const lone = { kick: [0, 0.5], snare: [] as number[], cymbal: [0.04, 0.4, 0.7], guitar: [] as number[] };
    const asKick = gateHitStream(lone, "kick", { duration: 2, gap: COMFORT_GAP });
    const asAll = gateHitStream(lone, "all", { duration: 2, gap: COMFORT_GAP });
    expect(asKick.map((h) => h.t)).toEqual([0, 0.5]);
    expect(asKick.some((h) => h.band === "cymbal")).toBe(false);
    expect(asAll).toContainEqual({ t: 0.4, band: "cymbal" });
  });

  test("random stays on one band — hats do not sneak in while it is on kick", () => {
    const rnd = gateHitStream(hits, "random", { ...opts, randomStart: "kick" });
    expect(rnd.slice(0, 8).every((h) => h.band === "kick")).toBe(true);
    expect(rnd.slice(0, 8).some((h) => h.band === "cymbal")).toBe(false);
  });
});

describe("beat cycle toggle", () => {
  test("off suppresses automatic cuts even when the onset list is dense", () => {
    const cuts = buildPicTimes(
      { hits, grid, duration: 8 },
      "any",
      { sensitivity: 1, minGap: watchableMinGap("any", 0.08, grid.period) },
    );
    expect(cuts.length).toBeGreaterThan(4);
    expect(autoPictureCuts(false, cuts)).toEqual([]);
    expect(autoPictureCuts(true, cuts)).toEqual(cuts);
  });

  test("on still follows the beat grid, not the hat fill", () => {
    const beats = buildPicTimes(
      { hits, grid, duration: 8 },
      "beat",
      { minGap: watchableMinGap("beat", 0.05, grid.period) },
    );
    expect(beats[0]).toBe(0);
    expect(beats[1]).toBe(0.5);
    expect(autoPictureCuts(true, beats).length).toBe(beats.length);
    expect(beats.every((t) => Math.abs(t / grid.period - Math.round(t / grid.period)) < 1e-6)).toBe(true);
  });
});

describe("dense onset rate", () => {
  test("opening stays on the kick pulse; the busy section cannot run away", () => {
    const all = gateHitStream(hits, "all", opts);
    const kick = gateHitStream(hits, "kick", opts);
    const openingAll = between(all, 0, 2).map((h) => h.t);
    const openingKick = between(kick, 0, 2).map((h) => h.t);
    expect(openingAll).toEqual(openingKick);
    expect(openingKick).toEqual([0.5, 1, 1.5, 2]);

    const rawHats = hits.cymbal.length / 6; // ~16/s over the 6 s pile
    expect(rawHats).toBeGreaterThan(12);
    expect(peakHitRate(between(all, 2, 8))).toBeLessThanOrEqual(1 / COMFORT_GAP + 0.02);
    expect(peakHitRate(between(kick, 2, 8))).toBeLessThanOrEqual(2.01);
    expect(peakHitRate(all)).toBeLessThan(3);
    // Hi-hat ticks are cymbal hits that survived the gate. Kick mode has none,
    // which is what makes "Hits on: Kick" actually stop the hat strobe.
    expect(kick.some((h) => h.band === "cymbal")).toBe(false);
  });

  test("a 16th-note roll stays under the comfort cap for every single band", () => {
    const roll: number[] = [];
    for (let t = 0; t < 4; t += 0.05) roll.push(+t.toFixed(3));
    const map: HitMap = { kick: roll, snare: roll, cymbal: roll, guitar: roll };
    for (const mode of ["kick", "snare", "cymbal", "guitar", "all"] as const) {
      const gated = gateHitStream(map, mode, { duration: 4, gap: COMFORT_GAP });
      expect(peakHitRate(gated)).toBeLessThan(3);
      expect(gated.length).toBeGreaterThan(4);
      expect(gated.length).toBeLessThan(roll.length / 2);
      if (mode !== "all") expect(gated.every((h) => h.band === mode)).toBe(true);
    }
  });

  test("fast tempo still keeps every quarter-note beat; 16ths do not", () => {
    const fast: BeatGrid = { bpm: 180, offset: 0, period: 1 / 3, perBar: 4 };
    expect(watchableGap(fast.period)).toBeGreaterThanOrEqual(FAST_BEAT_GAP);
    expect(watchableGap(fast.period)).toBeLessThan(fast.period);
    expect(watchableGap(0.5)).toBe(COMFORT_GAP);
    const sixteenths: number[] = [];
    for (let t = 0; t < 4; t += fast.period / 4) sixteenths.push(+t.toFixed(3));
    const quarters: number[] = [];
    for (let t = 0; t < 4; t += fast.period) quarters.push(+t.toFixed(3));
    const gated = gateHitStream(
      { kick: quarters, snare: [], cymbal: sixteenths, guitar: [] },
      "kick",
      { duration: 4, grid: fast },
    );
    expect(gated.map((h) => h.t)).toEqual(quarters.map((t) => Math.round(t * 1000) / 1000));
    const beats = gateHitStream(
      { kick: [], snare: [], cymbal: sixteenths, guitar: [] },
      "beat",
      { duration: 4, grid: fast },
    );
    expect(beats.length).toBeGreaterThanOrEqual(quarters.length);
    expect(beats.every((h) => h.band === "beat")).toBe(true);
    for (let i = 1; i < beats.length; i++) expect(beats[i]!.t - beats[i - 1]!.t).toBeCloseTo(fast.period, 2);
    // Picture cuts on "any" use the watchable floor, so the slider at 0.02 cannot strobe.
    const pic = buildPicTimes(
      { hits: { kick: quarters, snare: [], cymbal: sixteenths, guitar: [] }, grid: fast, duration: 4 },
      "any",
      { sensitivity: 1, minGap: watchableMinGap("any", 0.02, fast.period) },
    );
    expect(peakHitRate(pic.map((t) => ({ t })))).toBeLessThan(1 / FAST_BEAT_GAP + 0.05);
    expect(watchableMinGap("beat", 0.05, fast.period)).toBe(0.05);
  });
});
