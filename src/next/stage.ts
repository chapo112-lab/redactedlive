import { COVER, BLIT } from "../shaders";
import { compile, draw, pass, target, tex, freeTargets, type Prog, type Target } from "../gl";
import { PRESETS, type Preset } from "../presets";
import type { PresetInstance, FrameIn } from "../presets/types";
import { gateFrame, type DriveIn, type FxCard } from "./fx";
import { spotOffset, type BlendMode, type LumaKey, type Spot } from "./edit";
import { BLEND, BLEND_MODE, CRT_FLAT, GHOST_UNDER, GLITCH_SWAP, LUMA_KEY, NUDGE, PALETTE_TINT, REAL_STATIC, SOLID } from "./flat-shaders";

export interface DrawClip {
  id: string;
  source: CanvasImageSource | null;
  w: number;
  h: number;
  color: [number, number, number];
  /** True for video and gif frames that change every draw. */
  live: boolean;
}

export interface DrawLayer {
  on: boolean;
  fx: boolean;
  gain: number;
  blend: BlendMode;
  luma: LumaKey;
  clip: DrawClip | null;
  spot: Spot;
  zoom: number;
}

export interface DrawLook {
  heavy: FxCard | null;
  drive: DriveIn;
  ghost: number;
  ghostDepth: number;
  staticAmt: number;
  crtAmt: number;
  paletteAmt: number;
  palette: [number, number, number];
  nudgeMode: number;
  nudgeAmt: number;
  glitchSwap: number;
}

export class NextStage {
  readonly gl: WebGL2RenderingContext;
  private progCover: Prog;
  private progBlit: Prog;
  private progLuma: Prog;
  private progBlend: Prog;
  private progCrt: Prog;
  private progStatic: Prog;
  private progGhost: Prog;
  private progPal: Prog;
  private progNudge: Prog;
  private progSwap: Prog;
  private progSolid: Prog;
  private pics = new Map<string, WebGLTexture>();
  /** Still pictures stay on the GPU. Only video and GIF frames upload again. */
  private stamp = new Map<string, CanvasImageSource>();
  private inst = new Map<string, PresetInstance>();
  private presets = new Map<string, Preset>();
  private hold: Target | null = null;
  private acc: Target | null = null;
  private ping: Target | null = null;
  private hist: Target[] = [];
  private W = 2;
  private H = 2;
  private built = 0;
  beatIndex = 0;
  private lastBeat = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: true });
    if (!gl) throw new Error("This browser has no WebGL2. Use Chrome.");
    this.gl = gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.progCover = compile(gl, COVER);
    this.progBlit = compile(gl, BLIT);
    this.progLuma = compile(gl, LUMA_KEY);
    this.progBlend = compile(gl, BLEND);
    this.progCrt = compile(gl, CRT_FLAT);
    this.progStatic = compile(gl, REAL_STATIC);
    this.progGhost = compile(gl, GHOST_UNDER);
    this.progPal = compile(gl, PALETTE_TINT);
    this.progNudge = compile(gl, NUDGE);
    this.progSwap = compile(gl, GLITCH_SWAP);
    this.progSolid = compile(gl, SOLID);
    for (const p of PRESETS) this.presets.set(p.id, p);
  }

  resize(w: number, h: number) {
    w = Math.max(2, w - (w % 2));
    h = Math.max(2, h - (h % 2));
    if (w === this.W && h === this.H && this.acc) return;
    this.W = w; this.H = h;
    this.canvas.width = w; this.canvas.height = h;
    const gl = this.gl;
    freeTargets(gl, [this.hold ?? undefined, this.acc ?? undefined, this.ping ?? undefined, ...this.hist]);
    this.hold = target(gl, w, h);
    this.acc = target(gl, w, h);
    this.ping = target(gl, w, h);
    this.hist = [target(gl, w, h), target(gl, w, h), target(gl, w, h)];
    this.built = w;
    for (const inst of this.inst.values()) inst.resize(w, h);
  }

  private texOf(clip: DrawClip): WebGLTexture {
    const gl = this.gl;
    let t = this.pics.get(clip.id);
    if (!t) { t = tex(gl); this.pics.set(clip.id, t); }
    if (clip.source && (clip.live || this.stamp.get(clip.id) !== clip.source)) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, clip.source as TexImageSource);
      if (!clip.live) this.stamp.set(clip.id, clip.source);
    }
    return t;
  }

  private paintClip(clip: DrawClip, spot: Spot, zoom: number) {
    const gl = this.gl;
    const box = spotOffset(spot, this.W, this.H);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hold!.f);
    gl.viewport(0, 0, this.W, this.H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const vw = Math.max(2, Math.round(this.W * box.s));
    const vh = Math.max(2, Math.round(this.H * box.s));
    gl.viewport(Math.round(box.x), Math.round(box.y), vw, vh);
    if (!clip.source) {
      gl.useProgram(this.progSolid.p);
      gl.uniform3f(this.progSolid.u("u_color"), clip.color[0], clip.color[1], clip.color[2]);
      draw(gl);
      return;
    }
    const src = this.texOf(clip);
    pass(gl, this.progCover, src, this.hold, 0);
    gl.uniform2f(this.progCover.u("u_res"), vw, vh);
    gl.uniform2f(this.progCover.u("u_img"), Math.max(1, clip.w), Math.max(1, clip.h));
    gl.uniform1f(this.progCover.u("u_zoom"), zoom);
    draw(gl);
  }

  private lumaPass(mode: LumaKey) {
    if (mode === "off") return;
    const gl = this.gl;
    gl.viewport(0, 0, this.W, this.H);
    pass(gl, this.progLuma, this.hold!.t, this.ping, 0);
    gl.uniform1f(this.progLuma.u("u_mode"), mode === "black" ? 1 : 2);
    gl.uniform1f(this.progLuma.u("u_cut"), mode === "black" ? 0.08 : 0.92);
    draw(gl);
    const swap = this.hold; this.hold = this.ping; this.ping = swap;
  }

  private composite(base: Target | null, fade: number, blend: BlendMode): Target {
    const gl = this.gl;
    gl.viewport(0, 0, this.W, this.H);
    if (!base) {
      pass(gl, this.progBlit, this.hold!.t, this.acc, 0);
      draw(gl);
      return this.acc!;
    }
    pass(gl, this.progBlend, this.hold!.t, this.ping, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, base.t);
    gl.uniform1i(this.progBlend.u("u_base"), 1);
    gl.uniform1f(this.progBlend.u("u_fade"), fade);
    gl.uniform1f(this.progBlend.u("u_mode"), BLEND_MODE[blend] ?? 0);
    draw(gl);
    gl.activeTexture(gl.TEXTURE0);
    const swap = this.acc; this.acc = this.ping; this.ping = swap;
    return this.acc!;
  }

  private stack(layers: readonly DrawLayer[], base: Target | null): Target | null {
    let acc = base;
    for (const layer of layers) {
      if (!layer.on || layer.gain <= 0.001 || !layer.clip) continue;
      this.paintClip(layer.clip, layer.spot, layer.zoom);
      this.lumaPass(layer.luma);
      acc = this.composite(acc, layer.gain, layer.blend);
    }
    return acc;
  }

  private chain(src: WebGLTexture, prog: Prog, setup: () => void): WebGLTexture {
    const gl = this.gl;
    gl.viewport(0, 0, this.W, this.H);
    pass(gl, prog, src, this.ping, 0);
    setup();
    draw(gl);
    const swap = this.acc; this.acc = this.ping; this.ping = swap;
    return this.acc!.t;
  }

  render(layers: readonly DrawLayer[], look: DrawLook, time: number, dt: number): void {
    const gl = this.gl;
    if (!this.acc) this.resize(this.canvas.width || 640, this.canvas.height || 360);
    gl.viewport(0, 0, this.W, this.H);
    if (look.drive.beat && !this.lastBeat) this.beatIndex++;
    this.lastBeat = look.drive.beat;
    const alive = layers.filter((l) => l.on && l.gain > 0.001 && l.clip);
    if (!alive.length) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0.07, 0.08, 0.1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    const heavyOn = !!look.heavy;
    const affected = heavyOn ? alive.filter((l) => l.fx) : alive;
    const clean = heavyOn ? alive.filter((l) => !l.fx) : [];
    let acc = this.stack(affected.length ? affected : alive, null);
    if (heavyOn && look.heavy && affected.length && acc) {
      const preset = this.presets.get(look.heavy.presetId || "");
      let inst = look.heavy.presetId ? this.inst.get(look.heavy.presetId) : undefined;
      if (preset && !inst && look.heavy.presetId) {
        inst = preset.create(gl);
        inst.resize(this.W, this.H);
        this.inst.set(look.heavy.presetId, inst);
      }
      const baseFrame: FrameIn = {
        gl, W: this.W, H: this.H, time, dt, base: acc,
        mayhem: 0.5, beat: look.drive.beat, beatIndex: this.beatIndex, hit: look.drive.hit,
        burst: 0, burstFired: false, bass: look.drive.bass, energy: look.drive.energy, hi: look.drive.snare, mid: look.drive.guitar,
      };
      const gated = gateFrame(look.heavy, false, baseFrame, look.drive);
      if (inst && gated) {
        const out = inst.render(gated);
        gl.viewport(0, 0, this.W, this.H);
        pass(gl, this.progBlit, out, this.ping, time);
        draw(gl);
        const swap = this.acc; this.acc = this.ping; this.ping = swap;
        acc = this.acc;
      }
      if (clean.length) acc = this.stack(clean, acc);
    }
    if (!acc) return;
    let texOut = acc.t;
    if (look.ghost > 0.01 && this.hist.length) {
      const depth = Math.max(1, Math.min(3, look.ghostDepth));
      const prev = this.hist[depth - 1]!;
      texOut = this.chain(texOut, this.progGhost, () => {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, prev.t);
        gl.uniform1i(this.progGhost.u("u_prev"), 1);
        gl.uniform1f(this.progGhost.u("u_amt"), look.ghost);
        gl.uniform2f(this.progGhost.u("u_res"), this.W, this.H);
        gl.activeTexture(gl.TEXTURE0);
      });
    }
    if (look.nudgeMode >= 0 && look.nudgeAmt > 0.01) {
      const mode = look.nudgeMode, amt = look.nudgeAmt;
      texOut = this.chain(texOut, this.progNudge, () => {
        gl.uniform1f(this.progNudge.u("u_amt"), amt);
        gl.uniform1f(this.progNudge.u("u_mode"), mode);
        gl.uniform1f(this.progNudge.u("u_drive"), Math.max(look.drive.energy, look.drive.guitar, 0.2));
      });
    }
    if (look.crtAmt > 0.01) {
      const a = look.crtAmt;
      texOut = this.chain(texOut, this.progCrt, () => {
        gl.uniform1f(this.progCrt.u("u_amt"), a);
        gl.uniform2f(this.progCrt.u("u_res"), this.W, this.H);
      });
    }
    if (look.paletteAmt > 0.01) {
      const a = look.paletteAmt, c = look.palette;
      texOut = this.chain(texOut, this.progPal, () => {
        gl.uniform1f(this.progPal.u("u_amt"), a);
        gl.uniform3f(this.progPal.u("u_color"), c[0], c[1], c[2]);
      });
    }
    if (look.staticAmt > 0.01) {
      const a = Math.min(0.42, look.staticAmt);
      texOut = this.chain(texOut, this.progStatic, () => {
        gl.uniform1f(this.progStatic.u("u_amt"), a);
        gl.uniform2f(this.progStatic.u("u_res"), this.W, this.H);
      });
    }
    if (look.glitchSwap > 0.01) {
      const a = look.glitchSwap;
      texOut = this.chain(texOut, this.progSwap, () => { gl.uniform1f(this.progSwap.u("u_amt"), a); });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.W, this.H);
    pass(gl, this.progBlit, texOut, null, time);
    draw(gl);
    if (look.ghost > 0.01 && this.hist.length) {
      const slot = this.hist.pop()!;
      pass(gl, this.progBlit, texOut, slot, time);
      draw(gl);
      this.hist.unshift(slot);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Small center sample for the export flash check. Call right after render. */
  readLuma(): number {
    const gl = this.gl;
    const s = 8;
    const buf = new Uint8Array(s * s * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(Math.max(0, (this.W - s) >> 1), Math.max(0, (this.H - s) >> 1), s, s, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let n = 0, acc = 0;
    for (let i = 0; i < buf.length; i += 4) {
      acc += 0.2126 * buf[i]! + 0.7152 * buf[i + 1]! + 0.0722 * buf[i + 2]!;
      n++;
    }
    return n ? acc / (n * 255) : 0;
  }
}
