import { BANDS, barBeat, gridBeat, gridTime, type Analysis } from "./hits";
import type { Take, Ev, Lyric } from "./take";

export interface TimelineHost {
  duration(): number; time(): number; seek(t: number): void; playing(): boolean;
  analysis(): Analysis | null; take(): Take | null; fps(): number;
  presetName(id: string): string; presetColor(id: string): string;
  changed(): void; // work area / marks changed
}
export type Snap = { t: number; kind: "beat" | "hit" | "frame" | "free" };
type Drag = { mode: "scrub" | "work-new" | "work-a" | "work-b" | "work-move" | "event" | "lyric" | "lane" | "in" | "out"; x0: number; t0: number; a0?: number; b0?: number; ev?: Ev; evT0?: number; ly?: Lyric };

const GUT = 64, H = 202;
const Y = { work: 0, ruler: 16, wave: 34, hits: 106, lyrics: 124, looks: 150, ev: 180, end: 198 };
const BAND_COL: Record<string, string> = { kick: "#ff2e88", snare: "#ffb02e", cymbal: "#3fd8ff", guitar: "#9b7bff" };

export const timecode = (t: number, fps: number) => {
  const f = Math.max(0, Math.round(t * fps)), s = Math.floor(f / fps), ff = f % fps;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}:${String(ff).padStart(2, "0")}`;
};

export class Timeline {
  base = document.createElement("canvas"); over = document.createElement("canvas");
  t0 = 0; t1 = 0; // visible range
  work: { a: number; b: number } | null = null;
  marks: { in: number | null; out: number | null } = { in: null, out: null };
  selected: Ev | null = null;
  onEventDrag: ((ev: Ev, t: number, done: boolean) => void) | null = null;
  onSelect: ((ev: Ev | null) => void) | null = null;
  selLyric: Lyric | null = null;
  /** Ctrl/Cmd-click multi-selection of lyric cards / titles (ids). */
  multi = new Set<number>();
  onMulti?: (ids: Set<number>) => void;
  onLyricDrag: ((l: Lyric, start: number, done: boolean) => void) | null = null;
  /** Shift+drag on the LYRICS lane: move every card by dt (works locked or unlocked). */
  onLaneDrag: ((dt: number, done: boolean) => void) | null = null;
  private drag: Drag | null = null; private snapShow: (Snap & { x: number; y: number }) | null = null;
  private w = 0; private dpr = 1; private dirty = true; private lastPlay = -1; private hoverX = -1;
  constructor(private host: TimelineHost, private box: HTMLElement) {
    box.append(this.base, this.over);
    new ResizeObserver(() => this.resize()).observe(box);
    this.over.addEventListener("pointerdown", (e) => this.down(e));
    this.over.addEventListener("pointermove", (e) => this.move(e));
    this.over.addEventListener("pointerup", (e) => this.up(e));
    this.over.addEventListener("pointerleave", () => { this.hoverX = -1; if (!this.drag) { this.snapShow = null; this.lastPlay = -1; } });
    this.over.addEventListener("dblclick", (e) => { if (this.yOf(e) < Y.ruler) { this.work = null; this.host.changed(); this.invalidate(); } });
    this.over.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    this.resize();
  }
  private resize() {
    const r = this.box.getBoundingClientRect(); this.dpr = devicePixelRatio || 1; this.w = Math.max(200, r.width);
    for (const c of [this.base, this.over]) { c.width = this.w * this.dpr; c.height = H * this.dpr; c.style.width = this.w + "px"; c.style.height = H + "px"; }
    this.invalidate();
  }
  fit() { const d = this.host.duration(); this.t0 = 0; this.t1 = d > 0 ? d : 60; this.invalidate(); }
  invalidate() { this.dirty = true; this.lastPlay = -1; }
  get spp() { return (this.t1 - this.t0) / Math.max(1, this.w - GUT); }
  xOf = (t: number) => GUT + (t - this.t0) / this.spp;
  tOf = (x: number) => this.t0 + (x - GUT) * this.spp;
  private yOf(e: PointerEvent | MouseEvent) { return e.offsetY; }

  /** Magnetic snap: beat > hit > frame. Alt/Option = free (still frame-exact). */
  snap(t: number, free = false): Snap {
    const fps = this.host.fps(), frame = (x: number) => Math.round(x * fps) / fps;
    const d = this.host.duration(); t = Math.max(0, d ? Math.min(d, t) : t);
    if (free) return { t: frame(t), kind: "free" };
    const tol = 9 * this.spp, an = this.host.analysis();
    if (an) {
      const g = an.grid, k = Math.round(gridBeat(g, t)), bt = gridTime(g, k);
      if (Math.abs(bt - t) <= tol && bt >= 0) return { t: bt, kind: "beat" };
      let best = -1, bd = tol;
      for (const b of BANDS) { const l = an.hits[b]; let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (l[m]! < t) lo = m + 1; else hi = m; }
        for (const i of [lo - 1, lo]) { const v = l[i]; if (v !== undefined && Math.abs(v - t) < bd) { bd = Math.abs(v - t); best = v; } } }
      if (best >= 0) return { t: best, kind: "hit" };
    }
    return { t: frame(t), kind: "frame" };
  }

  private hitTest(x: number, y: number): Drag["mode"] | { ev: Ev } | { ly: Lyric } {
    if (y < Y.ruler) {
      if (this.work) { const xa = this.xOf(this.work.a), xb = this.xOf(this.work.b);
        if (Math.abs(x - xa) < 7) return "work-a"; if (Math.abs(x - xb) < 7) return "work-b"; if (x > xa && x < xb) return "work-move"; }
      return "work-new";
    }
    for (const k of ["in", "out"] as const) { const m = this.marks[k]; if (m !== null && Math.abs(x - this.xOf(m)) < 5 && y < Y.wave + 12) return k; }
    const tk = this.host.take();
    if (tk && y >= Y.lyrics && y < Y.looks && tk.lyrics?.length && tk.lyricsLocked === false) {
      const t = this.tOf(x), l = tk.lyrics.find((q) => t >= q.start && t < q.end); if (l) return { ly: l };
    }
    if (tk && y >= Y.looks) {
      let best: Ev | null = null, bd = 7;
      for (const e of tk.events) { const dx = Math.abs(this.xOf(e.t) - x); if (dx < bd && (y >= Y.ev ? e.type !== "preset" : e.type === "preset" || e.type === "freeze")) { bd = dx; best = e; } }
      if (best) return { ev: best };
    }
    return "scrub";
  }
  private down(e: PointerEvent) {
    if (e.button !== 0 || e.offsetX < GUT) return;
    this.over.setPointerCapture(e.pointerId);
    const x = e.offsetX, t = this.tOf(x);
    if (e.shiftKey && e.offsetY >= Y.lyrics && e.offsetY < Y.looks && this.host.take()?.lyrics?.length) { this.drag = { mode: "lane", x0: x, t0: t }; return; }
    const h = this.hitTest(x, e.offsetY);
    if (typeof h === "object" && "ly" in h && (e.ctrlKey || e.metaKey)) {
      if (this.multi.has(h.ly.id)) this.multi.delete(h.ly.id); else this.multi.add(h.ly.id);
      this.onMulti?.(this.multi); this.invalidate(); return;
    }
    if (typeof h === "object" && "ly" in h) {
      this.selLyric = h.ly; if (this.selected) { this.selected = null; this.onSelect?.(null); }
      this.drag = { mode: "lyric", x0: x, t0: t, ly: h.ly, evT0: h.ly.start }; this.invalidate(); return;
    }
    if (typeof h === "object") {
      this.selLyric = null;
      this.selected = h.ev; this.onSelect?.(h.ev);
      this.drag = { mode: "event", x0: x, t0: t, ev: h.ev, evT0: h.ev.t }; this.invalidate(); return;
    }
    if (h === "scrub" && this.selLyric) { this.selLyric = null; this.invalidate(); }
    if (h === "scrub" && this.selected) { this.selected = null; this.onSelect?.(null); this.invalidate(); }
    this.drag = { mode: h, x0: x, t0: t, a0: this.work?.a, b0: this.work?.b };
    if (h === "scrub") this.apply(e);
  }
  private move(e: PointerEvent) {
    this.hoverX = e.offsetX;
    if (this.drag) this.apply(e);
    else { const h = this.hitTest(e.offsetX, e.offsetY); this.over.style.cursor = typeof h === "object" || h.startsWith("work-a") || h === "work-b" || h === "in" || h === "out" ? "ew-resize" : h === "work-move" ? "grab" : "crosshair"; this.lastPlay = -1; }
  }
  private up(e: PointerEvent) {
    if (!this.drag) return;
    const d = this.drag; this.drag = null; this.snapShow = null;
    if (d.mode === "work-new" && Math.abs(e.offsetX - d.x0) < 4) { /* click on strip: nothing */ }
    if (d.mode === "event" && d.ev) this.onEventDrag?.(d.ev, d.ev.t, true);
    if (d.mode === "lane") this.onLaneDrag?.(Math.round((this.tOf(e.offsetX) - d.t0) * this.host.fps()) / this.host.fps(), true);
    if (d.mode === "lyric" && d.ly) this.onLyricDrag?.(d.ly, d.ly.start, true);
    if (this.work && this.work.b - this.work.a < 1 / this.host.fps()) this.work = null;
    this.host.changed(); this.invalidate();
  }
  private apply(e: PointerEvent) {
    const d = this.drag!, free = e.altKey, s = this.snap(this.tOf(e.offsetX), free);
    this.snapShow = { ...s, x: this.xOf(s.t), y: e.offsetY };
    const dur = this.host.duration();
    switch (d.mode) {
      case "scrub": this.host.seek(s.t); break;
      case "work-new": { const a = this.snap(d.t0, free).t; this.work = { a: Math.min(a, s.t), b: Math.max(a, s.t) }; break; }
      case "work-a": this.work = { a: Math.min(s.t, this.work!.b), b: this.work!.b }; break;
      case "work-b": this.work = { a: this.work!.a, b: Math.max(s.t, this.work!.a) }; break;
      case "work-move": { const len = d.b0! - d.a0!; let a = this.snap(d.a0! + (this.tOf(e.offsetX) - d.t0), free).t; a = Math.max(0, Math.min(dur - len, a));
        this.work = { a, b: a + len }; this.snapShow = { ...this.snap(a, free), x: this.xOf(a), y: e.offsetY }; break; }
      case "in": this.marks.in = s.t; break;
      case "out": this.marks.out = s.t; break;
      case "lane": { this.onLaneDrag?.(Math.round((this.tOf(e.offsetX) - d.t0) * this.host.fps()) / this.host.fps(), false); this.snapShow = null; break; }
      case "lyric": { const nt = this.snap(d.evT0! + (this.tOf(e.offsetX) - d.t0), free); this.snapShow = { ...nt, x: this.xOf(nt.t), y: e.offsetY }; this.onLyricDrag?.(d.ly!, nt.t, false); break; }
      case "event": { const nt = this.snap(d.evT0! + (this.tOf(e.offsetX) - d.t0), free); this.snapShow = { ...nt, x: this.xOf(nt.t), y: e.offsetY }; this.onEventDrag?.(d.ev!, nt.t, false); break; }
    }
    this.invalidate();
  }
  private wheel(e: WheelEvent) {
    e.preventDefault();
    const dur = this.host.duration() || 60, span = this.t1 - this.t0;
    if (e.ctrlKey || e.metaKey || (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX))) {
      const k = Math.exp(e.deltaY * 0.002), at = this.tOf(e.offsetX);
      const ns = Math.max(0.5, Math.min(dur, span * k));
      this.t0 = Math.max(0, Math.min(dur - ns, at - (at - this.t0) * (ns / span))); this.t1 = this.t0 + ns;
    } else {
      const dt = (e.deltaX || e.deltaY) * this.spp; this.t0 = Math.max(0, Math.min(dur - span, this.t0 + dt)); this.t1 = this.t0 + span;
    }
    this.invalidate();
  }
  zoom(f: number) { const dur = this.host.duration() || 60, c = this.host.time(), ns = Math.max(0.5, Math.min(dur, (this.t1 - this.t0) * f)); this.t0 = Math.max(0, Math.min(dur - ns, c - ns / 2)); this.t1 = this.t0 + ns; this.invalidate(); }
  /** Keep the playhead visible while playing. */
  private follow(t: number) { const span = this.t1 - this.t0, dur = this.host.duration(); if (t > this.t1 || t < this.t0) { this.t0 = Math.max(0, Math.min(dur - span, t - span * 0.1)); this.t1 = this.t0 + span; this.dirty = true; } }

  /** Called from the render loop: ~0.1 ms unless the base layer changed. */
  tick() {
    const t = this.host.time();
    if (this.host.playing() && !this.drag) this.follow(t);
    if (this.dirty) { this.drawBase(); this.dirty = false; this.lastPlay = -1; }
    const px = Math.round(this.xOf(t) * 4);
    if (px === this.lastPlay && !this.drag) return;
    this.lastPlay = px; this.drawOver(t);
  }
  private drawBase() {
    const c = this.base.getContext("2d")!, w = this.w, an = this.host.analysis(), fps = this.host.fps();
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = "#101216"; c.fillRect(0, 0, w, H);
    c.fillStyle = "#16181d"; c.fillRect(0, Y.work, w, Y.ruler - Y.work);
    c.font = "600 10px Inter, system-ui, sans-serif"; c.textBaseline = "middle"; c.fillStyle = "#8a90a0";
    const lab = (s: string, y0: number, y1: number) => c.fillText(s, 10, (y0 + y1) / 2);
    lab("WORK", Y.work, Y.ruler); lab("TIME", Y.ruler, Y.wave); lab("SONG", Y.wave, Y.hits); lab("HITS", Y.hits, Y.lyrics); lab("LYRICS", Y.lyrics, Y.looks); lab("LOOKS", Y.looks, Y.ev); lab("MOVES", Y.ev, Y.end);
    c.save(); c.beginPath(); c.rect(GUT, 0, w - GUT, H); c.clip();
    // Ruler + beat grid
    const spp = this.spp;
    if (an) {
      const g = an.grid, k0 = Math.floor(gridBeat(g, this.t0)), k1 = Math.ceil(gridBeat(g, this.t1)), pxBeat = g.period / spp;
      const every = pxBeat > 14 ? 1 : pxBeat * 4 > 14 ? 4 : pxBeat * 16 > 14 ? 16 : 64;
      for (let k = Math.max(0, k0); k <= k1; k++) {
        const bar = k % g.perBar === 0; if (k % every && !(bar && every <= 4)) continue;
        const x = Math.round(this.xOf(gridTime(g, k))) + 0.5;
        c.strokeStyle = bar ? "#2a2f3a" : "#1c1f26"; c.beginPath(); c.moveTo(x, Y.ruler + (bar ? 4 : 10)); c.lineTo(x, Y.end); c.stroke();
        if (bar && (k / g.perBar) % Math.max(1, every / 4 | 0) === 0) { c.fillStyle = "#8a90a0"; c.fillText(String(k / g.perBar + 1), x + 3, Y.ruler + 8); }
      }
    } else {
      const step = [1, 2, 5, 10, 15, 30, 60].find((s) => s / spp > 60) ?? 120;
      for (let s = Math.floor(this.t0 / step) * step; s <= this.t1; s += step) { const x = Math.round(this.xOf(s)) + 0.5; c.strokeStyle = "#2a2f3a"; c.beginPath(); c.moveTo(x, Y.ruler + 4); c.lineTo(x, Y.end); c.stroke(); c.fillStyle = "#8a90a0"; c.fillText(timecode(s, fps).slice(0, -3), x + 3, Y.ruler + 8); }
    }
    // Waveform
    if (an) {
      const mid = (Y.wave + Y.hits) / 2, amp = (Y.hits - Y.wave) / 2 - 3; c.fillStyle = "#3a4152";
      for (let x = GUT; x < w; x++) {
        const a = Math.max(0, Math.floor(this.tOf(x) / an.peakHop)), b = Math.min(an.peaks.length, Math.max(a + 1, Math.floor(this.tOf(x + 1) / an.peakHop)));
        let m = 0; for (let i = a; i < b; i++) if (an.peaks[i]! > m) m = an.peaks[i]!;
        const hgt = Math.max(1, m * amp); c.fillRect(x, mid - hgt, 1, hgt * 2);
      }
      // Hits
      BANDS.forEach((b, bi) => { c.fillStyle = BAND_COL[b]!; const y = Y.hits + 2 + bi * 4;
        for (const t of an.hits[b]) { if (t < this.t0 || t > this.t1) continue; c.fillRect(Math.round(this.xOf(t)), y, 1.5, 3); } });
    } else { c.fillStyle = "#5a6070"; c.fillText("Load a song to see the timeline", GUT + 12, (Y.wave + Y.hits) / 2); }
    // Take: lyric cards, looks segments + moves
    const tk = this.host.take();
    if (tk?.nudges?.length) { // nudge regions: coloured bands over the SONG lane
      const NC: Record<string, string> = { hum: "#7fd7ff", vibrate: "#ff8a00", pulse: "#ff2bd6", breathe: "#5affd6", shimmer: "#c6ff3a" };
      c.save(); c.font = "700 10px Inter, system-ui, sans-serif";
      for (const n of tk.nudges) { if (n.b < this.t0 || n.a > this.t1) continue; const xa = this.xOf(n.a), xb = Math.max(xa + 3, this.xOf(n.b));
        c.globalAlpha = n.on ? 0.28 : 0.1; c.fillStyle = NC[n.fx] || "#fff"; c.fillRect(xa, Y.wave, xb - xa, Y.hits - Y.wave);
        c.globalAlpha = n.on ? 1 : 0.4; c.fillRect(xa, Y.wave, xb - xa, 3); c.fillText(`〰 ${n.fx} ${Math.round(n.amt * 100)}%`, xa + 4, Y.wave + 14); }
      c.restore();
    }
    if (tk?.lyrics?.length) {
      const lk = tk.lyricsLocked !== false, y0 = Y.lyrics + 2, hh = Y.looks - Y.lyrics - 4;
      c.save(); c.font = "700 10px Inter, system-ui, sans-serif";
      for (const l of tk.lyrics) {
        if (l.end < this.t0 || l.start > this.t1) continue;
        const x0 = this.xOf(l.start), x1 = this.xOf(l.end), bw = Math.max(1, x1 - x0 - 1);
        c.fillStyle = lk ? "#7a1a6a" : "#ff2bd6"; c.fillRect(x0 + 0.5, y0, bw, hh);
        c.strokeStyle = l === this.selLyric ? "#fff" : "#ff2bd6"; c.lineWidth = l === this.selLyric ? 2 : 1; c.strokeRect(x0 + 0.5, y0, bw, hh); c.lineWidth = 1;
        if (this.multi.has(l.id)) { c.strokeStyle = "#7fe3ff"; c.lineWidth = 2; c.strokeRect(x0 + 1.5, y0 + 1, bw - 2, hh - 2); c.lineWidth = 1; }
        if (l.fx) { c.fillStyle = "#7fe3ff"; c.fillRect(x0 + 1, y0 + hh - 3, bw - 1, 2); }
        const label = (lk ? "🔒 " : "") + l.words;
        if (bw > 14) { c.save(); c.beginPath(); c.rect(x0 + 1, y0, bw - 2, hh); c.clip(); c.fillStyle = "#fff"; c.fillText(bw > 34 ? label : lk ? "🔒" : l.words.slice(0, 2), x0 + 3, y0 + hh / 2); c.restore(); }
      }
      c.restore();
    }
    if (tk) {
      const pres = [{ t: 0, v: tk.start.preset, ev: null as Ev | null }, ...tk.events.filter((e) => e.type === "preset").map((e) => ({ t: e.t, v: e.v, ev: e }))];
      const end = this.host.duration() || this.t1;
      pres.forEach((p, i) => { const x0 = this.xOf(p.t), x1 = this.xOf(pres[i + 1]?.t ?? end);
        if (x1 < GUT || x0 > w) return;
        c.fillStyle = this.host.presetColor(p.v); c.globalAlpha = 0.85; c.fillRect(x0 + 1, Y.looks + 2, Math.max(1, x1 - x0 - 2), Y.ev - Y.looks - 4); c.globalAlpha = 1;
        if (p.ev && p.ev === this.selected) { c.strokeStyle = "#fff"; c.lineWidth = 2; c.strokeRect(x0 + 1, Y.looks + 2, Math.max(1, x1 - x0 - 2), Y.ev - Y.looks - 4); c.lineWidth = 1; }
        c.fillStyle = "#e6e8ee"; if (x1 - x0 > 40) c.fillText(this.host.presetName(p.v), Math.max(GUT, x0) + 6, (Y.looks + Y.ev) / 2); });
      // freeze spans
      let fz = tk.start.freeze ? 0 : -1;
      const fr = tk.events.filter((e) => e.type === "freeze");
      const spans: [number, number][] = []; for (const e of fr) { if (e.v && fz < 0) fz = e.t; else if (!e.v && fz >= 0) { spans.push([fz, e.t]); fz = -1; } } if (fz >= 0) spans.push([fz, end]);
      c.fillStyle = "#3fd8ff55"; for (const [a, b] of spans) c.fillRect(this.xOf(a), Y.looks + 2, this.xOf(b) - this.xOf(a), 5);
      for (const e of tk.events) {
        if (e.type === "preset" || e.t < this.t0 || e.t > this.t1) continue;
        const x = this.xOf(e.t), y = (Y.ev + Y.end) / 2;
        c.fillStyle = e.type === "burst" ? "#ff2e88" : e.type === "freeze" ? "#3fd8ff" : e.type === "pic" || e.type === "hold" ? "#e6e8ee" : "#9b7bff";
        c.beginPath(); c.moveTo(x, y - 5); c.lineTo(x + 4, y); c.lineTo(x, y + 5); c.lineTo(x - 4, y); c.fill();
        if (e === this.selected) { c.strokeStyle = "#fff"; c.lineWidth = 2; c.stroke(); c.lineWidth = 1; }
      }
    }
    // Work area
    if (this.work) {
      const xa = this.xOf(this.work.a), xb = this.xOf(this.work.b);
      c.fillStyle = "#ff2e8814"; c.fillRect(xa, Y.ruler, xb - xa, Y.end - Y.ruler);
      c.fillStyle = "#ff2e88"; c.fillRect(xa, Y.work + 3, xb - xa, Y.ruler - Y.work - 6);
      c.fillStyle = "#fff"; c.fillRect(xa - 1, Y.work + 1, 3, Y.ruler - 2); c.fillRect(xb - 2, Y.work + 1, 3, Y.ruler - 2);
    }
    // In / Out
    for (const k of ["in", "out"] as const) { const m = this.marks[k]; if (m === null) continue; const x = Math.round(this.xOf(m)) + 0.5;
      c.strokeStyle = "#ffd23f"; c.beginPath(); c.moveTo(x, Y.ruler); c.lineTo(x, Y.end); c.stroke();
      c.fillStyle = "#ffd23f"; c.fillText(k.toUpperCase(), x + (k === "in" ? 3 : -22), Y.ruler + 8); }
    if (this.marks.in !== null && this.marks.out !== null) { c.fillStyle = "#ffd23f10"; c.fillRect(this.xOf(this.marks.in), Y.ruler, this.xOf(this.marks.out) - this.xOf(this.marks.in), Y.end - Y.ruler); }
    c.restore();
    c.strokeStyle = "#262931"; c.beginPath(); for (const y of [Y.ruler, Y.wave, Y.hits, Y.lyrics, Y.looks, Y.ev]) { c.moveTo(0, y + 0.5); c.lineTo(w, y + 0.5); } c.stroke();
  }
  private drawOver(t: number) {
    const c = this.over.getContext("2d")!, an = this.host.analysis(), fps = this.host.fps();
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.clearRect(0, 0, this.w, H);
    c.save(); c.beginPath(); c.rect(GUT, 0, this.w - GUT, H); c.clip();
    const x = Math.round(this.xOf(t)) + 0.5;
    c.strokeStyle = "#3fd8ff"; c.lineWidth = 2; c.beginPath(); c.moveTo(x, Y.ruler); c.lineTo(x, Y.end); c.stroke();
    c.fillStyle = "#3fd8ff"; c.beginPath(); c.moveTo(x - 6, Y.ruler); c.lineTo(x + 6, Y.ruler); c.lineTo(x, Y.ruler + 9); c.fill();
    const s = this.snapShow;
    if (s) {
      const col = s.kind === "beat" ? "#ff2e88" : s.kind === "hit" ? "#ffb02e" : "#e6e8ee";
      c.shadowColor = col; c.shadowBlur = 12; c.strokeStyle = col; c.lineWidth = 2;
      c.beginPath(); c.moveTo(s.x, 0); c.lineTo(s.x, Y.end); c.stroke(); c.shadowBlur = 0;
      c.fillStyle = col; c.beginPath(); c.moveTo(s.x - 6, Y.wave - 1); c.lineTo(s.x + 6, Y.wave - 1); c.lineTo(s.x, Y.wave + 8); c.fill(); // snap marker
      const label = `${an ? barBeat(an.grid, s.t) + "  ·  " : ""}${timecode(s.t, fps)}  ·  ${s.kind === "free" ? "free" : "on " + s.kind}`;
      c.font = "600 11px Inter, system-ui, sans-serif"; const tw = c.measureText(label).width + 16;
      const bx = Math.min(this.w - tw - 4, Math.max(GUT, s.x + 10)), by = Math.min(Y.end - 22, Math.max(Y.wave, s.y - 28));
      c.fillStyle = "#000d"; c.strokeStyle = col; c.lineWidth = 1; c.beginPath(); c.roundRect(bx, by, tw, 20, 5); c.fill(); c.stroke();
      c.fillStyle = "#fff"; c.textBaseline = "middle"; c.fillText(label, bx + 8, by + 10);
    }
    c.restore();
  }
}
