import { rand } from "../rng";
/** Ghost Peel: unchanged from Phase 0 (openmosh ghost + color-peel inside the ghosts). */
import { PEEL, GHOST } from "../shaders";
import { compile, target, freeTargets, pass, draw, type Target } from "../gl";
import type { Preset } from "./types";

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function look(m: number) {
  return {
    echoes: Math.round(lerp(2, 5, m)), trail: lerp(0.25, 0.7, m), angle: 128, spread: lerp(10, 44, m),
    decay: lerp(0.5, 0.75, m), drift: lerp(0.15, 0.9, m), palette: 1, blend: 0, static: lerp(0.0, 0.22, m),
    chroma: lerp(0.15, 0.9, m), opacity: lerp(0.4, 0.85, m),
    peel: { amount: lerp(0.5, 1, m), offset: lerp(1, 4, m), zap: lerp(22, 110, m), palette: 0 },
  };
}

export const ghostPeel: Preset = {
  id: "ghost-peel",
  name: "Ghost Peel",
  blurb: "Color Peel runs only inside the ghosts, so the subject stays clean.",
  beatZoom: true,
  create(gl) {
    const P = compile(gl, PEEL), G = compile(gl, GHOST);
    let plate: Target, hist: Target[] = [], n = 0, angleJitter = 0;
    return {
      resize(W, H) { freeTargets(gl, [plate, ...hist]); plate = target(gl, W, H); hist = [target(gl, W, H), target(gl, W, H)]; },
      render(f) {
        const L = look(f.mayhem), h = Math.min(1, Math.max(f.hit, f.burst));
        if (f.beat) angleJitter = (rand() - 0.5) * 60 * f.mayhem;
        pass(gl, P, f.base.t, plate, f.time);
        gl.uniform1f(P.u("u_amount"), L.peel.amount); gl.uniform1f(P.u("u_offset"), L.peel.offset);
        gl.uniform1f(P.u("u_zap"), L.peel.zap * (1 + f.burst)); gl.uniform1f(P.u("u_hit"), Math.max(0.85 * f.hit, f.burst));
        gl.uniform1f(P.u("u_angle"), 128 + angleJitter); gl.uniform1f(P.u("u_palette"), L.peel.palette); gl.uniform1f(P.u("u_edgeOnly"), 1);
        draw(gl);
        const [prev, next] = ++n % 2 ? [hist[0]!, hist[1]!] : [hist[1]!, hist[0]!];
        pass(gl, G, f.base.t, next, f.time);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, plate.t);
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, prev.t);
        gl.uniform1i(G.u("u_texture2"), 1); gl.uniform1i(G.u("u_history"), 2);
        const set = (k: string, v: number) => gl.uniform1f(G.u(k), v);
        const pulse = 0.9;
        set("u_echoes", L.echoes); set("u_trail", L.trail); set("u_angle", L.angle + angleJitter * 0.5);
        set("u_spread", L.spread * (1 + pulse * h * (0.6 + f.mayhem)) * (0.8 + 0.4 * f.bass)); set("u_decay", L.decay);
        set("u_drift", L.drift * (1 + f.energy)); set("u_palette", L.palette); set("u_blend", L.blend);
        set("u_static", L.static * (0.5 + f.energy) + 0.15 * f.burst); set("u_chroma", L.chroma * (1 + h));
        set("u_opacity", L.opacity); set("u_hit", h); set("u_intensity", Math.min(1, 0.55 + 0.45 * f.bass + 0.3 * f.burst));
        draw(gl);
        gl.activeTexture(gl.TEXTURE0);
        return next.t;
      },
    };
  },
};
