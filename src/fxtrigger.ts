/**
 * Automated look / picture trigger gate.
 *
 * The song clock used to treat every detected onset as a beat, and "Hits on: All"
 * (and Any hit) stacked kick + snare + hat + guitar with no shared refractory.
 * Cymbal onsets also forced a hi-hat tick even when All was off, so a dense
 * percussion section retriggered looks many times a second and the All toggle
 * appeared to do nothing. The live mic detector already waits ~260 ms; this is
 * the same idea for the analyzed song, shared by playback and export.
 *
 * Beat / bar stay on the tempo grid (no onset fill). Manual bursts are not
 * passed through this gate. Beat-cycle off yields no automatic picture cuts.
 */
import type { BeatGrid, HitMap } from "./hits";

export type BandName = "kick" | "snare" | "cymbal" | "guitar";
export type GatedBand = BandName | "beat" | "bar";
export interface GatedHit { t: number; band: GatedBand }

/** Comfort cap when the tempo grid is a normal quarter-note pulse: under 3 hits/s. */
export const COMFORT_GAP = 0.34;
/**
 * Fastest automated gap. A 180 BPM quarter is ~0.333 s; 0.85 of that still
 * clears this floor, so a real beat is kept and 8ths/16ths are not.
 */
export const FAST_BEAT_GAP = 0.22;
/** Onsets inside this window are one musical hit. Kick wins over a leading hat. */
export const HIT_CLUSTER = 0.08;

const BANDS: BandName[] = ["kick", "snare", "cymbal", "guitar"];
const PRIORITY: Record<BandName, number> = { kick: 3, snare: 2, guitar: 1, cymbal: 0 };

const round3 = (t: number) => Math.round(t * 1000) / 1000;

/** Gap between automated onset hits. Slow songs stay under 3/s; fast songs still land each beat. */
export function watchableGap(beatPeriod?: number): number {
  if (!(beatPeriod && beatPeriod > 0.2 && beatPeriod < 1.2)) return COMFORT_GAP;
  return Math.max(FAST_BEAT_GAP, Math.min(COMFORT_GAP, beatPeriod * 0.85));
}

/**
 * Effective min gap for a picture-cut trigger.
 * Beat / bar follow the grid (the caller's gap only). Onset modes cannot go
 * faster than {@link watchableGap}, even if the slider is all the way down.
 */
export function watchableMinGap(trigger: string, requested = 0, beatPeriod?: number): number {
  const ask = Math.max(0, requested);
  if (trigger === "beat" || trigger === "bar") return ask;
  return Math.max(ask, watchableGap(beatPeriod));
}

/** Beat cycle off: no automatic cuts. On: the (already gated) cut list. */
export function autoPictureCuts<T>(beatCycle: boolean, cuts: readonly T[]): T[] {
  return beatCycle ? cuts.slice() : [];
}

/**
 * Hits-on / take value → effect mode.
 * "beat" and "bar" are the tempo grid, not bands. They must not leave the
 * merged all-hit stream running (that is why switching off Any hit did nothing
 * to look timing). An explicit single band is kept. "any" is the all-hit stream.
 */
export function hitModeAfterHitsValue(current: string, hitsValue: string): string {
  if (hitsValue === "beat" || hitsValue === "bar") {
    if (current === "all" || current === "random" || current === "any") return "kick";
    return current;
  }
  if (hitsValue === "any" || hitsValue === "all") return "all";
  if (hitsValue === "hihat" || hitsValue === "cymbal") return "cymbal";
  if (hitsValue === "snare" || hitsValue === "guitar" || hitsValue === "kick" || hitsValue === "random") return hitsValue;
  return current === "any" ? "all" : current || "kick";
}

/** True when this mode merges every band (the "hit on all things" stream). */
export function allHitsEnabled(mode: string): boolean {
  return mode === "all" || mode === "any";
}

export interface GateOpts {
  duration: number;
  grid?: BeatGrid;
  /** Override the watchable gap (tests). Beat/bar ignore this and stay on the grid. */
  gap?: number;
  /** Random mode listens to this band first, then rotates every 8 accepted hits. */
  randomStart?: BandName;
}

function gridHits(grid: BeatGrid | undefined, duration: number, bars: boolean): GatedHit[] {
  if (!grid || !(grid.period > 0)) return [];
  const out: GatedHit[] = [];
  let k = Math.ceil((0 - grid.offset) / grid.period - 1e-9);
  const per = Math.max(1, grid.perBar | 0);
  let i = 0;
  for (;;) {
    const t = grid.offset + k * grid.period;
    if (t > duration + 1e-6) break;
    if (t >= -1e-6 && (!bars || i % per === 0)) out.push({ t: round3(Math.max(0, t)), band: bars ? "bar" : "beat" });
    i++;
    k++;
    if (k > 100000) break;
  }
  return out;
}

function thinEvents(events: { t: number; band: BandName }[], gap: number): GatedHit[] {
  events.sort((a, b) => a.t - b.t || PRIORITY[b.band] - PRIORITY[a.band]);
  const out: GatedHit[] = [];
  let i = 0;
  while (i < events.length) {
    const last = out.length ? out[out.length - 1]!.t : -1e9;
    if (events[i]!.t - last < gap) { i++; continue; }
    const t0 = events[i]!.t;
    let best = events[i]!;
    let j = i + 1;
    while (j < events.length && events[j]!.t - t0 <= HIT_CLUSTER) {
      if (PRIORITY[events[j]!.band] > PRIORITY[best.band]) best = events[j]!;
      j++;
    }
    out.push({ t: round3(best.t), band: best.band });
    const limit = best.t + gap;
    while (i < events.length && events[i]!.t < limit - 1e-9) i++;
  }
  return out;
}

function collect(hits: HitMap, bands: readonly BandName[], duration: number): { t: number; band: BandName }[] {
  const events: { t: number; band: BandName }[] = [];
  for (const b of bands) for (const t of hits[b]) if (t >= -1e-9 && t <= duration + 1e-6) events.push({ t, band: b });
  return events;
}

function gateRandom(hits: HitMap, gap: number, start: BandName, duration: number): GatedHit[] {
  const events = collect(hits, BANDS, duration).sort((a, b) => a.t - b.t);
  let band: BandName = BANDS.includes(start) ? start : "kick";
  let left = 8;
  const out: GatedHit[] = [];
  let last = -1e9;
  for (const e of events) {
    if (e.band !== band) continue;
    if (e.t - last < gap) continue;
    out.push({ t: round3(e.t), band });
    last = e.t;
    if (--left <= 0) {
      band = BANDS[(BANDS.indexOf(band) + 1) % BANDS.length]!;
      left = 8;
    }
  }
  return out;
}

/**
 * Onset times that may drive looks (the `beat` flag) and, when the kept hit is
 * a cymbal, the hi-hat tick. One list for live playback and export.
 * - all / any: every band, then one hit per watchable gap (kick wins a stack)
 * - a single band: that band only — other transients are dropped
 * - random: one band at a time, same gap
 * - beat / bar: the tempo grid only, not the onset pile
 */
export function gateHitStream(hits: HitMap, mode: string, opts: GateOpts): GatedHit[] {
  if (mode === "beat" || mode === "bar") return gridHits(opts.grid, opts.duration, mode === "bar");
  const gap = opts.gap ?? watchableGap(opts.grid?.period);
  if (mode === "random") return gateRandom(hits, gap, opts.randomStart ?? "kick", opts.duration);
  const bands: BandName[] = allHitsEnabled(mode)
    ? BANDS
    : mode === "snare" ? ["snare"]
    : mode === "cymbal" || mode === "hihat" ? ["cymbal"]
    : mode === "guitar" ? ["guitar"]
    : ["kick"];
  return thinEvents(collect(hits, bands, opts.duration), gap);
}

/** Highest hit rate (1 / shortest gap) in a gated list. 0 when fewer than 2 hits. */
export function peakHitRate(hits: readonly { t: number }[]): number {
  let minGap = Infinity;
  for (let i = 1; i < hits.length; i++) minGap = Math.min(minGap, hits[i]!.t - hits[i - 1]!.t);
  return minGap > 0 && minGap < Infinity ? 1 / minGap : 0;
}
