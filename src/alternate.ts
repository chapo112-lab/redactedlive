/**
 * Alternate mode: pictures trade places on back-and-forth guitar strum / riff hits.
 * Pure (no DOM). Hits come from the offline guitar/mid band (src/hits.ts).
 *  - riffSections(): stretches where guitar onsets are dense and steady enough to be a riff.
 *  - altHits(): the hits inside the chosen ranges, optionally half-time, thinned so the
 *    picture never changes more than 2 times in any second (min gap 0.5 s, always < 3/s).
 *  - altState(): which picture(s) show at a time, for the L/R split or a set order.
 */
export type AltMode = "split" | "order";
export interface Range { a: number; b: number }
export const MIN_GAP = 0.5; // s between picture changes: ≤ 2 per second, never 3

/** Riff stretches: ≥ `rate` guitar onsets per second over a `win`-second window, at least `minLen` long. */
export function riffSections(guitar: number[], duration: number, o: { rate?: number; win?: number; minLen?: number; bridge?: number; level?: { hop: number; e: ArrayLike<number>; pct?: number } } = {}): Range[] {
  const rate = o.rate ?? 2.5, win = o.win ?? 2, minLen = o.minLen ?? 3, bridge = o.bridge ?? 1;
  const hs = [...guitar].sort((x, y) => x - y), step = 0.25, out: Range[] = [];
  // Optional loudness gate: riffs are the driven parts, so the window must be louder than the song's `pct` level.
  const lv = o.level, thr = lv ? Array.from(lv.e).sort((x, y) => x - y)[Math.floor(lv.e.length * (lv.pct ?? 0.6))] ?? 0 : 0;
  const loud = (t: number) => { if (!lv) return true; const i0 = Math.max(0, Math.floor((t - win / 2) / lv.hop)), i1 = Math.min(lv.e.length, Math.ceil((t + win / 2) / lv.hop)); let s = 0; for (let i = i0; i < i1; i++) s += lv.e[i]!; return i1 > i0 && s / (i1 - i0) > thr * 1.02; };
  let open: number | null = null, lastOn = 0;
  for (let t = 0; t <= duration; t += step) {
    let n = 0; for (const h of hs) { if (h >= t - win / 2 && h < t + win / 2) n++; }
    const on = n / win >= rate && loud(t);
    if (on) { if (open === null) open = Math.max(0, t - win / 2); lastOn = t; }
    else if (open !== null && t - lastOn > bridge) { out.push({ a: open, b: Math.min(duration, lastOn + win / 2) }); open = null; }
  }
  if (open !== null) out.push({ a: open, b: Math.min(duration, lastOn + win / 2) });
  const merged: Range[] = []; for (const r of out) { const l = merged[merged.length - 1]; if (l && r.a <= l.b + bridge) l.b = Math.max(l.b, r.b); else merged.push({ ...r }); }
  return merged.filter((r) => r.b - r.a >= minLen).map((r) => ({ a: Math.round(r.a * 1000) / 1000, b: Math.round(r.b * 1000) / 1000 }));
}

/** Hits inside the ranges; half-time keeps every other one; then hits closer than MIN_GAP are merged. */
export function altHits(guitar: number[], ranges: Range[], o: { halfTime?: boolean; minGap?: number } = {}): number[] {
  const gap = Math.max(MIN_GAP, o.minGap ?? MIN_GAP), out: number[] = [];
  for (const r of [...ranges].sort((x, y) => x.a - y.a)) {
    let inR = guitar.filter((t) => t >= r.a && t < r.b).sort((x, y) => x - y);
    if (o.halfTime) inR = inR.filter((_, i) => i % 2 === 0);
    for (const t of inR) if (!out.length || t - out[out.length - 1]! >= gap) out.push(t);
  }
  return out;
}

export interface AltView { k: number; mode: AltMode; pic: number; left: number; right: number; active: "L" | "R" | null; since: number }
/** State at time t. k = index of the latest hit (−1 before the first one in its range). */
export function altState(hits: number[], t: number, n: number, mode: AltMode): AltView {
  let lo = 0, hi = hits.length; while (lo < hi) { const m = (lo + hi) >> 1; if (hits[m]! <= t) lo = m + 1; else hi = m; }
  const k = lo - 1, since = k >= 0 ? t - hits[k]! : 1e9;
  const L = Math.max(1, Math.ceil(n / 2)), R = Math.max(1, n - L);
  if (mode === "order") return { k, mode, pic: k >= 0 ? k % n : 0, left: 0, right: 0, active: null, since };
  // Split: first half of the photos on the left, the rest on the right; each hit hands the spotlight to
  // the other side, and that side moves on to its next photo.
  const left = Math.floor(Math.max(0, k) / 2) % L, right = (L + (k >= 1 ? Math.floor((k - 1) / 2) % R : 0)) % Math.max(n, 1);
  return { k, mode, pic: k % 2 === 0 ? left : right, left, right: n > 1 ? right : 0, active: k < 0 ? null : k % 2 === 0 ? "L" : "R", since };
}
/** Most changes in any 1-second window (for tests / the status line). */
export function maxPerSecond(hits: number[]): number {
  let best = 0, j = 0; for (let i = 0; i < hits.length; i++) { while (hits[i]! - hits[j]! >= 1) j++; best = Math.max(best, i - j + 1); } return best;
}
/** Ease 0→1 over `dur` seconds (smooth, so the spotlight glides instead of flashing). */
export const ease = (since: number, dur = 0.14) => { const x = Math.min(1, Math.max(0, since / dur)); return x * x * (3 - 2 * x); };
