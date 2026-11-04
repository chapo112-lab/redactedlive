/**
 * REDACTED Glitch (v0.24) / Edge Glitch (v0.23):
 *  1) Edge Spark — magenta/cyan streaks + RGB slivers off the subject's outline (unchanged look).
 *  2) Bar Slices — ~5 short thick horizontal RGB-split bars (18–40 px @1080), never full-width.
 *  3) Hidden "REDACTED" — faint luminance/channel ghost inside the bar bands (reveal boosts it).
 * Subject: MediaPipe segmenter (subject-mask.ts) with a brightness/edges guess while loading.
 * Comfort: streak re-rolls ≤ 2.5×/s, palette ≤ 2.5×/s, bar flicker ≤ 2.5 Hz soft envelope,
 * beat-sync bar re-picks gap ≥ 400 ms.
 */
import { compile, draw, pass, target, type Prog, type Target } from "./gl";
import { EDGE_GLITCH_GLSL } from "./edgeglitch-glsl";
import { REDACTED_BARS_GLSL } from "./redacted-bars-glsl";
import { MASK_H, MASK_W, frameKey, saliencyMask, subjectMaskFor } from "./subject-mask";
import { BeatCycler, MIN_CYCLE_GAP, PALETTE_PRESETS, extractPalette, findPalette, paletteUniform, type CycleMode } from "./palette";

export const MAX_RESHUFFLE = 2.5;
export const MAX_FLICKER = 2.5;
export const BEAT_BAR_GAP = 0.4;

export interface EdgeGlitchState {
  on: boolean; strength: number; gap: number; length: number; density: number; tears: number; slivers: number;
  reshuffle: number; palette: string; custom: string[]; grad: number; srcMix: number; cycle: CycleMode; cycleRate: number;
  /** Overall intensity for bars + RGB shift (0..1). */
  amount: number;
  /** Short thick bar count (3–7). */
  barCount: number;
  /** Mean bar length as fraction of frame width (0.15–0.55). */
  barLen: number;
  /** R/B channel split in px @1080 (2–28). */
  rgbOffset: number;
  /** Soft bar flicker Hz, comfort-capped at 2.5. */
  flicker: number;
  /** Re-pick bar placements on beat (gap ≥ 400 ms). */
  beatSync: boolean;
  /** Full-frame sparse slivers instead of silhouette-only spark. */
  anywhere: boolean;
  /** Hidden word strength 0..1 (~0.8–2.2% lum). */
  hiddenStrength: number;
  /** Debug: boost hidden word to ~32%. */
  reveal: boolean;
}

export const EDGE_GLITCH_DEFAULT: EdgeGlitchState = {
  on: false, strength: 0.3, gap: 6, length: 120, density: 1, tears: 0.5, slivers: 1, reshuffle: 1,
  palette: "edge", custom: PALETTE_PRESETS[0].colors.slice(), grad: 0.4, srcMix: 0.25, cycle: "off", cycleRate: 1,
  amount: 0.55, barCount: 5, barLen: 0.33, rgbOffset: 12, flicker: 1.7, beatSync: false,
  anywhere: false, hiddenStrength: 0.7, reveal: false,
};

/** Signature look Kevin approved: Edge Spark + thick bars + subtle hidden word. */
export const REDACTED_GLITCH_SIGNATURE: EdgeGlitchState = {
  ...EDGE_GLITCH_DEFAULT,
  on: true,
  strength: 0.32, gap: 5, length: 110, density: 0.95, tears: 0.45, slivers: 1, reshuffle: 1.2,
  amount: 0.55, barCount: 5, barLen: 0.33, rgbOffset: 14, flicker: 1.7, beatSync: false,
  anywhere: false, hiddenStrength: 0.7, reveal: false,
};

/** Pattern seed at time t: changes at most `rate` (capped 2.5) times a second. */
export const egSeed = (t: number, rate: number) => {
  const r = Math.min(MAX_RESHUFFLE, Math.max(0, rate));
  return r <= 0 ? 1 : 1 + Math.floor(Math.max(0, t) * r);
};

export function egColors(st: EdgeGlitchState, auto: string[] | null): string[] {
  if (st.palette === "auto") return auto?.length ? auto : PALETTE_PRESETS[0].colors;
  if (st.palette === "custom") return st.custom.length ? st.custom : PALETTE_PRESETS[0].colors;
  return findPalette(st.palette)?.colors ?? PALETTE_PRESETS[0].colors;
}

export type GlitchBar = { y: number; h: number; x0: number; bw: number; dx: number; phase: number; word: boolean };

/** Deterministic bar placements from a seed (matches the Python preview recipe). */
export function makeBars(seed: number, count: number, W: number, H: number, barLen: number): GlitchBar[] {
  const n = Math.max(3, Math.min(7, Math.round(count)));
  const len = Math.max(0.15, Math.min(0.55, barLen));
  const s = H / 1080;
  const bars: GlitchBar[] = [];
  let rnd = (seed * 1103515245 + 12345) >>> 0;
  const next = () => { rnd = (rnd * 1103515245 + 12345) >>> 0; return (rnd & 0xffff) / 0x10000; };
  for (let i = 0; i < n; i++) {
    const th = Math.max(2, Math.round((18 + next() * 22) * s)); // 18–40 @1080
    const y = Math.floor(H * 0.08 + next() * Math.max(1, H * 0.84 - th));
    const frac = len * (0.75 + next() * 0.5); // around barLen
    const bw = Math.max(8, Math.floor(W * Math.min(0.55, Math.max(0.15, frac))));
    const x0 = Math.floor(next() * Math.max(1, W - bw));
    const dx = (next() > 0.5 ? 1 : -1) * (14 + Math.floor(next() * 22));
    bars.push({ y, h: th, x0, bw, dx, phase: next(), word: next() < 0.55 });
  }
  return bars;
}

const HEAD = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;
const COPY = HEAD + `void main() { outColor = texture(u_texture, v_uv); }`;

export class EdgeGlitch {
  st: EdgeGlitchState;
  auto: string[] | null = null;
  maskSource = "none" as "none" | "segmenter" | "guess";
  private prog: Prog; private barsProg: Prog; private copy: Prog;
  private out: Target | null = null; private barsOut: Target | null = null;
  private small: Target; private ow = 0; private oh = 0;
  private maskTex: WebGLTexture; private px = new Uint8Array(MASK_W * MASK_H * 4);
  private lastKey = ""; private seen: string[] = []; private frameN = 0; private dirty = true;
  private cycler = new BeatCycler(); private autoAge = 0;
  private barBeatSeed = 1; private lastBarBeat = -99;
  private wordTex: WebGLTexture; private wordKey = ""; private wordCanvas: HTMLCanvasElement | null = null;
  constructor(private gl: WebGL2RenderingContext, st: EdgeGlitchState) {
    this.st = st;
    this.prog = compile(gl, HEAD + EDGE_GLITCH_GLSL);
    this.barsProg = compile(gl, HEAD + REDACTED_BARS_GLSL);
    this.copy = compile(gl, COPY);
    this.small = target(gl, MASK_W, MASK_H);
    this.maskTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, MASK_W, MASK_H, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(MASK_W * MASK_H));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k!, v!);
    this.wordTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.wordTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k!, v!);
  }
  /** Call on each beat (song time); drives palette cycling + optional bar re-pick. */
  beat(t: number) {
    if (this.st.cycle === "beat") this.cycler.step(t);
    if (this.st.beatSync && t - this.lastBarBeat >= BEAT_BAR_GAP) {
      this.lastBarBeat = t;
      this.barBeatSeed++;
      this.wordKey = "";
    }
  }
  private shift(t: number) {
    if (this.st.cycle === "time") return Math.floor(Math.max(0, t) * Math.min(this.st.cycleRate, 1 / MIN_CYCLE_GAP));
    return this.st.cycle === "beat" ? this.cycler.shift : 0;
  }
  private barSeed(t: number) {
    if (this.st.beatSync) return this.barBeatSeed;
    const rate = Math.min(MAX_FLICKER, Math.max(0, this.st.flicker));
    return egSeed(t, rate > 0 ? Math.min(rate, 1.2) : 0);
  }
  private refreshMask(src: WebGLTexture, W: number, H: number) {
    const gl = this.gl;
    if (this.frameN++ % 2 && !this.dirty) return;
    gl.viewport(0, 0, MASK_W, MASK_H);
    pass(gl, this.copy, src, this.small, 0); draw(gl);
    gl.readPixels(0, 0, MASK_W, MASK_H, gl.RGBA, gl.UNSIGNED_BYTE, this.px);
    gl.viewport(0, 0, W, H);
    const key = frameKey(this.px);
    this.seen.push(key); if (this.seen.length > 4) this.seen.shift();
    const moving = new Set(this.seen).size >= 3;
    if (key === this.lastKey && !this.dirty) return;
    this.lastKey = key; this.dirty = false;
    const pix = this.px.slice();
    const found = subjectMaskFor(key, pix, MASK_W, MASK_H, moving, (k) => { if (k === this.lastKey) this.dirty = true; });
    this.maskSource = found ? "segmenter" : "guess";
    const m = found ?? saliencyMask(pix, MASK_W, MASK_H);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MASK_W, MASK_H, gl.RED, gl.UNSIGNED_BYTE, m);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    if (this.st.palette === "auto" && (!this.auto || !moving || ++this.autoAge > 30)) { this.auto = extractPalette(pix, 4); this.autoAge = 0; }
  }
  private bakeWord(bars: GlitchBar[], W: number, H: number, seed: number) {
    const key = `${W}x${H}:${seed}:${bars.map((b) => `${b.y},${b.h},${b.x0},${b.bw},${b.word}`).join(";")}`;
    if (key === this.wordKey) return;
    this.wordKey = key;
    if (typeof document === "undefined") return;
    if (!this.wordCanvas) this.wordCanvas = document.createElement("canvas");
    const c = this.wordCanvas;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    const word = "REDACTED";
    for (const b of bars) {
      if (!b.word) continue;
      let fs = Math.min(Math.max(14, b.h * 3), Math.floor(b.bw * 0.28));
      const font = (n: number) =>
        `900 ${n}px "Archivo Black","Poppins Black","Montserrat Alternates Black","Gothic A1 Black","Liberation Sans",Impact,sans-serif`;
      ctx.font = font(fs);
      while (fs > 10 && ctx.measureText(word).width > b.bw * 0.9) { fs--; ctx.font = font(fs); }
      const cx = b.x0 + b.bw / 2;
      const cy = b.y + b.h / 2;
      // Clip to padded bar band so letters live inside the slice.
      const pad = Math.max(2, Math.floor(b.h / 2 + 3));
      ctx.save();
      ctx.beginPath();
      ctx.rect(Math.max(0, b.x0 - 2), Math.max(0, b.y - pad), Math.min(W, b.bw + 4), Math.min(H, b.h + pad * 2));
      ctx.clip();
      ctx.fillText(word, cx, cy);
      ctx.restore();
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.wordTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  }
  /** Apply to `src` (W×H); subject from `maskSrc` (clean picture); returns glitched texture (or `src` when off). */
  apply(src: WebGLTexture, W: number, H: number, time: number, maskSrc: WebGLTexture = src): WebGLTexture {
    if (!this.st.on) return src;
    const gl = this.gl;
    if (!this.out || this.ow !== W || this.oh !== H) {
      if (this.out) { gl.deleteTexture(this.out.t); gl.deleteFramebuffer(this.out.f); }
      if (this.barsOut) { gl.deleteTexture(this.barsOut.t); gl.deleteFramebuffer(this.barsOut.f); }
      this.out = target(gl, W, H); this.barsOut = target(gl, W, H); this.ow = W; this.oh = H;
      this.wordKey = "";
    }
    this.refreshMask(maskSrc, W, H);
    const P = this.prog, s = this.st;
    gl.viewport(0, 0, W, H);
    pass(gl, P, src, this.out, time);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.maskTex); gl.uniform1i(P.u("u_egMask"), 1); gl.activeTexture(gl.TEXTURE0);
    gl.uniform2f(P.u("u_resolution"), W, H);
    const f = (n: string, v: number) => gl.uniform1f(P.u(n), v);
    const rgbBoost = Math.max(0.15, Math.min(1.5, s.rgbOffset / 12));
    f("u_strength", s.strength * (0.7 + 0.6 * s.amount)); f("u_gap", s.gap); f("u_length", s.length); f("u_density", s.density); f("u_tears", s.tears);
    f("u_slivers", s.slivers); f("u_grad", s.grad); f("u_srcMix", s.srcMix); f("u_seed", egSeed(time, s.reshuffle));
    f("u_anywhere", s.anywhere ? 1 : 0); f("u_rgbBoost", rgbBoost);
    const pal = paletteUniform(egColors(s, this.auto), this.shift(time));
    gl.uniform3fv(P.u("u_pal[0]"), pal.data); gl.uniform1i(P.u("u_palN"), pal.n);
    draw(gl);

    // Bar slices + hidden word
    const seed = this.barSeed(time);
    const bars = makeBars(seed, s.barCount, W, H, s.barLen);
    this.bakeWord(bars, W, H, seed);
    const B = this.barsProg;
    pass(gl, B, this.out.t, this.barsOut!, time);
    gl.uniform2f(B.u("u_resolution"), W, H);
    const fB = (n: string, v: number) => gl.uniform1f(B.u(n), v);
    fB("u_amount", s.amount);
    fB("u_rgbOffset", s.rgbOffset * (W / 1080));
    fB("u_flicker", Math.min(MAX_FLICKER, Math.max(0, s.flicker)));
    fB("u_hidden", s.hiddenStrength);
    fB("u_reveal", s.reveal ? 1 : 0);
    gl.uniform1i(B.u("u_barN"), bars.length);
    const y = new Float32Array(7), h = new Float32Array(7), x0 = new Float32Array(7), bw = new Float32Array(7), dx = new Float32Array(7), ph = new Float32Array(7);
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i]!;
      // makeBars uses top-origin Y (same as the Python preview); GL v_uv.y=0 is bottom.
      y[i] = H - b.y - b.h; h[i] = b.h; x0[i] = b.x0; bw[i] = b.bw; dx[i] = b.dx; ph[i] = b.phase;
    }
    gl.uniform1fv(B.u("u_barY[0]"), y);
    gl.uniform1fv(B.u("u_barH[0]"), h);
    gl.uniform1fv(B.u("u_barX0[0]"), x0);
    gl.uniform1fv(B.u("u_barW[0]"), bw);
    gl.uniform1fv(B.u("u_barDx[0]"), dx);
    gl.uniform1fv(B.u("u_barPhase[0]"), ph);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.wordTex); gl.uniform1i(B.u("u_word"), 1); gl.activeTexture(gl.TEXTURE0);
    draw(gl);
    return this.barsOut!.t;
  }
}
