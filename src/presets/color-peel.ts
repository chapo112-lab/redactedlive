import { rand } from "../rng";
/** Color Peel on its own: RGB outlines peel off the picture and zap out on every beat (openmosh color-peel). */
import { PEEL } from "../shaders";
import { compile, target, freeTargets, pass, draw, type Target } from "../gl";
import type { Preset } from "./types";

export const colorPeel: Preset = {
  id: "color-peel", name: "Color Peel", blurb: "Red and blue outlines peel off the picture and zap out on every beat.", beatZoom: true,
  create(gl) {
    const P = compile(gl, PEEL);
    let out: Target, env = 0, angle = 0;
    return {
      resize(W, H) { freeTargets(gl, [out]); out = target(gl, W, H); },
      render(f) {
        if (f.beat) { env = 1; angle = (angle + 45 + rand() * 90) % 360; }
        env *= Math.exp(-f.dt / 0.12); // openmosh default zap length 0.12 s
        const m = f.mayhem, h = Math.max(env, f.burst);
        pass(gl, P, f.base.t, out, f.time);
        gl.uniform1f(P.u("u_amount"), 0.75 * (0.7 + 0.6 * m)); gl.uniform1f(P.u("u_offset"), 2 + 2 * f.bass);
        gl.uniform1f(P.u("u_zap"), 45 * (0.5 + 1.5 * m) * (1 + f.burst)); gl.uniform1f(P.u("u_hit"), h);
        gl.uniform1f(P.u("u_angle"), m > 0.6 ? angle : 0); gl.uniform1f(P.u("u_palette"), 0); gl.uniform1f(P.u("u_edgeOnly"), 1);
        draw(gl); return out.t;
      },
    };
  },
};
