import { laneLabel, type BlockIndex, type LaneId, type TlBlock } from "./edit";
import type { WaveLevel } from "./edit";
import { columnPeaks } from "./edit";

export interface TimelineHost {
  duration(): number;
  time(): number;
  seek(t: number): void;
  lanes(): LaneId[];
  index(): BlockIndex;
  wave(): WaveLevel[] | null;
  hits(): { t: number; color: string }[];
  fps(): number;
  onChange(): void;
  addNudge(a: number, b: number, fx: "hum" | "vibrate" | "pulse"): void;
  moveBlock(id: number, t: number, done: boolean, orig: number): void;
  select(id: number | null): void;
}

const GUT = 78;

/** Canvas timeline. The picture layer redraws only when something changes. The playhead is a second canvas. */
export class TimelineView {
  readonly base: HTMLCanvasElement;
  readonly over: HTMLCanvasElement;
  t0 = 0;
  t1 = 60;
  compact = false;
  nudge: "hum" | "vibrate" | "pulse" = "hum";
  private w = 10;
  private h = 200;
  private dpr = 1;
  private dirty = true;
  private drag: { kind: "scrub" | "block" | "nudge"; id?: number; x0: number; t0: number; orig?: number } | null = null;
  private ro: ResizeObserver;

  constructor(private host: TimelineHost, box: HTMLElement) {
    this.base = document.createElement("canvas");
    this.over = document.createElement("canvas");
    this.base.className = "tl-base";
    this.over.className = "tl-over";
    box.append(this.base, this.over);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(box);
    this.over.addEventListener("pointerdown", (e) => this.down(e));
    this.over.addEventListener("pointermove", (e) => this.move(e));
    window.addEventListener("pointerup", (e) => this.up(e));
    this.over.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
    this.resize();
  }

  invalidate() { this.dirty = true; }
  fit() { this.t0 = 0; this.t1 = Math.max(1, this.host.duration() || 60); this.invalidate(); }
  private spp() { return (this.t1 - this.t0) / Math.max(1, this.w - GUT); }
  xOf(t: number) { return GUT + (t - this.t0) / this.spp(); }
  tOf(x: number) { return Math.max(0, Math.min(this.host.duration() || this.t1, this.t0 + (x - GUT) * this.spp())); }

  resize() {
    const r = this.over.parentElement?.getBoundingClientRect();
    const dpr = Math.min(1.25, devicePixelRatio || 1);
    const w = Math.max(200, Math.floor(r?.width || 600));
    const lanes = this.host.lanes().length;
    const h = this.compact ? 56 : 36 + 64 + lanes * 26;
    if (w === this.w && h === this.h && this.base.width > 0 && dpr === this.dpr) return;
    this.dpr = dpr;
    this.w = w;
    this.h = h;
    for (const c of [this.base, this.over]) {
      c.width = Math.floor(this.w * this.dpr);
      c.height = Math.floor(this.h * this.dpr);
      c.style.width = this.w + "px";
      c.style.height = this.h + "px";
    }
    this.invalidate();
  }

  paint() {
    if (!this.dirty) { this.paintHead(); return; }
    this.dirty = false;
    const ctx = this.base.getContext("2d")!;
    const d = this.dpr;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.fillStyle = "#141824";
    ctx.fillRect(0, 0, this.w, this.h);
    const lanes = this.host.lanes();
    const idx = this.host.index();
    if (!this.compact) this.paintWave(ctx);
    const top = this.compact ? 8 : 108;
    const row = this.compact ? 40 : 26;
    if (this.compact) {
      ctx.fillStyle = "#c9d2e3";
      ctx.font = "12px system-ui, sans-serif";
      ctx.fillText("Timeline", 6, 24);
      for (const lane of lanes) for (const b of idx.inView(lane, this.t0, this.t1)) this.paintBlock(ctx, b, 26);
    }
    lanes.forEach((lane, i) => {
      if (this.compact) return;
      const y = top + i * row;
      ctx.fillStyle = i % 2 ? "#1a2030" : "#171d2b";
      ctx.fillRect(GUT, y, this.w - GUT, row - 3);
      ctx.fillStyle = "#c9d2e3";
      ctx.font = "12px system-ui, sans-serif";
      ctx.fillText(laneLabel(lane), 6, y + 15);
      for (const b of idx.inView(lane, this.t0, this.t1)) this.paintBlock(ctx, b, y);
    });
    this.paintHead();
  }

  private paintWave(ctx: CanvasRenderingContext2D) {
    const levels = this.host.wave();
    const cols = Math.max(1, Math.floor((this.w - GUT) / 3));
    ctx.fillStyle = "#8aa0c8";
    if (levels && levels.length) {
      const colsP = columnPeaks(levels, this.t0, this.t1, cols);
      const mid = 36;
      for (let i = 0; i < colsP.length; i++) {
        const h = Math.max(1, colsP[i]!.max * 28);
        ctx.fillRect(GUT + i * 3, mid - h, 2, h * 2);
      }
    } else {
      ctx.fillStyle = "#5c6b88";
      ctx.fillText("Load a song to see the waveform. Click or drag here to add a nudge.", GUT, 40);
    }
    const hits = this.host.hits();
    for (const h of hits) {
      if (h.t < this.t0 || h.t > this.t1) continue;
      ctx.fillStyle = h.color;
      ctx.beginPath();
      ctx.arc(this.xOf(h.t), 78, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#93a0b8";
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillText("Waveform", 6, 28);
    ctx.fillText("Hits", 6, 82);
  }

  private paintBlock(ctx: CanvasRenderingContext2D, b: TlBlock, y: number) {
    const x = this.xOf(b.t);
    const w = Math.max(4, b.dur / this.spp());
    ctx.fillStyle = b.lane === "lyrics" ? "#3ec6b0" : b.lane === "fx" ? "#d2a15a" : b.lane === "nudges" ? "#8d7dff" : "#3a8dff";
    ctx.globalAlpha = 0.9;
    ctx.fillRect(x, y + 3, w, 18);
    ctx.globalAlpha = 1;
    if (w > 28) {
      ctx.fillStyle = "#0d1118";
      ctx.font = "11px system-ui, sans-serif";
      ctx.fillText(b.label, x + 4, y + 16);
    }
  }

  paintHead() {
    const ctx = this.over.getContext("2d")!;
    const d = this.dpr;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    const x = this.xOf(this.host.time());
    ctx.strokeStyle = "#ff5a7a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, this.h);
    ctx.stroke();
  }

  private yLane(y: number): { lane: LaneId; y: number } | "wave" | "scrub" {
    if (this.compact) return y < 20 ? "scrub" : "scrub";
    if (y < 100) return "wave";
    const lanes = this.host.lanes();
    const i = Math.floor((y - 108) / 26);
    if (i < 0 || i >= lanes.length) return "scrub";
    return { lane: lanes[i]!, y: 108 + i * 26 };
  }

  private hitBlock(lane: LaneId, x: number): TlBlock | null {
    const t = this.tOf(x);
    const blocks = this.host.index().inView(lane, this.t0, this.t1);
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i]!;
      const bx = this.xOf(b.t);
      const bw = Math.max(4, b.dur / this.spp());
      if (x >= bx && x <= bx + bw) return b;
    }
    void t;
    return null;
  }

  private down(e: PointerEvent) {
    const x = e.offsetX, y = e.offsetY;
    const where = this.yLane(y);
    if (where === "wave") {
      this.drag = { kind: "nudge", x0: x, t0: this.tOf(x) };
    } else if (typeof where === "object") {
      const b = this.hitBlock(where.lane, x);
      if (b) { this.host.select(b.id); this.drag = { kind: "block", id: b.id, x0: x, t0: this.tOf(x), orig: b.t }; }
      else { this.host.select(null); this.host.seek(this.tOf(x)); this.drag = { kind: "scrub", x0: x, t0: this.tOf(x) }; }
    } else {
      this.host.seek(this.tOf(x));
      this.drag = { kind: "scrub", x0: x, t0: this.tOf(x) };
    }
    this.over.setPointerCapture(e.pointerId);
  }

  private move(e: PointerEvent) {
    if (!this.drag) return;
    const t = this.tOf(e.offsetX);
    if (this.drag.kind === "scrub") this.host.seek(t);
    else if (this.drag.kind === "block" && this.drag.id != null && this.drag.orig != null) {
      this.host.moveBlock(this.drag.id, Math.max(0, this.drag.orig + (t - this.drag.t0)), false, this.drag.orig);
    }
  }

  private up(e: PointerEvent) {
    if (!this.drag) return;
    const t = this.tOf(e.offsetX);
    if (this.drag.kind === "nudge") {
      const a = Math.min(this.drag.t0, t), b = Math.max(this.drag.t0, t);
      this.host.addNudge(a, Math.max(a + 0.25, b - a < 0.2 ? a + 2 : b), this.nudge);
    } else if (this.drag.kind === "block" && this.drag.id != null && this.drag.orig != null) {
      this.host.moveBlock(this.drag.id, Math.max(0, this.drag.orig + (t - this.drag.t0)), true, this.drag.orig);
    }
    this.drag = null;
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const t = this.tOf(e.offsetX);
    const span = this.t1 - this.t0;
    const next = Math.max(2, span * (e.deltaY > 0 ? 1.15 : 0.87));
    const k = (t - this.t0) / span;
    this.t0 = t - next * k;
    this.t1 = this.t0 + next;
    if (this.t0 < 0) { this.t1 -= this.t0; this.t0 = 0; }
    this.invalidate();
  }
}
