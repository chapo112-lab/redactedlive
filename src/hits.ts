/**
 * Offline drum separation: decode the song, split it into four filtered bands
 * (kick, snare, cymbal, guitar/mid swells) in one OfflineAudioContext render,
 * then find onsets in each band (energy flux over an adaptive threshold).
 */
export type Band = "kick" | "snare" | "cymbal" | "guitar";
export const BANDS: Band[] = ["kick", "snare", "cymbal", "guitar"];
export type HitMap = Record<Band, number[]>;
/** Per-frame sound levels (5 ms steps, 0..1) so playback never depends on a live analyser. */
export interface Features { hop: number; bass: Float32Array; mid: Float32Array; hi: Float32Array; energy: Float32Array }
export interface BeatGrid { bpm: number; offset: number; period: number; perBar: number }
export interface Analysis { hits: HitMap; /** Fast mid-band (250–1200 Hz) picks/strums for ⇄ Alternate. */ strum?: number[]; feat: Features; peaks: Float32Array; peakHop: number; duration: number; grid: BeatGrid; buffer: AudioBuffer }

export function featAt(f: Features, t: number) {
  const i = Math.max(0, Math.min(f.bass.length - 1, Math.round(t / f.hop)));
  return { bass: f.bass[i]!, mid: f.mid[i]!, hi: f.hi[i]!, energy: f.energy[i]! };
}
export const gridBeat = (g: BeatGrid, t: number) => (t - g.offset) / g.period;
export const gridTime = (g: BeatGrid, beat: number) => g.offset + beat * g.period;
/** "bar.beat" label, 1-based (bar 1 beat 1 = first downbeat). */
export function barBeat(g: BeatGrid, t: number) {
  let b = gridBeat(g, t); const near = Math.round(b); if (Math.abs(b - near) < 0.005) b = near;
  const n = Math.floor(b), frac = b - n;
  const bar = Math.floor(n / g.perBar) + 1, beat = ((n % g.perBar) + g.perBar) % g.perBar + 1;
  return frac > 0 ? `${bar}.${beat}.${Math.min(99, Math.floor(frac * 100)).toString().padStart(2, "0")}` : `${bar}.${beat}`;
}
/** Tempo + phase from kick/snare onsets (80–180 BPM). */
export function beatGrid(kick: number[], snare: number[]): BeatGrid {
  const on = [...kick.map((t) => [t, 1] as const), ...snare.map((t) => [t, 0.6] as const)];
  let best = { bpm: 120, offset: 0, score: -1 };
  if (on.length < 8) return { bpm: 120, offset: 0, period: 0.5, perBar: 4 };
  for (let bpm = 80; bpm <= 180; bpm += 0.25) {
    const p = 60 / bpm, bins = Math.max(8, Math.round(p / 0.01)), h = new Float32Array(bins);
    for (const [t, w] of on) { const k = Math.floor(((t % p) / p) * bins) % bins; h[k]! += w; h[(k + 1) % bins]! += w * 0.5; h[(k + bins - 1) % bins]! += w * 0.5; }
    let bi = 0; for (let i = 1; i < bins; i++) if (h[i]! > h[bi]!) bi = i;
    const sc = h[bi]! * (1 + 0.15 * Math.exp(-(((bpm - 120) / 40) ** 2))); // mild bias to common tempos
    if (sc > best.score) best = { bpm, offset: (bi / bins) * p, score: sc };
  }
  const period = 60 / best.bpm;
  return { bpm: best.bpm, offset: best.offset, period, perBar: 4 };
}

const HOP = 0.005; // 5 ms frames

export async function analyzeSong(file: Blob, onProgress: (p: number) => void): Promise<Analysis> {
  onProgress(0.02);
  const tmp = new OfflineAudioContext(1, 1, 44100);
  const buf = await tmp.decodeAudioData(await file.arrayBuffer());
  onProgress(0.25);
  const sr = 22050, len = Math.ceil(buf.duration * sr);
  const ctx = new OfflineAudioContext(5, len, sr);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const merge = ctx.createChannelMerger(5);
  const chain = (ch: number, ...nodes: BiquadFilterNode[]) => {
    let n: AudioNode = src; for (const f of nodes) { n.connect(f); n = f; } n.connect(merge, 0, ch);
  };
  const bq = (type: BiquadFilterType, f: number, q = 0.707) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  chain(0, bq("lowpass", 120), bq("lowpass", 120));              // kick: sub thump
  chain(1, bq("highpass", 900), bq("lowpass", 4000), bq("peaking", 2000, 1)); // snare: crack/rattle
  chain(2, bq("highpass", 8000), bq("highpass", 8000));          // hats + cymbals
  chain(3, bq("highpass", 250), bq("highpass", 250), bq("lowpass", 1200), bq("lowpass", 1200));            // guitar / mid swells
  src.connect(merge, 0, 4);                                     // full band (energy)
  merge.connect(ctx.destination);
  src.start();
  // Progress during render (suspend points are supported in Chrome and Safari).
  const marks = 8;
  for (let i = 1; i < marks; i++) {
    const t = (buf.duration * i) / marks;
    try { void ctx.suspend(t).then(() => { onProgress(0.25 + 0.6 * (i / marks)); void ctx.resume(); }); } catch { /* ok */ }
  }
  const out = await ctx.startRendering();
  onProgress(0.88);
  const hop = Math.round(HOP * sr), dtF = hop / sr; // exact frame time (avoids drift)
  const env = (ch: number, releaseS: number, attackS = 0) => {
    const d = out.getChannelData(ch), n = Math.floor(d.length / hop), e = new Float32Array(n);
    const a = Math.exp(-dtF / releaseS), at = attackS ? Math.exp(-dtF / attackS) : 0; let s = 0;
    for (let i = 0; i < n; i++) { let m = 0; for (let j = i * hop; j < (i + 1) * hop; j++) m += d[j]! * d[j]!; m = Math.sqrt(m / hop); s = m > s ? at * s + (1 - at) * m : a * s + (1 - a) * m; e[i] = s; }
    return e;
  };
  const onsets = (e: Float32Array, gapS: number, k: number, rise = 1, rel = 0.3, look = 4, minFlux = 0.12) => {
    const t: number[] = [], n = e.length, log = e.map((v) => Math.log10(1e-4 + v));
    const fl = new Float32Array(n);
    for (let i = rise; i < n; i++) fl[i] = Math.max(0, log[i]! - log[i - rise]!);
    const W = Math.round(1.0 / HOP); let sum = 0, sq = 0;
    // Gate against the band's own loud level (95th percentile), so leakage from other drums is ignored.
    const sorted = Float32Array.from(e).sort(), p95 = sorted[Math.floor(sorted.length * 0.95)] || 0, peak = sorted[sorted.length - 1] || 0;
    let last = -1e9;
    for (let i = 0; i < n; i++) {
      sum += fl[i]!; sq += fl[i]! * fl[i]!;
      if (i >= W) { sum -= fl[i - W]!; sq -= fl[i - W]! * fl[i - W]!; }
      const c = Math.min(i + 1, W), mean = sum / c, sd = Math.sqrt(Math.max(0, sq / c - mean * mean));
      const isPeak = fl[i]! >= (fl[i - 1] ?? 0) && fl[i]! >= (fl[i + 1] ?? 0);
      if (isPeak && fl[i]! > mean + k * sd && fl[i]! > minFlux && e[Math.min(n - 1, i + look)]! > Math.max(peak * 0.08, p95 * rel) && (i - last) * dtF > gapS) {
        t.push(+((i - rise * 0.5) * dtF).toFixed(3)); last = i;
      }
    }
    return t;
  };
  const map: HitMap = {
    kick: onsets(env(0, 0.06), 0.12, 1.5, 2, 0.5),
    snare: onsets(env(1, 0.05), 0.1, 1.5, 2, 0.5),
    cymbal: onsets(env(2, 0.04), 0.06, 1.5, 2, 0.4),
    // Swells: slow attack ignores drum transients; onset needs a sustained rise.
    guitar: onsets(env(3, 0.3, 0.06), 0.4, 1.2, 12, 0.5, 30, 0.06).map((t) => Math.max(0, +(t - 0.04).toFixed(3))), // attack-lag compensation
  };
  // Strums / riff picks: same guitar band, fast release so back-and-forth strokes each register.
  const strum = onsets(env(3, 0.04, 0.003), 0.12, 1.0, 2, 0.3, 3, 0.05);
  const norm = (e: Float32Array) => { const so = Float32Array.from(e).sort(), p = so[Math.floor(so.length * 0.97)] || 1e-6; return e.map((v) => Math.min(1, v / p)); };
  const feat: Features = { hop: dtF, bass: norm(env(0, 0.06)), mid: norm(env(3, 0.25)), hi: norm(env(2, 0.05)), energy: norm(env(4, 0.08)) };
  // Waveform peaks (10 ms buckets) for the timeline.
  const peakHop = 0.01, raw = buf.getChannelData(0), per = Math.round(buf.sampleRate * peakHop), np = Math.ceil(raw.length / per), peaks = new Float32Array(np);
  for (let i = 0; i < np; i++) { let m = 0; for (let j = i * per, e = Math.min(raw.length, j + per); j < e; j += 4) { const v = Math.abs(raw[j]!); if (v > m) m = v; } peaks[i] = m; }
  onProgress(1);
  return { hits: map, strum, feat, peaks, peakHop, duration: buf.duration, grid: beatGrid(map.kick, map.snare), buffer: buf };
}

/** Walks a hit list along the song clock; handles seeks and loops. */
export class HitCursor {
  private i = 0; private lastT = -1;
  constructor(public times: number[]) {}
  /** Returns true if a hit was crossed since the last call. */
  reset(t: number) { this.i = lowerBound(this.times, t); this.lastT = t; }
  /** Returns the onset times crossed since the last call. */
  step(t: number): number[] {
    // Backwards = loop/seek. Big forward jumps only reset when flagged by a real seek (reset()).
    if (t < this.lastT - 0.05) { this.reset(t); return []; }
    const hit: number[] = [];
    while (this.i < this.times.length && this.times[this.i]! <= t) { hit.push(this.times[this.i]!); this.i++; }
    this.lastT = t; return hit;
  }
}
function lowerBound(a: number[], x: number) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m]! < x) lo = m + 1; else hi = m; } return lo; }
/**
 * Beat-cycle steps for a drum: its hits, plus beat-grid beats wherever that drum is silent for
 * more than 2 beats (riff-only intros, breakdowns, solos), so pictures keep moving on the beat.
 */
export function cycleSteps(hits: number[], grid: BeatGrid, duration: number): number[] {
  const P = grid.period; if (!(P > 0)) return hits;
  const out: number[] = [], pts = [0, ...hits, duration];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    if (i > 0) out.push(a);
    if (b - a > 2 * P) { let k = Math.ceil((a + 0.75 * P - grid.offset) / P); for (let t = grid.offset + k * P; t < b - 0.75 * P; t = grid.offset + ++k * P) if (t >= 0) out.push(Math.round(t * 1000) / 1000); }
  }
  return out;
}
