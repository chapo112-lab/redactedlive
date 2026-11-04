import { migrateIds } from "./presets/singles";
/**
 * Live → Mosh template ("redacted.liveTemplate" v1).
 * Turns a take (event log on the song clock) into the cuts you saw: one slot per
 * picture change, with slot numbers instead of pictures, plus the looks and effects
 * with their times. redactedMosh imports it and lays out empty numbered slots at the
 * same times. Pure: no DOM, so it is unit-tested and shared by the export button.
 * Spec: docs/live-template.md
 */
import { stateAt, newId, sortEvents, type Take, type LookState, type Lyric, type Ev } from "./take";
import { barBeat, type BeatGrid } from "./hits";

export const TEMPLATE_FORMAT = "redacted.liveTemplate";
export const TEMPLATE_VERSION = 1;
export const TEMPLATE_EXT = ".rmtemplate.json";

export interface TplSlot {
  n: number; start: number; end: number; length: number; startBar: string; endBar: string; pic: number; picName?: string;
  /** "picture" (default; open for fill in Mosh) or "lyric" (pre-rendered card, see docs). */
  type?: "picture" | "lyric"; words?: string; card?: string; locked?: boolean; background?: string;
  /** Send to Mosh only: the original media file inside the project zip. */
  media?: string;
  /** v0.22 toggles: stable id, toggle group, and on/off (absent = on). */
  id?: string; group?: string; enabled?: boolean;
}
export interface TplLook { preset: string; name: string; start: number; end: number; startBar: string; id?: string; group?: string; enabled?: boolean }
export interface TplEffect { type: "burst" | "freeze" | "static" | "bloom" | "cycle" | "mayhem" | "hits"; t: number; bar: string; until?: number; v?: number | string; id?: string; group?: string; enabled?: boolean }
/** A template-level toggle group (v0.22). "grade" may swap media names: on ↔ off substrings. */
export interface TplToggle { label: string; enabled: boolean; on?: string; off?: string }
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
  /** Optional onset envelope of the song (100 Hz, base64 bytes) so another render can be auto-aligned. */
  align?: { rate: number; env: string };
  /** v0.22: toggle groups, all on by default; older apps ignore this. */
  toggles?: Record<string, TplToggle | string>;
}

export interface CutCtx {
  duration: number;
  picCount: number;
  /** Beat / hit times the picture cycle steps on for a hits / pic-on mode. */
  beats(hits: string): number[];
  /** How many triggers per picture cut. Optional hits mode lets kick/snare use every=1. */
  swapEvery(mayhem: number, hits?: string): number;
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
  const n = Math.floor(countIn(ctx.beats(st.hits), at, t) / ctx.swapEvery(st.mayhem, st.hits));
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
  presetName(id: string): string; picNames?: string[]; now?: Date; alignEnv?: string;
}): LiveTemplate {
  const { take, grid, ctx } = o, D = r3(ctx.duration), bb = (t: number) => barBeat(grid, t);
  const cuts = computeCuts(take, ctx);
  const picSlots: TplSlot[] = cuts.map((c, i) => {
    const end = i + 1 < cuts.length ? cuts[i + 1]!.t : D;
    const s: TplSlot = { n: i + 1, start: c.t, end, length: r3(end - c.t), startBar: bb(c.t), endBar: bb(end), pic: c.pic };
    const nm = o.picNames?.[c.pic]; if (nm) s.picName = nm;
    return s;
  });
  const slots = overlayLyrics(picSlots, take.lyrics ?? [], take.lyricsLocked !== false, bb);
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
    ...(o.alignEnv ? { align: { rate: 100, env: o.alignEnv } } : {}),
  };
}

export function templateFileName(songName: string, takeName: string) {
  const s = (x: string) => x.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "x";
  return `${s(songName)}_${s(takeName)}${TEMPLATE_EXT}`;
}

/** Cut picture slots around lyric spans and insert the lyric slots (still contiguous, renumbered). */
export function overlayLyrics(pic: TplSlot[], lyrics: Lyric[], locked: boolean, bb: (t: number) => string): TplSlot[] {
  if (!lyrics.length) return pic;
  const L = [...lyrics].sort((a, b) => a.start - b.start);
  const out: TplSlot[] = [];
  for (const s of pic) {
    let segs: [number, number][] = [[s.start, s.end]];
    for (const l of L) segs = segs.flatMap(([a, b]) => (l.end <= a || l.start >= b ? [[a, b]] : [[a, Math.max(a, l.start)], [Math.min(b, l.end), b]]).filter(([x, y]) => y - x > 0.0005) as [number, number][]);
    for (const [a, b] of segs) out.push({ ...s, start: r3(a), end: r3(b) });
  }
  for (const l of L) {
    const sl: TplSlot = { n: 0, start: r3(l.start), end: r3(l.end), length: 0, startBar: "", endBar: "", pic: -1, type: "lyric", words: l.words, card: l.card, locked };
    if (l.background) sl.background = l.background;
    out.push(sl);
  }
  out.sort((a, b) => a.start - b.start);
  return out.map((s, i) => ({ ...s, n: i + 1, length: r3(s.end - s.start), startBar: bb(s.start), endBar: bb(s.end) }));
}

export interface ImportResult { take: Take; warnings: string[]; lyricCount: number; slotCount: number }
/** Parse + validate a template file's JSON. Throws a readable error. */
export function parseTemplate(text: string): LiveTemplate {
  let t: any; try { t = JSON.parse(text); } catch { throw new Error("That template file isn't valid JSON."); }
  if (!t || t.format !== TEMPLATE_FORMAT) throw new Error("Not a redactedLive template (format should be " + TEMPLATE_FORMAT + ").");
  if (Math.floor(+t.version) > TEMPLATE_VERSION) throw new Error(`Template version ${t.version} is newer than this app understands. Update redactedLive.`);
  if (!Array.isArray(t.slots)) throw new Error("Template has no slots.");
  t.looks ??= []; t.effects ??= [];
  return t as LiveTemplate;
}
const norm = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[^a-z0-9]+/g, "");
/** Song mismatch warnings (empty when the template fits the loaded song). */
export function songWarnings(tpl: LiveTemplate, songName: string, duration: number): string[] {
  const w: string[] = [];
  if (songName && tpl.song?.name && norm(tpl.song.name) !== norm(songName)) w.push(`The template is for "${tpl.song.name}" but the loaded song is "${songName}".`);
  if (duration > 0 && tpl.song?.duration && Math.abs(tpl.song.duration - duration) > 1) w.push(`Song length differs: template ${tpl.song.duration.toFixed(1)} s, loaded ${duration.toFixed(1)} s.`);
  return w;
}
/**
 * Template → take. Looks become preset events, effects become their toggles, picture
 * slots with a picture number become picture cuts (beat cycle off so cuts land exactly),
 * lyric slots become locked lyric cards.
 */
export function templateToTake(tpl: LiveTemplate, o: { song: string; name: string; picCount: number; base: LookState }): Take {
  tpl = JSON.parse(migrateIds(JSON.stringify(tpl))) as LiveTemplate; // removed looks map to their replacement
  const ev: Ev[] = [], add = (t: number, type: Ev["type"], v: any) => ev.push({ id: newId(), t, type, v });
  const looks = [...tpl.looks].sort((a, b) => a.start - b.start);
  const start: LookState = { ...o.base, held: [], freeze: false, static: false, bloom: false };
  if (looks[0]) start.preset = looks[0].preset;
  looks.forEach((l, i) => { if (i > 0 || l.start > 0.0005) add(l.start, "preset", l.preset); });
  const picSlots = tpl.slots.filter((s) => (s.type ?? "picture") === "picture" && s.pic >= 0);
  const exactCuts = picSlots.length > 0 && o.picCount > 0;
  if (exactCuts) { start.cycle = false; start.pic = picSlots[0]!.pic % o.picCount; for (const s of picSlots) add(s.start, "pic", s.pic % o.picCount); }
  else if (o.picCount > 0) {
    // Open slots: seeded random pictures (same every import), beat cycle keeps them moving.
    start.cycle = true; let r = ((tpl.take?.seed ?? 1) * 2654435761) >>> 0;
    const rnd = () => { r = (r * 1664525 + 1013904223) >>> 0; return r / 4294967296; };
    const open = tpl.slots.filter((s) => (s.type ?? "picture") === "picture");
    start.pic = Math.floor(rnd() * o.picCount);
    for (const s of open) add(s.start, "pic", Math.floor(rnd() * o.picCount));
  }
  for (const e of tpl.effects) {
    if (e.type === "burst") add(e.t, "burst", 1);
    else if (e.type === "freeze" || e.type === "static" || e.type === "bloom") { add(e.t, e.type, true); if (e.until != null) add(e.until, e.type, false); }
    else if (e.type === "mayhem") add(e.t, "mayhem", +(e.v ?? 0.45));
    else if (e.type === "hits") add(e.t, "hits", String(e.v));
    else if (e.type === "cycle" && !exactCuts) add(e.t, "cycle", e.v === "on" || e.v === true as any);
  }
  const lyrics: Lyric[] = tpl.slots.filter((s) => s.type === "lyric" && s.card).map((s) => {
    const l: Lyric = { id: newId(), start: s.start, end: s.end, words: s.words ?? "", card: s.card!, n: s.n };
    if (s.background) l.background = s.background; return l;
  }).sort((a, b) => a.start - b.start);
  const locked = tpl.slots.some((s) => s.type === "lyric") ? tpl.slots.filter((s) => s.type === "lyric").every((s) => s.locked !== false) : true;
  const tk: Take = { version: 1, name: o.name, song: o.song, seed: tpl.take?.seed ?? 1, start, events: sortEvents(ev), lyrics, lyricsLocked: locked };
  if (tpl.align?.env && (tpl.align.rate ?? 100) === 100) tk.align = tpl.align.env;
  return tk;
}
/** Card file key: the base name, so "cards/001-x.png" matches "001-x.png" from any folder. */
export const cardKey = (p: string) => p.split(/[\\/]/).pop()!.toLowerCase();
/** 9:16 partner of a card name: 001-x.png → 001-x_9x16.png */
export const card916 = (p: string) => cardKey(p).replace(/(\.[a-z0-9]+)$/, "_9x16$1");

// ---- Toggles (v0.22): everything on by default, any group or single item can be switched off ----
export type ToggleItem = { key: string; label: string; group: string; enabled: boolean };
/** Group a slot / look / effect belongs to (explicit `group`, else a sensible default). */
export function groupOf(kind: "slot" | "look" | "effect", x: TplSlot | TplLook | TplEffect): string {
  if (x.group) return x.group;
  if (kind === "look") return "looks";
  if (kind === "effect") return (x as TplEffect).type === "burst" ? "bursts" : "settings";
  return (x as TplSlot).type === "lyric" ? "words" : "base";
}
const itemKey = (kind: string, x: { id?: string }, i: number) => x.id ?? `${kind}-${i}`;
/** True when the template carries any toggle info worth showing a checklist for. */
export function hasToggles(t: LiveTemplate): boolean {
  return !!t.toggles || [...t.slots, ...t.looks, ...t.effects].some((x) => x.id != null || x.enabled != null);
}
/** Groups (with labels and defaults) and every item, for the import checklist. */
export function toggleList(t: LiveTemplate): { groups: ToggleItem[]; items: ToggleItem[] } {
  const items: ToggleItem[] = [];
  t.slots.forEach((s, i) => items.push({ key: itemKey("slot", s, i), group: groupOf("slot", s), enabled: s.enabled !== false, label: `${s.start.toFixed(2)}s ${s.type === "lyric" ? (s.words ?? "card") : (s.picName ?? "picture " + s.pic)}` }));
  t.looks.forEach((l, i) => items.push({ key: itemKey("look", l, i), group: groupOf("look", l), enabled: l.enabled !== false, label: `${l.start.toFixed(1)}–${l.end.toFixed(1)}s ${l.name}` }));
  t.effects.forEach((e, i) => items.push({ key: itemKey("effect", e, i), group: groupOf("effect", e), enabled: e.enabled !== false, label: `${e.t.toFixed(2)}s ${e.type}${e.v != null ? " " + e.v : ""}` }));
  const tg = Object.entries(t.toggles ?? {}).filter(([, v]) => typeof v === "object") as [string, TplToggle][];
  const names = new Set<string>([...tg.map(([k]) => k), ...items.map((x) => x.group)]);
  const groups = [...names].map((k) => { const g = tg.find(([n]) => n === k)?.[1]; return { key: k, group: k, label: g?.label ?? k, enabled: g ? g.enabled !== false : true }; });
  return { groups, items };
}
/**
 * Apply on/off choices: drops disabled items (item `enabled:false`, its group off, or listed in
 * `off`), and for a group with on/off substrings (the grade) swaps media names when it is off.
 * `off` holds group keys and item keys; `on` re-enables keys that the file had switched off.
 */
export function applyToggles(t: LiveTemplate, off: Set<string> = new Set(), on: Set<string> = new Set()): LiveTemplate {
  const tg = (t.toggles ?? {}) as Record<string, TplToggle | string>;
  const grpOn = (g: string) => { if (off.has(g)) return false; if (on.has(g)) return true; const v = tg[g]; return typeof v === "object" ? v.enabled !== false : true; };
  const live = (kind: "slot" | "look" | "effect", x: TplSlot | TplLook | TplEffect, i: number) => {
    const k = itemKey(kind, x, i);
    if (off.has(k)) return false;
    if (x.enabled === false && !on.has(k)) return false;
    return grpOn(groupOf(kind, x));
  };
  let slots = t.slots.filter((s, i) => live("slot", s, i));
  for (const [g, v] of Object.entries(tg)) {
    if (typeof v !== "object" || !v.on || !v.off || grpOn(g)) continue;
    const sw = (x?: string) => (x ? x.split(v.on!).join(v.off!) : x);
    slots = slots.map((s) => ({ ...s, ...(s.picName ? { picName: sw(s.picName) } : {}), ...(s.media ? { media: sw(s.media) } : {}) }));
  }
  const pics = { ...t.pictures, names: t.pictures.names.map((n) => { let r = n; for (const [g, v] of Object.entries(tg)) if (typeof v === "object" && v.on && v.off && !grpOn(g)) r = r.split(v.on).join(v.off); return r; }) };
  return { ...t, pictures: pics, slots, looks: t.looks.filter((l, i) => live("look", l, i)), effects: t.effects.filter((e, i) => live("effect", e, i)) };
}
