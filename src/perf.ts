/** Rolling frame-time stats (CPU ms spent inside the frame callback). */
export class FrameTimer {
  private buf: Float32Array; private n = 0; private i = 0;
  constructor(size = 240) { this.buf = new Float32Array(size); }
  add(ms: number) { this.buf[this.i] = ms; this.i = (this.i + 1) % this.buf.length; this.n = Math.min(this.n + 1, this.buf.length); }
  avg() { let s = 0; for (let k = 0; k < this.n; k++) s += this.buf[k]!; return this.n ? s / this.n : 0; }
  p95() { if (!this.n) return 0; const a = Array.from(this.buf.subarray(0, this.n)).sort((x, y) => x - y); return a[Math.min(this.n - 1, Math.floor(this.n * 0.95))]!; }
  reset() { this.n = 0; this.i = 0; }
}
