/**
 * Bloom: awe-style appearances. Each picture blooms toward the viewer (smooth
 * ease-out scale-up from small, soft glow, gentle hold, fade), stepping place
 * to place on the beat like a contact-sheet sequence: corner, lower, half,
 * full, pairs, trios... Calm, no flashes; only soft light/tone swells.
 * A/B sections trade two pictures side to side on each beat.
 */
type Img = CanvasImageSource & { width: number; height: number };
interface Shot { img: Img; x: number; y: number; size: number; age: number; hold: number; fadeIn: number; out: number; depth: number }
type Layout = "corner" | "lower" | "medium" | "half" | "full" | "pair" | "trio";

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(l: T[]) => l[Math.floor(Math.random() * l.length)]!;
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
  stats = { lagsMs: [] as number[], appearances: 0, onBeat: 0, offBeat: 0, abSections: 0, abSwaps: 0, layouts: {} as Record<string, number>, lastSize: 0 };

  resize(W: number, H: number) { const k = Math.min(1, 1280 / W); this.canvas.width = Math.round(W * k); this.canvas.height = Math.round(H * k); }
  private get W() { return this.canvas.width; } private get H() { return this.canvas.height; }
  private sk() { return 0.7 + this.sizeMix * 0.6; }

  private nextImg(): Img | null {
    if (!this.sprites.length) return null;
    const total = this.weights.reduce((s, w) => s + w, 0) || this.sprites.length;
    for (let tries = 0; tries < 6; tries++) {
      let r = Math.random() * total, i = 0;
      if (this.weights.length === this.sprites.length) { while (r > this.weights[i]! && i < this.sprites.length - 1) r -= this.weights[i++]!; }
      else i = Math.floor(Math.random() * this.sprites.length);
      const img = this.sprites[i]!;
      if (img !== this.lastImg || this.sprites.length < 2) { this.lastImg = img; return img; }
    }
    return pick(this.sprites);
  }
  private appear(x: number, y: number, size: number, beatLen: number, holdBeats: number, img?: Img) {
    const im = img ?? this.nextImg(); if (!im) return;
    this.shots.push({ img: im, x, y, size: size * this.sk(), age: 0, hold: beatLen * holdBeats, fadeIn: Math.min(0.6, beatLen * 0.9), out: 0.7, depth: rnd(0.04, 0.09) });
    if (this.shots.length > 7) this.shots.shift();
    this.stats.appearances++; this.stats.lastSize = +(size / this.H).toFixed(2);
    // Counted against the beat that triggered it (appear() only runs from a beat).
    const lag = performance.now() - this.beatTime;
    this.stats.lagsMs.push(Math.round(lag)); if (this.stats.lagsMs.length > 60) this.stats.lagsMs.shift();
    if (lag < 250) this.stats.onBeat++; else this.stats.offBeat++; // within the beat's frame
  }
  private layout(beatLen: number, phrase: boolean) {
    const W = this.W, H = this.H;
    const options: Layout[] = ["corner", "corner", "lower", "medium", "medium", "half", "pair", "pair", "trio", "full"];
    let L: Layout = phrase ? (Math.random() < 0.6 ? "full" : "half") : pick(options);
    if (L === this.lastLayout && L !== "corner") L = pick(options.filter((o) => o !== L));
    this.lastLayout = L; this.stats.layouts[L] = (this.stats.layouts[L] ?? 0) + 1;
    const m = 0.06 * H;
    if (L === "corner") { const cs = H * rnd(0.24, 0.32), cx = Math.random() < 0.5, cy = Math.random() < 0.5; this.appear(cx ? W - cs / 2 - m : cs / 2 + m, cy ? cs / 2 + m : H - cs / 2 - m, cs, beatLen, rnd(1.5, 3)); }
    if (L === "lower") this.appear(rnd(W * 0.3, W * 0.7), H * 0.72, H * rnd(0.36, 0.44), beatLen, 2);
    if (L === "medium") this.appear(rnd(W * 0.25, W * 0.75), rnd(H * 0.35, H * 0.62), H * rnd(0.46, 0.58), beatLen, rnd(2, 3));
    if (L === "half") { const left = Math.random() < 0.5; this.appear(left ? W * 0.27 : W * 0.73, H * 0.5, H * 0.88, beatLen, 3); }
    if (L === "full") { for (const s of this.shots) s.hold = Math.min(s.hold, s.age); this.appear(W / 2, H / 2, H * 1.0, beatLen, 4); }
    if (L === "pair") { const y = H * rnd(0.42, 0.58); this.appear(W * 0.3, y, H * 0.46, beatLen, 2.5); this.appear(W * 0.7, y, H * 0.46, beatLen, 2.5); }
    if (L === "trio") for (let i = 0; i < 3; i++) this.appear(W * (0.2 + i * 0.3), H * (i === 1 ? 0.4 : 0.6), H * 0.34, beatLen, 2.5);
  }

  /** Call every frame. Appearances only ever start on a beat. */
  update(dt: number, ev: { beat: boolean; beatLen: number; mayhem: number; burst: boolean }) {
    const bl = Math.min(1, Math.max(0.3, ev.beatLen || 0.5));
    if (ev.beat) {
      this.beatN++;
      const phrase = this.beatN % 16 === 1;
      // A/B trading sections: sometimes at a phrase, always when Alternate is on.
      if (!this.ab && (this.alternate || (phrase && this.beatN > 1 && Math.random() < 0.4))) {
        const a = this.nextImg(), b = this.nextImg();
        if (a && b) { this.ab = { a, b, left: true, beats: this.alternate ? 1e9 : 8 }; this.stats.abSections++; }
      }
      if (this.ab && !this.alternate && this.ab.beats > 1e8) this.ab = null;
      if (this.ab) {
        const s = this.ab;
        for (const sh of this.shots) sh.hold = Math.min(sh.hold, sh.age); // clear the stage for the duet
        this.appear(s.left ? this.W * 0.3 : this.W * 0.7, this.H * 0.5, this.H * 0.62, bl, 0.9, s.left ? s.a : s.b);
        s.left = !s.left; this.stats.abSwaps++;
        if (--s.beats <= 0) this.ab = null;
      } else {
        // Calm: a new appearance every 2 beats; mayhem: every beat, sometimes doubled.
        this.stepEvery = ev.mayhem < 0.35 ? 2 : 1;
        if (this.beatN % this.stepEvery === 0 || phrase) {
          this.layout(bl, phrase);
          if (ev.mayhem > 0.75 && Math.random() < 0.3) this.layout(bl, false);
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
      const ar = s.img.width / s.img.height, base = s.size * scale;
      const w = ar >= 1 ? base : base * ar, h = ar >= 1 ? base / ar : base;
      c.save(); c.globalAlpha = alpha;
      c.shadowColor = glowCol; c.shadowBlur = 18 + 24 * (1 - tin);
      // Soft brightness swell as it arrives, settling to normal (gentle, no flash).
      c.filter = `brightness(${(1 + 0.18 * (1 - tin)).toFixed(3)})`;
      c.drawImage(s.img, s.x - w / 2, s.y - h / 2, w, h);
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
