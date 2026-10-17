/**
 * A take is a log of performance events on the song clock (not video), so it can be
 * scrubbed instantly, re-rendered exactly, and edited after the fact.
 */
export type EvType = "preset" | "pic" | "hold" | "burst" | "freeze" | "static" | "mayhem" | "cycle" | "bloom" | "hits";
export interface Ev { id: number; t: number; type: EvType; v: any }
export interface LookState { preset: string; pic: number; held: number[]; freeze: boolean; static: boolean; mayhem: number; cycle: boolean; bloom: boolean; hits: string }
/** A lyric card from a template: shown full-frame over the look from start to end. */
export interface Lyric { id: number; start: number; end: number; words: string; card: string; background?: string; n?: number }
export interface Take { version: 1; name: string; song: string; seed: number; start: LookState; events: Ev[];
  /** Locked lyric cards (from Import Template). Recording never touches these. */
  lyrics?: Lyric[]; lyricsLocked?: boolean }
/** Lyric on screen at t (lyrics sorted by start). */
export function lyricAt(l: Lyric[] | undefined, t: number): Lyric | null {
  if (!l || !l.length) return null;
  let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (l[m]!.start <= t + 1e-9) lo = m + 1; else hi = m; }
  const c = l[lo - 1]; return c && t < c.end - 1e-9 ? c : null;
}

let nextId = 1;
export const newId = () => nextId++;
export const sortEvents = (e: Ev[]) => e.sort((a, b) => a.t - b.t || a.id - b.id);

/** Look state at song time t: start state + every event at or before t (bursts are instant, not state). */
export function stateAt(take: Take, t: number): LookState {
  const s: LookState = { ...take.start, held: [...take.start.held] };
  for (const e of take.events) {
    if (e.t > t + 1e-9) break;
    switch (e.type) {
      case "preset": s.preset = e.v; break;
      case "pic": s.pic = e.v; s.held = []; break;
      case "hold": s.held = [...e.v]; if (e.v.length) s.pic = e.v[0]; break;
      case "freeze": s.freeze = e.v; break;
      case "static": s.static = e.v; break;
      case "mayhem": s.mayhem = e.v; break;
      case "cycle": s.cycle = e.v; break;
      case "bloom": s.bloom = e.v; break;
      case "hits": s.hits = e.v; break;
    }
  }
  return s;
}
/** Time of the last event of these types at or before t (or -1). */
export function lastEventT(take: Take, t: number, types: EvType[]): number {
  let r = -1; for (const e of take.events) { if (e.t > t + 1e-9) break; if (types.includes(e.type)) r = e.t; } return r;
}
/** Punch-in: keep events before `from`, drop the ones in [from, to), add the new ones. */
export function punch(take: Take, from: number, to: number, recorded: Ev[]): Ev[] {
  return sortEvents([...take.events.filter((e) => e.t < from || e.t >= to), ...recorded]);
}

const key = (song: string) => "redactedlive.takes." + song;
export function loadTakes(song: string): Take[] {
  try { const l = JSON.parse(localStorage.getItem(key(song)) || "[]") as Take[]; for (const t of l) { for (const e of t.events) nextId = Math.max(nextId, e.id + 1); for (const y of t.lyrics ?? []) nextId = Math.max(nextId, y.id + 1); } return l; } catch { return []; }
}
export function saveTakes(song: string, takes: Take[]) { try { localStorage.setItem(key(song), JSON.stringify(takes)); } catch { /* full */ } }
