/**
 * Fireworks scene: sprites burst onto a dark sky like a 4th of July show.
 * Kicks → big blooms (with a launch trail), hats/snares → small pops,
 * guitar/sustain → crackle trails. Every few bars a pattern (ring / grid /
 * spiral) blooms, and "Alternate" keeps two sprites trading places on beats.
 * Drawn with Canvas 2D, then uploaded as the picture the active preset processes.
 */
type Img = CanvasImageSource & { width: number; height: number };
interface Sprite { img: Img; x: number; y: number; vx: number; vy: number; size: number; age: number; life: number; rot: number; vr: number; delay: number; big: boolean; fixed?: boolean }
interface Particle { x: number; y: number; vx: number; vy: number; age: number; life: number; color: string; w: number }

const COLORS = ["#ff2bd6", "#00e5ff", "#c6ff3a", "#ffd166", "#ff4d6d", "#8a5cff", "#ffffff", "#ff8a00"];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)]!;
const easeOutBack = (t: number) => { const c = 1.70158, u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; };

export class Fireworks {
  canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d")!;
  sprites: Img[] = [];
  private live: Sprite[] = [];
  private parts: Particle[] = [];
  private alt: Sprite[] = [];
  private beatN = 0;
  stats = { big: 0, small: 0, clusters: 0, patterns: 0, crackles: 0, lastBigSize: 0, lastSmallSize: 0 };
  sizeMix = 0.5;    // 0 = small, 1 = big
  alternate = false;

  resize(W: number, H: number) {
    const k = Math.min(1, 1280 / W); // cap the 2D work; the GPU upscales
    this.canvas.width = Math.round(W * k); this.canvas.height = Math.round(H * k);
  }
  private get m() { return Math.min(this.canvas.width, this.canvas.height); }
  private sizeK() { return 0.6 + this.sizeMix * 0.8; }

  private spawn(x: number, y: number, size: number, big: boolean, delay = 0, life?: number): Sprite | null {
    if (!this.sprites.length) return null;
    const s: Sprite = {
      img: pick(this.sprites), x, y, vx: rnd(-30, 30), vy: rnd(-40, 10), size, age: 0,
      life: life ?? (big ? rnd(2.2, 3.0) : rnd(1.1, 1.6)), rot: rnd(-0.3, 0.3), vr: rnd(-0.5, 0.5), delay, big,
    };
    this.live.push(s);
    if (this.live.length > 40) this.live.shift();
    return s;
  }
  private burst(x: number, y: number, n: number, speed: number, life: number, w = 2) {
    const color = pick(COLORS);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(-0.1, 0.1), v = speed * rnd(0.6, 1.1);
      this.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: life * rnd(0.7, 1.2), color: Math.random() < 0.3 ? pick(COLORS) : color, w });
    }
    if (this.parts.length > 1400) this.parts.splice(0, this.parts.length - 1400);
  }
  private rocket(x0: number, x: number, y: number, delay: number) {
    const H = this.canvas.height, n = 14;
    for (let i = 0; i < n; i++) this.parts.push({ x: x0 + (x - x0) * (i / n), y: H + 10 - (H + 10 - y) * (i / n), vx: rnd(-8, 8), vy: rnd(10, 40), age: -delay * (i / n), life: 0.5, color: "#ffe9b0", w: 2 });
  }

  bigBloom(power = 1) {
    const W = this.canvas.width, H = this.canvas.height;
    const x = rnd(W * 0.18, W * 0.82), y = rnd(H * 0.2, H * 0.6);
    const size = this.m * rnd(0.32, 0.44) * this.sizeK() * (0.85 + 0.15 * power);
    const delay = 0.22;
    this.rocket(x + rnd(-60, 60), x, y, delay);
    this.spawn(x, y, size, true, delay);
    setTimeout(() => this.burst(x, y, 70, this.m * 0.55, 1.3, 2.2), delay * 1000);
    this.stats.big++; this.stats.lastBigSize = +(size / this.m).toFixed(3);
  }
  smallPop() {
    const W = this.canvas.width, H = this.canvas.height;
    if (Math.random() < 0.22) return this.cluster();
    const x = rnd(W * 0.08, W * 0.92), y = rnd(H * 0.1, H * 0.75);
    const size = this.m * rnd(0.11, 0.19) * this.sizeK();
    this.spawn(x, y, size, false);
    this.burst(x, y, 22, this.m * 0.3, 0.7, 1.5);
    this.stats.small++; this.stats.lastSmallSize = +(size / this.m).toFixed(3);
  }
  cluster() {
    const W = this.canvas.width, H = this.canvas.height;
    const cx = rnd(W * 0.2, W * 0.8), cy = rnd(H * 0.2, H * 0.65), n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), r = this.m * rnd(0.06, 0.14);
      this.spawn(cx + Math.cos(a) * r, cy + Math.sin(a) * r, this.m * rnd(0.08, 0.13) * this.sizeK(), false, i * 0.05);
    }
    this.burst(cx, cy, 30, this.m * 0.35, 0.8, 1.5);
    this.stats.clusters++;
  }
  pattern() {
    const W = this.canvas.width, H = this.canvas.height, cx = W / 2, cy = H * 0.45;
    const kind = pick(["ring", "grid", "spiral"] as const), sz = this.m * 0.12 * this.sizeK();
    if (kind === "ring") for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; this.spawn(cx + Math.cos(a) * this.m * 0.32, cy + Math.sin(a) * this.m * 0.32, sz, false, i * 0.04, 1.8); }
    if (kind === "grid") for (let i = 0; i < 9; i++) this.spawn(cx + ((i % 3) - 1) * this.m * 0.28, cy + (Math.floor(i / 3) - 1) * this.m * 0.24, sz, false, ((i % 3) + Math.floor(i / 3)) * 0.06, 1.8);
    if (kind === "spiral") for (let i = 0; i < 10; i++) { const a = i * 0.9, r = this.m * (0.05 + i * 0.035); this.spawn(cx + Math.cos(a) * r, cy + Math.sin(a) * r, sz * (0.7 + i * 0.04), false, i * 0.05, 1.9); }
    for (const s of this.live.slice(-10)) { s.vx *= 0.2; s.vy = 0; }
    this.burst(cx, cy, 50, this.m * 0.5, 1.1, 1.8);
    this.stats.patterns++;
  }

  /** Feed audio events each frame. */
  update(dt: number, ev: { beat: boolean; hiHit: boolean; mid: number; energy: number; mayhem: number; burst: boolean }) {
    const W = this.canvas.width, H = this.canvas.height;
    if (ev.beat) {
      this.beatN++;
      if (this.beatN % 16 === 0) this.pattern();
      else if (Math.random() < 0.8 + 0.2 * ev.mayhem) this.bigBloom(ev.energy);
      else this.cluster();
      if (this.alternate) this.swapAlt();
    }
    if (ev.burst) { this.bigBloom(1); this.pattern(); }
    if (ev.hiHit && Math.random() < 0.55 + 0.4 * ev.mayhem) this.smallPop();
    // Guitar / sustain: crackle trails off live sprites.
    if (ev.mid > 0.25) {
      const n = Math.floor(ev.mid * 6 * dt * 60 * 0.3 + Math.random());
      for (let i = 0; i < n && this.live.length; i++) {
        const s = pick(this.live); if (s.delay > 0) continue;
        const a = rnd(0, Math.PI * 2);
        this.parts.push({ x: s.x + Math.cos(a) * s.size * 0.45, y: s.y + Math.sin(a) * s.size * 0.45, vx: rnd(-40, 40), vy: rnd(-40, 20), age: 0, life: rnd(0.25, 0.6), color: Math.random() < 0.5 ? "#ffffff" : "#ffe27a", w: 1.2 });
        this.stats.crackles++;
      }
    }
    // Alternate pair: keep two sprites left/right.
    if (this.alternate && this.alt.length === 0 && this.sprites.length) this.makeAlt();
    if (!this.alternate && this.alt.length) this.alt = [];
    for (const s of this.live) {
      if (s.delay > 0) { s.delay -= dt; continue; }
      s.age += dt; s.x += s.vx * dt; s.y += s.vy * dt; s.vy += 26 * dt; s.rot += s.vr * dt;
      const r = s.size / 2;
      if (s.y + r > H) { s.y = H - r; s.vy = -Math.abs(s.vy) * 0.6; } // bounce
      if (s.x - r < 0 || s.x + r > W) s.vx = -s.vx;
    }
    this.live = this.live.filter((s) => s.age < s.life);
    for (const p of this.parts) { p.age += dt; if (p.age < 0) continue; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.985; p.vy = p.vy * 0.985 + 60 * dt; }
    this.parts = this.parts.filter((p) => p.age < p.life);
  }
  private makeAlt() {
    const W = this.canvas.width, H = this.canvas.height, sz = this.m * 0.36 * this.sizeK();
    const a = pick(this.sprites); let b = pick(this.sprites); if (this.sprites.length > 1) while (b === a) b = pick(this.sprites);
    this.alt = [a, b].map((img, i) => ({ img, x: W * (i ? 0.72 : 0.28), y: H * 0.5, vx: 0, vy: 0, size: sz, age: 0.4, life: 1e9, rot: 0, vr: 0, delay: 0, big: true, fixed: true }));
  }
  private swapAlt() {
    if (this.alt.length !== 2) return;
    const [a, b] = this.alt as [Sprite, Sprite];
    [a.x, b.x] = [b.x, a.x]; a.age = b.age = 0.15; // quick re-pop on each swap
    this.burst(a.x, a.y, 18, this.m * 0.25, 0.5, 1.4); this.burst(b.x, b.y, 18, this.m * 0.25, 0.5, 1.4);
  }

  draw(bg: Img | null) {
    const c = this.ctx, W = this.canvas.width, H = this.canvas.height;
    c.globalCompositeOperation = "source-over"; c.globalAlpha = 1;
    const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#05060c"); g.addColorStop(1, "#111a33");
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    if (bg) { c.globalAlpha = 0.28; const k = Math.max(W / bg.width, H / bg.height); c.drawImage(bg, (W - bg.width * k) / 2, (H - bg.height * k) / 2, bg.width * k, bg.height * k); c.globalAlpha = 1; }
    // particles (trails)
    c.globalCompositeOperation = "lighter"; c.lineCap = "round";
    for (const p of this.parts) {
      if (p.age < 0) continue;
      const f = 1 - p.age / p.life;
      c.globalAlpha = Math.max(0, f); c.strokeStyle = p.color; c.lineWidth = p.w;
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx * 0.05, p.y - p.vy * 0.05); c.stroke();
    }
    c.globalCompositeOperation = "source-over";
    const drawS = (s: Sprite) => {
      if (s.delay > 0) return;
      const grow = Math.min(1, s.age / 0.35), scale = 0.2 + 0.8 * easeOutBack(grow);
      const fade = s.fixed ? 1 : Math.min(1, (s.life - s.age) / (s.big ? 0.9 : 0.5));
      const ar = s.img.width / s.img.height, w = s.size * scale * (ar >= 1 ? 1 : ar), h = s.size * scale * (ar >= 1 ? 1 / ar : 1);
      c.save(); c.globalAlpha = Math.max(0, fade); c.translate(s.x, s.y); c.rotate(s.rot);
      c.drawImage(s.img, -w / 2, -h / 2, w, h); c.restore();
    };
    for (const s of this.alt) { s.age += 1 / 60; drawS(s); }
    for (const s of this.live) drawS(s);
    c.globalAlpha = 1;
  }
}

/** Load the bundled sprite packs listed in /sprites/packs.json. */
export async function loadPacks(): Promise<Record<string, HTMLImageElement[]>> {
  const res = await fetch("/sprites/packs.json"); const packs: Record<string, string[]> = await res.json();
  const out: Record<string, HTMLImageElement[]> = {};
  await Promise.all(Object.entries(packs).map(async ([name, files]) => {
    out[name] = await Promise.all(files.map((f) => new Promise<HTMLImageElement>((ok) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(im); im.src = `/sprites/${name}/${f}`; })));
    out[name] = out[name]!.filter((im) => im.naturalWidth > 0);
  }));
  return out;
}
