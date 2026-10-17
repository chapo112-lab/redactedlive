/**
 * The other redactedMosh Ghost looks (openmosh src/lib/effects/ghost.ts GHOST_LOOKS),
 * running on the same ghost shader as Ghost Peel. Each look's "inside" effects
 * render into the echo plate only, so the subject stays clean.
 */
import { GHOST } from "../shaders";
import { GRAIN, POSTERIZE, DUOTONE, BEAT_BURST } from "./mosh-shaders";
import { compile, target, freeTargets, pass, draw, hex3, type Target, type Prog } from "../gl";
import type { Preset, FrameIn } from "./types";

export interface GhostCfg {
  palette: number; blend: 0 | 1 | 2 | 3 | 4; // screen, add, soft, overlay, normal
  echoes: number; trail: number; angle: number; spread: number; decay: number;
  drift: number; static: number; chroma: number; opacity: number; pulse: number; snap: number;
}
type Inside = (gl: WebGL2RenderingContext) => (f: FrameIn, env: number, out: Target, tmp: Target) => WebGLTexture;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** Calm↔Mayhem: 45 = the saved look; lower softens, higher pushes. */
const scale = (m: number) => (m < 0.45 ? lerp(0.55, 1, m / 0.45) : lerp(1, 1.7, (m - 0.45) / 0.55));

export function makeGhost(id: string, name: string, blurb: string, cfg: GhostCfg, inside?: Inside): Preset {
  return {
    id, name, blurb, beatZoom: true,
    create(gl) {
      const G = compile(gl, GHOST);
      const runInside = inside?.(gl);
      let plateA: Target, plateB: Target, hist: Target[] = [], n = 0, env = 0;
      return {
        resize(W, H) { freeTargets(gl, [plateA, plateB, ...hist]); plateA = target(gl, W, H); plateB = target(gl, W, H); hist = [target(gl, W, H), target(gl, W, H)]; },
        render(f) {
          if (f.beat) env = 1;
          env *= Math.exp(-f.dt / lerp(0.35, 0.08, cfg.snap)); // snap: how fast echoes spring back
          const h = Math.min(1, Math.max(env, f.burst)), k = scale(f.mayhem);
          const plate = runInside ? runInside(f, h, plateA, plateB) : f.base.t;
          const [prev, next] = ++n % 2 ? [hist[0]!, hist[1]!] : [hist[1]!, hist[0]!];
          pass(gl, G, f.base.t, next, f.time);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, plate);
          gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, prev.t);
          gl.uniform1i(G.u("u_texture2"), 1); gl.uniform1i(G.u("u_history"), 2);
          const s = (u: string, v: number) => gl.uniform1f(G.u(u), v);
          s("u_echoes", clamp(Math.round(cfg.echoes + (k - 1) * 2), 1, 5)); s("u_trail", clamp(cfg.trail * Math.sqrt(k), 0, 0.95));
          s("u_angle", cfg.angle); s("u_spread", cfg.spread * k * (1 + cfg.pulse * h * 1.2) * (0.8 + 0.4 * f.bass));
          s("u_decay", cfg.decay); s("u_drift", cfg.drift * (1 + f.energy)); s("u_palette", cfg.palette); s("u_blend", cfg.blend);
          s("u_static", cfg.static * k * (0.6 + f.energy)); s("u_chroma", cfg.chroma * k * (1 + h));
          s("u_opacity", clamp(cfg.opacity * Math.min(1.3, k), 0, 1)); s("u_hit", h); s("u_intensity", Math.min(1, 0.55 + 0.45 * f.bass + 0.3 * f.burst));
          draw(gl);
          gl.activeTexture(gl.TEXTURE0);
          return next.t;
        },
      };
    },
  };
}

// --- inside-the-ghost plates ---
/** Static Phantom: film grain (openmosh "grain"), boiling harder with highs. */
export const insideGrain: Inside = (gl) => {
  const P = compile(gl, GRAIN);
  return (f, _env, out) => {
    pass(gl, P, f.base.t, out, f.time);
    gl.uniform1f(P.u("u_amount"), 0.35 * (0.6 + f.hi)); gl.uniform1f(P.u("u_rgb"), 0); gl.uniform1i(P.u("u_blendMode"), 0);
    draw(gl); return out.t;
  };
};
/** Hard Contrast Ghost: posterize 3 levels → black/white duotone. */
export const insideHardBW: Inside = (gl) => {
  const P = compile(gl, POSTERIZE), D = compile(gl, DUOTONE);
  return (f, _env, out, tmp) => {
    pass(gl, P, f.base.t, tmp, f.time); gl.uniform1f(P.u("u_levels"), 3); draw(gl);
    pass(gl, D, tmp.t, out, f.time);
    hex3(gl, D.u("u_shadowColor"), "#000000"); hex3(gl, D.u("u_highlightColor"), "#ffffff"); gl.uniform1f(D.u("u_intensity"), 1);
    draw(gl); return out.t;
  };
};
/** Neon Echo: neon heart burst (beat-burst "hearts") inside the echoes. Sticker fling not ported. */
export const insideNeonHearts: Inside = (gl) => {
  const B: Prog = compile(gl, BEAT_BURST);
  return (f, env, out) => {
    pass(gl, B, f.base.t, out, f.time);
    const s = (u: string, v: number) => gl.uniform1f(B.u(u), v);
    s("u_shape", 2); s("u_size", 0.62); s("u_wild", 0.45); s("u_age", 1 - env); s("u_power", Math.max(0.25, env)); s("u_salt", 7); s("u_shake", 0);
    gl.uniform3f(B.u("u_tint"), 214 / 255, 1, 74 / 255); gl.uniform3f(B.u("u_tint2"), 1, 61 / 255, 138 / 255);
    draw(gl); return out.t;
  };
};

export const holoDrift = makeGhost("holo-drift", "Holo Drift", "Slow rainbow echoes drift off the picture and snap back on the beat.",
  { palette: 0, blend: 0, echoes: 4, trail: 0.7, angle: 16, spread: 18, decay: 0.7, drift: 0.48, static: 0.08, chroma: 0.42, opacity: 0.52, pulse: 0.85, snap: 0.78 });
export const staticPhantom = makeGhost("static-phantom", "Static Phantom", "A long trail of noisy ghosts. The static never touches the picture itself.",
  { palette: 2, blend: 1, echoes: 5, trail: 0.86, angle: 0, spread: 12, decay: 0.68, drift: 0.22, static: 0.58, chroma: 0.18, opacity: 0.48, pulse: 0.6, snap: 0.5 }, insideGrain);
export const neonEcho = makeGhost("neon-echo", "Neon Echo", "Acid neon echoes with hearts bursting inside them on the beat.",
  { palette: 4, blend: 1, echoes: 4, trail: 0.5, angle: 90, spread: 20, decay: 0.6, drift: 0.72, static: 0.1, chroma: 0.52, opacity: 0.58, pulse: 1, snap: 0.84 }, insideNeonHearts);
export const hardContrastGhost = makeGhost("hard-contrast-ghost", "Hard Contrast Ghost", "Black and white ghosts with a hard edge. The picture stays in full color.",
  { palette: 3, blend: 4, echoes: 3, trail: 0.28, angle: 180, spread: 16, decay: 0.5, drift: 0.16, static: 0.04, chroma: 0.08, opacity: 0.72, pulse: 0.7, snap: 0.9 }, insideHardBW);
