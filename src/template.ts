/**
 * Live → Mosh template ("redacted.liveTemplate" v1).
 * Turns a take (event log on the song clock) into the cuts you saw: one slot per
 * picture change, with slot numbers instead of pictures, plus the looks and effects
 * with their times. redactedMosh imports it and lays out empty numbered slots at the
 * same times. Pure: no DOM, so it is unit-tested and shared by the export button.
 * Spec: docs/live-template.md
 */
import { stateAt, type Take, type LookState } from "./take";
import { barBeat, type BeatGrid } from "./hits";

export const TEMPLATE_FORMAT = "redacted.liveTemplate";
export const TEMPLATE_VERSION = 1;
export const TEMPLATE_EXT = ".rmtemplate.json";

export interface TplSlot {
  n: number; start: number; end: number; length: number; startBar: string; endBar: string; pic: number; picName?: string;
  /** "picture" (default; open for fill in Mosh) or "lyric" (pre-rendered card, see docs). */
  type?: "picture" | "lyric"; words?: string; card?: string; locked?: boolean; background?: string;
}
export interface TplLook { preset: string; name: string; start: number; end: number; startBar: string }
export interface TplEffect { type: "burst" | "freeze" | "static" | "bloom" | "cycle" | "mayhem" | "hits"; t: number; bar: string; until?: number; v?: number | string }
export interface LiveTemplate {
  format: typeof TEMPLATE_FORMAT; version: number;
  app: { name: "redactedLive"; version: string };
  createdAt: string;
  song: { name: string; duration: number; bpm: number; grid: BeatGrid };
  take: { name: string; seed: number };
  fps: number;
  pictures: { count: number; names: string[] };
  slots: TplSlot[];
  looks: TplLook[];
  effects: TplEffect[];
}

export interface CutCtx {
  duration: number;
  picCount: number;
  /** Beat times the beat cycle steps on for a hits mode. */
  beats(hits: string): number[];
  swapEvery(mayhem: number): number;
}

export const r3 = (x: number) => Math.round(x * 1000) / 1000;
function countIn(l: number[], a: number, b: number) {
  const lb = (x: number) => { let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (l[m]! <= x) lo = m + 1; else hi = m; } return lo; };
  return lb(b) - lb(a);
}
function lastPicEvent(take: Take, t: number) { let r = -1; for (const e of take.events) { if (e.t > t + 1e-9) break; if (e.type === "pic" || e.type === "hold") r = e.t; } return r; }

/** Picture index on screen at song time t (mirrors the player's beat cycle on the song clock). */
export function picAt(take: Take, t: number, ctx: CutCtx): number {
  const st: LookState = stateAt(take, t);
  const pool = st.held.length ? st.held : Array.from({ length: ctx.picCount }, (_, i) => i);
  const cycling = st.cycle && !st.bloom && pool.length > 1;
  if (!cycling) return st.held[0] ?? st.pic;
  const at = Math.max(0, lastPicEvent(take, t)), a = stateAt(take, at);
  const n = Math.floor(countIn(ctx.beats(st.hits), at, t) / ctx.swapEvery(st.mayhem));
  const i0 = Math.max(0, pool.indexOf(a.pic));
  return pool[((i0 + n) % pool.length + pool.length) % pool.length]!;
}

/** Every picture change in [0, duration): cut times and the picture after each. */
export function computeCuts(take: Take, ctx: CutCtx): { t: number; pic: number }[] {
  const cand = new Set<number>([0]);
  for (const e of take.events) if (e.t >= 0 && e.t < ctx.duration) cand.add(e.t);
  const modes = new Set<string>([take.start.hits, ...take.events.filter((e) => e.type === "hits").map((e) => String(e.v))]);
  for (const m of modes) for (const b of ctx.beats(m)) if (b >= 0 && b < ctx.duration) cand.add(b);
  const out: { t: number; pic: number }[] = [];
  for (const t of [...cand].sort((a, b) => a - b)) {
    const p = picAt(take, t, ctx);
    if (!out.length || out[out.length - 1]!.pic !== p) {
      // Keep ms precision; never two cuts in the same millisecond.
      if (out.length && r3(t) <= out[out.length - 1]!.t) { out[out.length - 1]!.pic = p; continue; }
      out.push({ t: r3(t), pic: p });
    }
  }
  // Merge neighbours that ended up showing the same picture.
  return out.filter((c, i) => i === 0 || c.pic !== out[i - 1]!.pic);
}

export function buildTemplate(o: {
  take: Take; songName: string; grid: BeatGrid; ctx: CutCtx; fps: number; appVersion: string;
  presetName(id: string): string; picNames?: string[]; now?: Date;
}): LiveTemplate {
  const { take, grid, ctx } = o, D = r3(ctx.duration), bb = (t: number) => barBeat(grid, t);
  const cuts = computeCuts(take, ctx);
  const slots: TplSlot[] = cuts.map((c, i) => {
    const end = i + 1 < cuts.length ? cuts[i + 1]!.t : D;
    const s: TplSlot = { n: i + 1, start: c.t, end, length: r3(end - c.t), startBar: bb(c.t), endBar: bb(end), pic: c.pic };
    const nm = o.picNames?.[c.pic]; if (nm) s.picName = nm;
    return s;
  });
  // Looks: spans of the same preset.
  const looks: TplLook[] = [];
  let curP = take.start.preset, from = 0;
  const pushLook = (end: number) => { if (end > from + 1e-6) looks.push({ preset: curP, name: o.presetName(curP), start: r3(from), end: r3(end), startBar: bb(from) }); };
  for (const e of take.events) if (e.type === "preset" && e.v !== curP && e.t < D) { pushLook(e.t); curP = e.v; from = e.t; }
  pushLook(D);
  // Effects: bursts are instants; on/off toggles become spans; mayhem/hits are values.
  const effects: TplEffect[] = [];
  const open: Record<string, number | null> = { freeze: take.start.freeze ? 0 : null, static: take.start.static ? 0 : null, bloom: take.start.bloom ? 0 : null };
  const close = (k: string, t: number) => { const a = open[k]; if (a != null && t > a) effects.push({ type: k as TplEffect["type"], t: r3(a), bar: bb(a), until: r3(t) }); open[k] = null; };
  for (const e of take.events) {
    if (e.t >= D) break;
    if (e.type === "burst") effects.push({ type: "burst", t: r3(e.t), bar: bb(e.t) });
    else if (e.type === "freeze" || e.type === "static" || e.type === "bloom") { if (e.v) { if (open[e.type] == null) open[e.type] = e.t; } else close(e.type, e.t); }
    else if (e.type === "mayhem") effects.push({ type: "mayhem", t: r3(e.t), bar: bb(e.t), v: Math.round(e.v * 100) / 100 });
    else if (e.type === "hits" || e.type === "cycle") effects.push({ type: e.type, t: r3(e.t), bar: bb(e.t), v: e.type === "cycle" ? (e.v ? "on" : "off") : String(e.v) });
  }
  for (const k of Object.keys(open)) close(k, D);
  effects.sort((a, b) => a.t - b.t);
  return {
    format: TEMPLATE_FORMAT, version: TEMPLATE_VERSION,
    app: { name: "redactedLive", version: o.appVersion },
    createdAt: (o.now ?? new Date()).toISOString(),
    song: { name: o.songName, duration: D, bpm: Math.round(grid.bpm * 100) / 100, grid: { bpm: grid.bpm, offset: r3(grid.offset), period: grid.period, perBar: grid.perBar } },
    take: { name: take.name, seed: take.seed },
    fps: o.fps,
    pictures: { count: ctx.picCount, names: o.picNames ?? [] },
    slots, looks, effects,
  };
}

export function templateFileName(songName: string, takeName: string) {
  const s = (x: string) => x.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "x";
  return `${s(songName)}_${s(takeName)}${TEMPLATE_EXT}`;
}
