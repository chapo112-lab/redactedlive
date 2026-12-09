import type { Take } from "../take";
import { ease } from "../alternate";
import { clamp, hash01 } from "./hash";
import { LAYER_COUNT } from "./settings";

export type LaneId = `L${number}` | "lyrics" | "fx" | "nudges";
export type NudgeFx = "hum" | "vibrate" | "pulse" | "breathe" | "shimmer";
export type BlendMode = "normal" | "add" | "screen" | "multiply" | "difference";
export type LumaKey = "off" | "black" | "white";
export type LayerMode = "picture" | "bloom" | "alternate" | "words";
export type XStyle = "fade" | "cut" | "glitch";
export type Pattern = "series" | "big-small" | "corners" | "diagonal";
export type GapMode = "random" | "hold-word";
export type Spot = "full" | "tl" | "tr" | "bl" | "br" | "c";

export interface TlBlock {
  id: number;
  lane: LaneId;
  t: number;
  dur: number;
  label: string;
  clipId?: string;
  words?: string;
  nudge?: NudgeFx;
  amt?: number;
  fxId?: string;
  card?: string;
  fromClassic?: boolean;
}

export interface LayerState {
  on: boolean;
  fx: boolean;
  fade: number;
  blend: BlendMode;
  luma: LumaKey;
  side: "A" | "B" | "both";
  mode: LayerMode;
}

export function defaultLayers(n = LAYER_COUNT): LayerState[] {
  return Array.from({ length: n }, (_, i) => ({
    on: i === 0,
    fx: i === 0,
    fade: 1,
    blend: "normal" as const,
    luma: "off" as const,
    side: (i < Math.ceil(n / 2) ? "A" : "B") as "A" | "B",
    mode: "picture" as const,
  }));
}

export function laneIds(layerCount: number): LaneId[] {
  const lanes: LaneId[] = [];
  for (let i = 0; i < layerCount; i++) lanes.push(`L${i + 1}` as LaneId);
  lanes.push("lyrics", "fx", "nudges");
  return lanes;
}

export function laneLabel(id: LaneId): string {
  if (id === "lyrics") return "Lyrics";
  if (id === "fx") return "FX";
  if (id === "nudges") return "Nudges";
  return "Layer " + id.slice(1);
}

export class BlockIndex {
  byLane = new Map<string, TlBlock[]>();
  rebuild(blocks: readonly TlBlock[]) {
    this.byLane.clear();
    for (const b of blocks) {
      const a = this.byLane.get(b.lane);
      if (a) a.push(b); else this.byLane.set(b.lane, [b]);
    }
    for (const a of this.byLane.values()) a.sort((x, y) => x.t - y.t || x.id - y.id);
  }
  /** Block covering t, or null. Binary search, then a short walk. */
  at(lane: string, t: number): TlBlock | null {
    const a = this.byLane.get(lane);
    if (!a || !a.length) return null;
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m]!.t <= t + 1e-9) lo = m + 1; else hi = m; }
    for (let i = lo - 1; i >= 0 && t - a[i]!.t < 600; i--) {
      const b = a[i]!;
      if (t >= b.t - 1e-9 && t < b.t + b.dur - 1e-9) return b;
      if (b.t + b.dur < t - 1e-9) break;
    }
    return null;
  }
  /** Only blocks that overlap the visible range. */
  inView(lane: string, t0: number, t1: number): TlBlock[] {
    const a = this.byLane.get(lane);
    if (!a || !a.length) return [];
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m]!.t < t0) lo = m + 1; else hi = m; }
    const out: TlBlock[] = [];
    for (let i = Math.max(0, lo - 1); i < a.length; i++) {
      const b = a[i]!;
      if (b.t > t1) break;
      if (b.t + b.dur >= t0) out.push(b);
    }
    return out;
  }
}

export interface HistAction { label: string; undo: () => void; redo: () => void }
export class UndoStack {
  private undoS: HistAction[] = [];
  private redoS: HistAction[] = [];
  push(a: HistAction) { this.undoS.push(a); this.redoS.length = 0; }
  undo(): boolean { const a = this.undoS.pop(); if (!a) return false; a.undo(); this.redoS.push(a); return true; }
  redo(): boolean { const a = this.redoS.pop(); if (!a) return false; a.redo(); this.undoS.push(a); return true; }
  get canUndo() { return this.undoS.length > 0; }
  get canRedo() { return this.redoS.length > 0; }
}

let blockSeq = 1;
export const newBlockId = () => blockSeq++;
export function seedBlockIds(blocks: readonly TlBlock[]) {
  for (const b of blocks) blockSeq = Math.max(blockSeq, b.id + 1);
}

export interface GapResult { clipId: string | null; word: string | null; kind: "clip" | "random" | "word" | "color" }

/** Empty gaps never return a title card. Random pick is stable for half a second so scrubbing doesn't flicker. */
export function gapFill(o: { covered: boolean; clipIds: readonly string[]; lastWord: string | null; mode: GapMode; t: number }): GapResult {
  if (o.covered) return { clipId: null, word: o.lastWord, kind: "clip" };
  if (o.mode === "hold-word" && o.lastWord) return { clipId: null, word: o.lastWord, kind: "word" };
  if (o.clipIds.length) {
    const bucket = Math.floor(Math.max(0, o.t) * 2);
    const id = o.clipIds[Math.floor(hash01(bucket + 11) * o.clipIds.length)]!;
    return { clipId: id, word: o.lastWord, kind: "random" };
  }
  if (o.lastWord) return { clipId: null, word: o.lastWord, kind: "word" };
  return { clipId: null, word: null, kind: "color" };
}

export function patternPlace(pattern: Pattern, step: number, count: number): { index: number; spot: Spot } {
  const n = Math.max(1, count);
  const index = ((step % n) + n) % n;
  if (pattern === "series") return { index, spot: "full" };
  if (pattern === "big-small") {
    const spots: Spot[] = ["full", "c", "tl", "br"];
    return { index, spot: spots[step % spots.length]! };
  }
  if (pattern === "corners") {
    const spots: Spot[] = ["tl", "tr", "br", "bl"];
    return { index, spot: spots[((step % 4) + 4) % 4]! };
  }
  const spots: Spot[] = ["tl", "c", "br", "tr", "bl"];
  return { index, spot: spots[((step % spots.length) + spots.length) % spots.length]! };
}

export function doubleLyricSpot(beat: number): Spot {
  const corners: Spot[] = ["tl", "tr", "bl", "br", "c"];
  return corners[((beat % corners.length) + corners.length) % corners.length]!;
}

/** A/B mix. CUT is an instant picture change with no white frame. */
export function sideGain(side: "A" | "B" | "both", x: number, style: XStyle): number {
  if (side === "both") return 1;
  const xf = clamp(x, 0, 1);
  if (style === "cut") {
    const showA = xf < 0.5;
    return side === "A" ? (showA ? 1 : 0) : (showA ? 0 : 1);
  }
  return side === "A" ? 1 - xf : xf;
}

export function glitchSwapAmount(style: XStyle, x: number, t: number, energy = 0.5): number {
  if (style !== "glitch") return 0;
  const mid = 1 - Math.abs(clamp(x, 0, 1) * 2 - 1);
  const bucket = Math.floor(t / 0.7);
  if (hash01(bucket + 9) < 0.4) return Math.min(0.08, mid * 0.1);
  return Math.min(0.35, mid * (0.25 + 0.4 * clamp(energy, 0, 1)));
}

export function bounceX(hits: readonly number[], t: number, glide = 0.14): number {
  if (!hits.length) return 0;
  let lo = 0, hi = hits.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (hits[m]! <= t) lo = m + 1; else hi = m; }
  const i = lo - 1;
  if (i < 0) return 0;
  const target = i % 2 === 0 ? 1 : 0;
  const from = target === 1 ? 0 : 1;
  const k = ease(t - hits[i]!, glide);
  return from + (target - from) * k;
}

export function tapBpm(times: readonly number[]): number | null {
  if (times.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < times.length; i++) gaps.push(times[i]! - times[i - 1]!);
  gaps.sort((a, b) => a - b);
  const med = gaps[gaps.length >> 1]!;
  if (!(med > 0.05)) return null;
  let bpm = 60 / med;
  while (bpm < 70) bpm *= 2;
  while (bpm > 200) bpm /= 2;
  return Math.round(bpm);
}

export function nextBeatTime(offset: number, period: number, t: number): number {
  if (!(period > 0)) return t;
  const k = Math.ceil((t - offset) / period - 1e-6);
  return offset + Math.max(0, k) * period;
}

export function beatLight(offset: number, period: number, t: number): number {
  if (!(period > 0)) return 0;
  const b = Math.floor((t - offset) / period);
  return ((b % 4) + 4) % 4;
}

export function wrapTime(t: number, loop: { a: number; b: number } | null, on: boolean): number {
  if (!on || !loop || !(loop.b > loop.a)) return t;
  const d = loop.b - loop.a;
  if (t < loop.a) return t;
  return loop.a + (((t - loop.a) % d) + d) % d;
}

export interface LightLanes { kick: string | null; snare: string | null; bass: string | null; guitar: string | null; vocals: string | null; calm: string | null }
export function emptyLight(): LightLanes {
  return { kick: null, snare: null, bass: null, guitar: null, vocals: null, calm: null };
}

export function bakeLightShow(events: readonly { band: keyof LightLanes; t: number }[], lanes: LightLanes, dur: number): TlBlock[] {
  const out: TlBlock[] = [];
  const sorted = [...events].filter((e) => e.t >= 0 && e.t < dur && lanes[e.band]).sort((a, b) => a.t - b.t);
  let last = -1;
  for (const e of sorted) {
    if (e.t - last < 0.2) continue;
    last = e.t;
    const end = Math.min(dur, e.t + 0.5);
    out.push({ id: newBlockId(), lane: "L1", t: e.t, dur: Math.max(0.12, end - e.t), label: e.band, clipId: lanes[e.band]! });
  }
  return out;
}

export function seriesOrder<T extends { name: string }>(items: readonly T[]): T[] {
  const num = (n: string) => { const m = /(\d+)/.exec(n); return m ? parseInt(m[1]!, 10) : Number.POSITIVE_INFINITY; };
  return items.map((it, i) => ({ it, i, n: num(it.name) })).sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.it);
}

/** Checkpoints so a long take replays at most `every` moves. */
export interface PerfMove { t: number; layer: number; clip: number }
export interface Checkpoint { index: number; clips: Int16Array }

export function makePerfMoves(layers: number, moves: number, pics: number, dur: number): PerfMove[] {
  const out: PerfMove[] = [];
  for (let i = 0; i < moves; i++) out.push({ t: (i / moves) * dur, layer: i % layers, clip: (i * 17) % pics });
  return out;
}

export function buildCheckpoints(moves: readonly PerfMove[], layers: number, every = 64): Checkpoint[] {
  const cps: Checkpoint[] = [];
  const clips = new Int16Array(layers).fill(-1);
  cps.push({ index: 0, clips: clips.slice() });
  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i]!;
    if (mv.layer >= 0 && mv.layer < layers) clips[mv.layer] = mv.clip;
    if ((i + 1) % every === 0) cps.push({ index: i + 1, clips: clips.slice() });
  }
  return cps;
}

export function clipsAt(moves: readonly PerfMove[], t: number, cps: readonly Checkpoint[], layers: number): Int16Array {
  let lo = 0, hi = cps.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    const idx = cps[m]!.index;
    if (idx === 0 || moves[idx - 1]!.t <= t + 1e-9) lo = m; else hi = m - 1;
  }
  const cp = cps[lo]!;
  const clips = cp.clips.slice();
  for (let i = cp.index; i < moves.length && moves[i]!.t <= t + 1e-9; i++) {
    const mv = moves[i]!;
    if (mv.layer >= 0 && mv.layer < layers) clips[mv.layer] = mv.clip;
  }
  return clips;
}

export interface WaveLevel { step: number; min: Float32Array; max: Float32Array }

export function buildPyramid(peaks: Float32Array, peakHop: number): WaveLevel[] {
  const levels: WaveLevel[] = [];
  let min = peaks.slice(), max = peaks.slice(), step = peakHop;
  levels.push({ step, min, max });
  while (min.length > 4) {
    const n = Math.ceil(min.length / 2);
    const mn = new Float32Array(n), mx = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = i * 2, b = Math.min(min.length - 1, a + 1);
      mn[i] = Math.min(min[a]!, min[b]!);
      mx[i] = Math.max(max[a]!, max[b]!);
    }
    min = mn; max = mx; step *= 2;
    levels.push({ step, min, max });
    if (levels.length > 16) break;
  }
  return levels;
}

export function columnPeaks(levels: readonly WaveLevel[], t0: number, t1: number, columns: number): { min: number; max: number }[] {
  if (!levels.length || columns <= 0) return [];
  const span = Math.max(1e-6, t1 - t0);
  const want = span / columns;
  let lv = levels[0]!;
  for (const L of levels) { if (L.step <= want * 1.5) lv = L; else break; }
  const out: { min: number; max: number }[] = [];
  for (let c = 0; c < columns; c++) {
    const a = t0 + (c / columns) * span;
    const b = a + span / columns;
    let i0 = Math.max(0, Math.floor(a / lv.step));
    let i1 = Math.min(lv.max.length - 1, Math.ceil(b / lv.step));
    if (i1 < i0) i1 = i0;
    let mn = 1, mx = 0;
    const cap = i0 + 8;
    for (let i = i0; i <= i1 && i <= cap; i++) { mn = Math.min(mn, lv.min[i]!); mx = Math.max(mx, lv.max[i]!); }
    out.push({ min: mn, max: mx });
  }
  return out;
}

export function blocksFromTake(take: Take): TlBlock[] {
  const blocks: TlBlock[] = [];
  const pics = take.events.filter((e) => e.type === "pic" || e.type === "hold");
  for (let i = 0; i < pics.length; i++) {
    const e = pics[i]!, t2 = pics[i + 1]?.t ?? e.t + 2;
    blocks.push({ id: newBlockId(), lane: "L1", t: e.t, dur: Math.max(0.1, t2 - e.t), label: "Picture " + String(e.v), clipId: "classic-pic-" + String(Array.isArray(e.v) ? e.v[0] : e.v), fromClassic: true });
  }
  const presets = take.events.filter((e) => e.type === "preset");
  for (let i = 0; i < presets.length; i++) {
    const e = presets[i]!, t2 = presets[i + 1]?.t ?? e.t + 2;
    blocks.push({ id: newBlockId(), lane: "fx", t: e.t, dur: Math.max(0.1, t2 - e.t), label: String(e.v), fxId: String(e.v), fromClassic: true });
  }
  for (const n of take.nudges ?? []) {
    if (!n.on) continue;
    blocks.push({ id: newBlockId(), lane: "nudges", t: n.a, dur: Math.max(0.1, n.b - n.a), label: n.fx, nudge: n.fx, amt: n.amt, fromClassic: true });
  }
  for (const l of take.lyrics ?? []) {
    blocks.push({ id: newBlockId(), lane: "lyrics", t: l.start, dur: Math.max(0.1, l.end - l.start), label: l.words, words: l.words, card: l.card, fromClassic: true });
  }
  return blocks;
}

export function takesFromBackup(entries: readonly (readonly [string, string])[]): Take[] {
  const out: Take[] = [];
  for (const [k, v] of entries) {
    if (!k.startsWith("redactedlive.takes.")) continue;
    try {
      const arr = JSON.parse(v) as Take[];
      if (Array.isArray(arr)) for (const t of arr) if (t && Array.isArray(t.events)) out.push(t);
    } catch { /* skip bad */ }
  }
  return out;
}

export function replaceClassicBlocks(existing: readonly TlBlock[], imported: readonly TlBlock[]): TlBlock[] {
  return [...existing.filter((b) => !b.fromClassic), ...imported];
}

export interface LoopFile { format: "redacted.nextLoop"; a: number; b: number; blocks: TlBlock[] }

export function loopTemplate(blocks: readonly TlBlock[], a: number, b: number): LoopFile {
  const inside = blocks.filter((x) => x.t < b && x.t + x.dur > a).map((x) => ({ ...x, t: Math.max(0, x.t - a), dur: x.dur }));
  return { format: "redacted.nextLoop", a: 0, b: Math.max(0.1, b - a), blocks: inside };
}

export function shiftLoop(file: LoopFile, at: number): TlBlock[] {
  return file.blocks.map((b) => ({ ...b, id: newBlockId(), t: b.t + at, fromClassic: false }));
}

export function spotOffset(spot: Spot, w: number, h: number): { x: number; y: number; s: number } {
  const s = spot === "full" ? 1 : 0.42;
  const x = spot === "tr" || spot === "br" ? w * (1 - s) : spot === "c" ? w * (1 - s) / 2 : 0;
  const y = spot === "bl" || spot === "br" ? h * (1 - s) : spot === "c" ? h * (1 - s) / 2 : 0;
  return { x, y, s };
}
