/**
 * Edge Glitch (v0.23): magenta/cyan streaks + RGB slivers bleeding out from the subject's outline
 * after a small gap, live on the final frame. Strength pushes the glitch into the subject.
 * Subject: MediaPipe segmenter in the browser (subject-mask.ts, same as redactedMosh), with a quick
 * brightness-and-edges guess while it loads or offline. Palette from the shared palette module.
 * Comfort: the streak pattern re-rolls ≤ 2.5×/s and palette cycling ≤ 2.5×/s (< 3 flashes/s).
 */
import { compile, draw, pass, target, type Prog, type Target } from "./gl";
import { EDGE_GLITCH_GLSL } from "./edgeglitch-glsl";
import { MASK_H, MASK_W, frameKey, saliencyMask, subjectMaskFor } from "./subject-mask";
import { BeatCycler, MIN_CYCLE_GAP, PALETTE_PRESETS, extractPalette, findPalette, paletteUniform, type CycleMode } from "./palette";

export const MAX_RESHUFFLE = 2.5;
export interface EdgeGlitchState {
  on: boolean; strength: number; gap: number; length: number; density: number; tears: number; slivers: number;
  reshuffle: number; palette: string; custom: string[]; grad: number; srcMix: number; cycle: CycleMode; cycleRate: number;
}
export const EDGE_GLITCH_DEFAULT: EdgeGlitchState = {
  on: false, strength: 0.3, gap: 6, length: 120, density: 1, tears: 0.5, slivers: 1, reshuffle: 1,
  palette: "edge", custom: PALETTE_PRESETS[0].colors.slice(), grad: 0.4, srcMix: 0.25, cycle: "off", cycleRate: 1,
};
/** Pattern seed at time t: changes at most `rate` (capped 2.5) times a second. */
export const egSeed = (t: number, rate: number) => { const r = Math.min(MAX_RESHUFFLE, Math.max(0, rate)); return r <= 0 ? 1 : 1 + Math.floor(Math.max(0, t) * r); };
export function egColors(st: EdgeGlitchState, auto: string[] | null): string[] {
  if (st.palette === "auto") return auto?.length ? auto : PALETTE_PRESETS[0].colors;
  if (st.palette === "custom") return st.custom.length ? st.custom : PALETTE_PRESETS[0].colors;
  return findPalette(st.palette)?.colors ?? PALETTE_PRESETS[0].colors;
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
  private prog: Prog; private copy: Prog;
  private out: Target | null = null; private small: Target; private ow = 0; private oh = 0;
  private maskTex: WebGLTexture; private px = new Uint8Array(MASK_W * MASK_H * 4);
  private lastKey = ""; private seen: string[] = []; private frameN = 0; private dirty = true;
  private cycler = new BeatCycler(); private autoAge = 0;
  constructor(private gl: WebGL2RenderingContext, st: EdgeGlitchState) {
    this.st = st;
    this.prog = compile(gl, HEAD + EDGE_GLITCH_GLSL); this.copy = compile(gl, COPY);
    this.small = target(gl, MASK_W, MASK_H);
    this.maskTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, MASK_W, MASK_H, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(MASK_W * MASK_H));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k!, v!);
  }
  /** Call on each beat (song time); drives "on the beat" palette cycling, comfort-gapped. */
  beat(t: number) { if (this.st.cycle === "beat") this.cycler.step(t); }
  private shift(t: number) {
    if (this.st.cycle === "time") return Math.floor(Math.max(0, t) * Math.min(this.st.cycleRate, 1 / MIN_CYCLE_GAP));
    return this.st.cycle === "beat" ? this.cycler.shift : 0;
  }
  /** Find the subject in `src` (small readback, every other frame for moving pictures). */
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
  /** Apply to `src` (W×H); the subject is found in `maskSrc` (the clean picture, before looks animate it); returns the glitched texture (or `src` when off). */
  apply(src: WebGLTexture, W: number, H: number, time: number, maskSrc: WebGLTexture = src): WebGLTexture {
    if (!this.st.on) return src;
    const gl = this.gl;
    if (!this.out || this.ow !== W || this.oh !== H) {
      if (this.out) { gl.deleteTexture(this.out.t); gl.deleteFramebuffer(this.out.f); }
      this.out = target(gl, W, H); this.ow = W; this.oh = H;
    }
    this.refreshMask(maskSrc, W, H);
    const P = this.prog, s = this.st;
    gl.viewport(0, 0, W, H);
    pass(gl, P, src, this.out, time);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.maskTex); gl.uniform1i(P.u("u_egMask"), 1); gl.activeTexture(gl.TEXTURE0);
    gl.uniform2f(P.u("u_resolution"), W, H);
    const f = (n: string, v: number) => gl.uniform1f(P.u(n), v);
    f("u_strength", s.strength); f("u_gap", s.gap); f("u_length", s.length); f("u_density", s.density); f("u_tears", s.tears);
    f("u_slivers", s.slivers); f("u_grad", s.grad); f("u_srcMix", s.srcMix); f("u_seed", egSeed(time, s.reshuffle));
    const pal = paletteUniform(egColors(s, this.auto), this.shift(time));
    gl.uniform3fv(P.u("u_pal[0]"), pal.data); gl.uniform1i(P.u("u_palN"), pal.n);
    draw(gl);
    return this.out.t;
  }
}
