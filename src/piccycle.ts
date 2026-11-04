/**
 * Picture-cycle trigger times from song analysis.
 *
 * Kick / Snare / Hi-hat / Any hit → real onset times (no metronome fill).
 * Every beat / Every bar → the beat grid only.
 *
 * Sensitivity (0..1) keeps the strongest hits; minGap enforces a floor between cuts.
 * Hit modes swap on every kept onset (every=1). Grid modes may still thin with mayhem.
 */
import type { Analysis, BeatGrid, Features, HitMap } from "./hits";
import { gridTime } from "./hits";

export const PIC_TRIGGERS = ["kick", "snare", "hihat", "any", "beat", "bar"] as const;
export type PicTrigger = (typeof PIC_TRIGGERS)[number];

export const PIC_TRIGGER_LABEL: Record<PicTrigger, string> = {
  kick: "Kick",
  snare: "Snare",
  hihat: "Hi-hat",
  any: "Any hit",
  beat: "Every beat",
  bar: "Every bar",
};

export function isPicTrigger(s: string): s is PicTrigger {
  return (PIC_TRIGGERS as readonly string[]).includes(s);
}

/** Map older "Hits on" / take values onto a picture trigger. */
export function picTriggerFromHits(hits: string): PicTrigger {
  if (hits === "cymbal") return "hihat";
  if (hits === "all" || hits === "random") return "any";
  if (hits === "guitar") return "any";
  if (isPicTrigger(hits)) return hits;
  return "kick";
}

/** Reverse map for take.hits storage (cymbal = hi-hat). */
export function hitsFromPicTrigger(t: PicTrigger): string {
  if (t === "hihat") return "cymbal";
  if (t === "any") return "all";
  return t;
}

export interface PicCycleOpts {
  /** 0 = only the strongest ~15%; 1 = keep every onset. Default 0.85. */
  sensitivity?: number;
  /** Minimum seconds between picture cuts. Default 0.08. */
  minGap?: number;
}

function gridBeats(g: BeatGrid, duration: number): number[] {
  const out: number[] = [];
  if (!(g.period > 0)) return out;
  let k = Math.ceil((0 - g.offset) / g.period);
  for (;;) {
    const t = gridTime(g, k);
    if (t > duration + 1e-6) break;
    if (t >= 0) out.push(Math.round(t * 1000) / 1000);
    k++;
  }
  return out;
}

function barBeats(g: BeatGrid, duration: number): number[] {
  const per = Math.max(1, g.perBar | 0);
  return gridBeats(g, duration).filter((_, i) => i % per === 0);
}

function scoreAt(feat: Features | undefined, band: "bass" | "mid" | "hi" | "energy", t: number): number {
  if (!feat) return 1;
  const i = Math.max(0, Math.min(feat.bass.length - 1, Math.round(t / feat.hop)));
  if (band === "bass") return feat.bass[i] ?? 0;
  if (band === "mid") return feat.mid[i] ?? 0;
  if (band === "hi") return feat.hi[i] ?? 0;
  return feat.energy[i] ?? 0;
}

/** Keep the strongest fraction of hits (sensitivity), then enforce minGap preferring louder ones. */
export function filterHits(times: number[], scores: number[], sensitivity: number, minGap: number): number[] {
  if (!times.length) return [];
  const sens = Math.max(0, Math.min(1, sensitivity));
  const paired = times.map((t, i) => ({ t, s: scores[i] ?? 0 })).sort((a, b) => b.s - a.s || a.t - b.t);
  // Keep top fraction: sens=1 → all; sens=0 → top ~15%.
  const keepN = Math.max(1, Math.ceil(paired.length * (0.15 + 0.85 * sens)));
  const kept = paired.slice(0, keepN).sort((a, b) => a.t - b.t);
  const out: number[] = [];
  for (const h of kept) {
    const last = out[out.length - 1];
    if (last !== undefined && h.t - last < minGap) {
      // Prefer the louder of the two when they collide.
      const prevScore = scores[times.indexOf(last)] ?? 0;
      if (h.s > prevScore) out[out.length - 1] = h.t;
      continue;
    }
    out.push(h.t);
  }
  return out;
}

function rawBand(hits: HitMap, mode: "kick" | "snare" | "hihat" | "any"): number[] {
  if (mode === "kick") return hits.kick.slice();
  if (mode === "snare") return hits.snare.slice();
  if (mode === "hihat") return hits.cymbal.slice();
  const all = [...hits.kick, ...hits.snare, ...hits.cymbal, ...hits.guitar].sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of all) if (!out.length || t - out[out.length - 1]! > 0.02) out.push(t);
  return out;
}

function bandFor(mode: "kick" | "snare" | "hihat" | "any"): "bass" | "mid" | "hi" | "energy" {
  if (mode === "kick") return "bass";
  if (mode === "snare") return "mid";
  if (mode === "hihat") return "hi";
  return "energy";
}

/**
 * Picture-cut times for a song. Hit modes use detected onsets only (no grid fill).
 * Grid modes use the tempo grid.
 */
export function buildPicTimes(
  an: Pick<Analysis, "hits" | "grid" | "duration"> & { feat?: Features },
  mode: PicTrigger,
  opts: PicCycleOpts = {},
): number[] {
  const minGap = opts.minGap ?? 0.08;
  const sensitivity = opts.sensitivity ?? 0.85;
  if (mode === "beat") return enforceGap(gridBeats(an.grid, an.duration), minGap);
  if (mode === "bar") return enforceGap(barBeats(an.grid, an.duration), Math.max(minGap, an.grid.period * 0.5));
  const times = rawBand(an.hits, mode);
  const band = bandFor(mode);
  const scores = times.map((t) => scoreAt(an.feat, band, t));
  return filterHits(times, scores, sensitivity, minGap);
}

function enforceGap(times: number[], minGap: number): number[] {
  const out: number[] = [];
  for (const t of times) {
    if (!out.length || t - out[out.length - 1]! >= minGap) out.push(t);
  }
  return out;
}

/** How many picture advances happen between song times a→b on the given trigger list. */
export function picStepsBetween(triggers: number[], a: number, b: number, every = 1): number {
  if (every < 1 || triggers.length < 1 || b <= a) return 0;
  let n = 0;
  for (const t of triggers) if (t > a && t <= b) n++;
  return Math.floor(n / every);
}

/** Hit-based modes always cut on every kept onset. Grid modes may thin with mayhem. */
export function picSwapEvery(mode: PicTrigger, mayhem: number): number {
  if (mode === "beat" || mode === "bar") {
    if (mayhem < 0.2) return 8;
    if (mayhem < 0.5) return 4;
    if (mayhem < 0.8) return 2;
    return 1;
  }
  // Kick / snare / hi-hat / any: one cut per kept hit. Calm mayhem can skip every other.
  if (mayhem < 0.2) return 2;
  return 1;
}

/** Nearest trigger at or before t (binary search). */
export function lastTriggerAt(triggers: number[], t: number): number {
  let lo = 0, hi = triggers.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (triggers[m]! <= t) lo = m + 1;
    else hi = m;
  }
  return lo - 1;
}

/** Align swap timestamps to onsets: each swap must land within `tol` of some onset. */
export function swapsAlignToOnsets(swaps: number[], onsets: number[], tol = 0.04): boolean {
  if (!swaps.length) return false;
  for (const s of swaps) {
    let ok = false;
    for (const o of onsets) if (Math.abs(s - o) <= tol) { ok = true; break; }
    if (!ok) return false;
  }
  return true;
}

/** True when swap spacing is a near-constant interval (metronome), not irregular hits. */
export function looksLikeFixedInterval(swaps: number[], tol = 0.03): boolean {
  if (swaps.length < 4) return false;
  const gaps: number[] = [];
  for (let i = 1; i < swaps.length; i++) gaps.push(swaps[i]! - swaps[i - 1]!);
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  if (!(mean > 0.05)) return false;
  let varSum = 0;
  for (const g of gaps) varSum += (g - mean) ** 2;
  return Math.sqrt(varSum / gaps.length) < tol;
}
