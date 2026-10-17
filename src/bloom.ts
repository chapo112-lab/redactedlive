import { rand } from "./rng";
/**
 * Bloom: awe-style appearances. Each picture blooms toward the viewer (smooth
 * ease-out scale-up from small, soft glow, gentle hold, fade), stepping place
 * to place on the beat like a contact-sheet sequence: corner, lower, half,
 * full, pairs, trios... Calm, no flashes; only soft light/tone swells.
 * A/B sections trade two pictures side to side on each beat.
 */
type Img = CanvasImageSource & { width: number; height: number };
const MAXD = 0.09;
interface Cell { x: number; y: number; w: number; h: number }
interface Shot { img: Img; cell: Cell; jx: number; jy: number; age: number; hold: number; fadeIn: number; out: number; depth: number }
type Layout = "corner" | "lower" | "medium" | "half" | "full" | "pair" | "trio";

const rnd = (a: number, b: number) => a + rand() * (b - a);
const pick = <T,>(l: T[]) => l[Math.floor(rand() * l.length)]!;
const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
const TONES = { dark: ["#05060c", "#141a30"], mid: ["#4a4d57", "#6b6f7c"], light: ["#e9eaf0", "#c9ccd8"] } as const;
export type Tone = keyof typeof TONES;

export class Bloom {
  canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d")!;
  sprites: Img[] = [];
  weights: number[] = [];     // detail-heavy sprites get picked more
  private shots: Shot[] = [];
  private beatN = 0;
  private stepEvery = 1;
  private lastLayout: Layout | "" = "";
  private lastImg: Img | null = null;
  private ab: { a: Img; b: Img; left: boolean; beats: number } | null = null;
  private swell = 0;          // soft light swell 0..1
  private hue = 0;            // slow tone drift
  sizeMix = 0.5;
  alternate = false;
  tone: Tone = "dark";
  beatTime = -1;              // for tests: when the last beat landed
  stats = { clipped: 0, maxOver: 0, lagsMs: [] as number[], appearances: 0, onBeat: 0, offBeat: 0, abSections: 0, abSwaps: 0, layouts: {} as Record<string, number>, lastSize: 0 };

  /** Back to a clean slate (so exports start the same every time). */
  reset() { this.shots = []; this.beatN = 0; this.stepEvery = 1; this.lastLayout = ""; this.lastImg = null; this.ab = null; this.swell = 0; this.hue = 0; }
  resize(W: number, H: number) { const k = Math.min(1, 1280 / W); this.canvas.width = Math.round(W * k); this.canvas.height = Math.round(H * k); }
  private get W() { return this.canvas.width; } private get H() { return this.canvas.height; }
  /** Size mix shrinks pictures inside their cell (never grows past it). */
  private sk() { return 0.78 + this.sizeMix * 0.22; }
  /** Grid cells with openmosh placeShapes gaps (2% x, 3% y). Portrait stacks vertically. */
  private grid(n: number): Cell[] {
    const W = this.W, H = this.H, tall = H > W;
    const cols = tall ? 1 : n, rows = tall ? n : 1;
    const gx = W * 0.02, gy = H * 0.03, cw = (W - gx * (cols + 1)) / cols, ch = (H - gy * (rows + 1)) / rows;
    return Array.from({ length: n }, (_, i) => ({ x: gx + (i % cols) * (cw + gx), y: gy + Math.floor(i / cols) * (ch + gy), w: cw, h: ch }));
  }

  private nextImg(): Img | null {
    if (!this.sprites.length) return null;
    const total = this.weights.reduce((s, w) => s + w, 0) || this.sprites.length;
    for (let tries = 0; tries < 6; tries++) {
      let r = rand() * total, i = 0;
      if (this.weights.length === this.sprites.length) { while (r > this.weights[i]! && i < this.sprites.length - 1) r -= this.weights[i++]!; }
      else i = Math.floor(rand() * this.sprites.length);
      const img = this.sprites[i]!;
      if (img !== this.lastImg || this.sprites.length < 2) { this.lastImg = img; return img; }
    }
    return pick(this.sprites);
  }
  private appear(cell: Cell, beatLen: number, holdBeats: number, img?: Img) {
    const im = img ?? this.nextImg(); if (!im) return;
    this.shots.push({ img: im, cell, jx: rnd(-1, 1), jy: rnd(-1, 1), age: 0, hold: beatLen * holdBeats, fadeIn: Math.min(0.6, beatLen * 0.9), out: 0.7, depth: rnd(0.04, MAXD) });
    if (this.shots.length > 7) this.shots.shift();
    this.stats.appearances++; this.stats.lastSize = +(Math.min(cell.w / this.W, cell.h / this.H)).toFixed(2);
    // Counted against the beat that triggered it (appear() only runs from a beat).
    const lag = performance.now() - this.beatTime;
    this.stats.lagsMs.push(Math.round(lag)); if (this.stats.lagsMs.length > 60) this.stats.lagsMs.shift();
    if (lag < 250) this.stats.onBeat++; else this.stats.offBeat++; // within the beat's frame
  }
  private layout(beatLen: number, phrase: boolean) {
    const W = this.W, H = this.H;
    const options: Layout[] = ["corner", "corner", "lower", "medium", "medium", "half", "pair", "pair", "trio", "full"];
    let L: Layout = phrase ? (rand() < 0.6 ? "full" : "half") : pick(options);
    if (L === this.lastLayout && L !== "corner") L = pick(options.filter((o) => o !== L));
    this.lastLayout = L; this.stats.layouts[L] = (this.stats.layouts[L] ?? 0) + 1;
    const tall = H > W, gx = W * 0.02, gy = H * 0.03, S = Math.min(W, H);
    const sub = (w: number, h: number, x: number, y: number): Cell => ({ x: gx + x * (W - 2 * gx - w), y: gy + y * (H - 2 * gy - h), w, h });
    if (L === "corner") { const c = S * rnd(0.3, 0.38); this.appear(sub(c, c, rand() < 0.5 ? 0 : 1, rand() < 0.5 ? 0 : 1), beatLen, rnd(1.5, 3)); }
    if (L === "lower") { const h = H * (tall ? 0.36 : 0.48), w = tall ? W - 2 * gx : W * 0.42; this.appear(sub(w, h, rand(), 1), beatLen, 2); }
    if (L === "medium") { const w = (W - 2 * gx) * (tall ? 0.85 : 0.5), h = (H - 2 * gy) * (tall ? 0.45 : 0.62); this.appear(sub(w, h, rand(), rnd(0.2, 0.8)), beatLen, rnd(2, 3)); }
    if (L === "half") { const g = this.grid(2); this.appear(g[rand() < 0.5 ? 0 : 1]!, beatLen, 3); }
    if (L === "full") { for (const s of this.shots) s.hold = Math.min(s.hold, s.age); this.appear(this.grid(1)[0]!, beatLen, 4); }
    if (L === "pair") for (const c of this.grid(2)) this.appear(c, beatLen, 2.5);
    if (L === "trio") for (const c of this.grid(3)) this.appear(c, beatLen, 2.5);
  }

  /** Call every frame. Appearances only ever start on a beat. */
  update(dt: number, ev: { beat: boolean; beatLen: number; mayhem: number; burst: boolean }) {
    const bl = Math.min(1, Math.max(0.3, ev.beatLen || 0.5));
    if (ev.beat) {
      this.beatN++;
      const phrase = this.beatN % 16 === 1;
      // A/B trading sections: sometimes at a phrase, always when Alternate is on.
      if (!this.ab && (this.alternate || (phrase && this.beatN > 1 && rand() < 0.4))) {
        const a = this.nextImg(), b = this.nextImg();
        if (a && b) { this.ab = { a, b, left: true, beats: this.alternate ? 1e9 : 8 }; this.stats.abSections++; }
      }
      if (this.ab && !this.alternate && this.ab.beats > 1e8) this.ab = null;
      if (this.ab) {
        const s = this.ab;
        for (const sh of this.shots) sh.hold = Math.min(sh.hold, sh.age); // clear the stage for the duet
        this.appear(this.grid(2)[s.left ? 0 : 1]!, bl, 0.9, s.left ? s.a : s.b);
        s.left = !s.left; this.stats.abSwaps++;
        if (--s.beats <= 0) this.ab = null;
      } else {
        // Calm: a new appearance every 2 beats; mayhem: every beat, sometimes doubled.
        this.stepEvery = ev.mayhem < 0.35 ? 2 : 1;
        if (this.beatN % this.stepEvery === 0 || phrase) {
          this.layout(bl, phrase);
          if (ev.mayhem > 0.75 && rand() < 0.3) this.layout(bl, false);
        }
      }
      this.swell = Math.min(1, this.swell + 0.35);
    }
    if (ev.burst) { this.layout(bl, true); this.swell = 1; }
    for (const s of this.shots) s.age += dt;
    this.shots = this.shots.filter((s) => s.age < s.hold + s.fadeIn + s.out);
    this.swell *= Math.exp(-dt / 0.8);
    this.hue = (this.hue + dt * 3) % 360;
    if (this.alternate === false && this.ab && this.ab.beats > 1e8) this.ab = null;
  }

  draw() {
    const c = this.ctx, W = this.W, H = this.H, [t0, t1] = TONES[this.tone];
    c.globalCompositeOperation = "source-over"; c.globalAlpha = 1; c.filter = "none";
    const g = c.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.max(W, H) * 0.75);
    g.addColorStop(0, t1); g.addColorStop(1, t0);
    c.fillStyle = g; c.fillRect(0, 0, W, H);
    // Tonal light: a soft, slowly hue-shifting swell behind the pictures (never a flash).
    c.globalAlpha = 0.1 + 0.12 * this.swell;
    const glow = c.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.6);
    glow.addColorStop(0, `hsl(${this.hue + 260}, 70%, ${this.tone === "light" ? 85 : 55}%)`); glow.addColorStop(1, "transparent");
    c.fillStyle = glow; c.fillRect(0, 0, W, H); c.globalAlpha = 1;
    const glowCol = this.tone === "light" ? "rgba(60,60,90,0.35)" : "rgba(200,190,255,0.55)";
    for (const s of this.shots) {
      const tin = easeOut(s.age / s.fadeIn);
      const tout = s.age > s.fadeIn + s.hold ? 1 - (s.age - s.fadeIn - s.hold) / s.out : 1;
      const alpha = Math.max(0, Math.min(1, tin * 1.4)) * Math.max(0, tout);
      // Toward the viewer: 35% → 100% with ease-out, then a slow drift closer during the hold.
      const scale = (0.35 + 0.65 * tin) * (1 + s.depth * Math.min(1, s.age / (s.fadeIn + s.hold + s.out)));
      // Cards already carry the Grok Bot Static margins (subject = 0.59 of the card): contain-fit in the cell.
      const k = Math.min(s.cell.w / s.img.width, s.cell.h / s.img.height) * this.sk() / (1 + MAXD);
      const w = s.img.width * k * scale, h = s.img.height * k * scale;
      // Vary where it sits inside the cell's spare room (same scale, different spot).
      const cx = s.cell.x + s.cell.w / 2 + s.jx * Math.max(0, s.cell.w - w * (1 + MAXD) / scale) / 2, cy = s.cell.y + s.cell.h / 2 + s.jy * Math.max(0, s.cell.h - h * (1 + MAXD) / scale) / 2;
      const over = Math.max(-(cx - w / 2), -(cy - h / 2), cx + w / 2 - W, cy + h / 2 - H);
      if (over > 0.5) { this.stats.clipped++; this.stats.maxOver = Math.max(this.stats.maxOver, Math.round(over)); }
      c.save(); c.globalAlpha = alpha;
      c.shadowColor = glowCol; c.shadowBlur = 18 + 24 * (1 - tin);
      // Soft brightness swell as it arrives, settling to normal (gentle, no flash).
      c.filter = `brightness(${(1 + 0.18 * (1 - tin)).toFixed(3)})`;
      c.drawImage(s.img, cx - w / 2, cy - h / 2, w, h);
      c.restore();
    }
  }
}

/** Load the bundled sprite packs listed in /sprites/packs.json. */
export async function loadPacks(): Promise<Record<string, HTMLImageElement[]>> {
  const res = await fetch("/sprites/packs.json"); const packs: Record<string, string[]> = await res.json();
  const out: Record<string, HTMLImageElement[]> = {};
  await Promise.all(Object.entries(packs).map(async ([name, files]) => {
    const imgs = await Promise.all(files.map((f) => new Promise<HTMLImageElement>((ok) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(im); im.src = `/sprites/${name}/${f}`; })));
    out[name] = imgs.filter((im) => im.naturalWidth > 0);
  }));
  return out;
}
