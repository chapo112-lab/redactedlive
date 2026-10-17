import { rand } from "../rng";
/**
 * Soft Flash ⭐ — same energy, no strobing (approved from the flash study of Kevin's video).
 *  - No inverts (Kevin: the appeal is the colors and shapes). INVERTS stays as an off switch.
 *  - Luminance is held inside 0.22–0.78, so nothing hits pure black or white.
 *  - Brightness changes are slew-limited (≥3 frames) and hard swings are capped at 3 per second.
 *  - Leftover energy becomes a complementary hue pop at matched luminance.
 * Same limiter as openmosh's "Soft Flash ⭐" preset (soft-flash effect).
 */
import { compile, target, freeTargets, pass, draw, type Target } from "../gl";
import type { Preset } from "./types";

const H = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;
export const SOFT_FLASH = H + `
uniform float u_inv, u_floor, u_ceil, u_gain, u_pop, u_hue;
const vec3 W = vec3(0.2126, 0.7152, 0.0722);
vec3 hueRotate(vec3 c, float a) {
  float r = radians(a), cs = cos(r), sn = sin(r); vec3 k = vec3(0.57735026919);
  return c * cs + cross(k, c) * sn + k * dot(k, c) * (1.0 - cs);
}
void main() {
  vec3 c = texture(u_texture, v_uv).rgb;
  c = mix(c, 1.0 - c, u_inv);
  c = pow(max(c, 0.0), vec3(u_gain));
  float y = dot(c, W);
  float t = u_floor + y * (u_ceil - u_floor);
  c = y > 1e-4 ? clamp(c * (t / y), 0.0, 1.0) : vec3(t);
  vec3 p = hueRotate(c, u_hue);
  float py = dot(p, W), cy = dot(c, W);
  p = py > 1e-4 ? p * (cy / py) : p;
  p = mix(vec3(cy), p, 1.0 + 0.6 * u_pop);
  outColor = vec4(mix(c, clamp(p, 0.0, 1.0), u_pop * 0.6), 1.0);
}`;

const FLOOR = 0.22, CEIL = 0.78;
/** Off by default. Set true to bring back gentle 30–50% inverts (full one ≤1 per 2 s). */
const INVERTS = false;

export const softFlash: Preset = {
  id: "soft-flash", name: "Soft Flash ⭐", blurb: "Same energy, no strobing: held brightness and gentle color pops on the beat. No inverts.", beatZoom: false,
  create(gl) {
    const P = compile(gl, SOFT_FLASH);
    let out: Target, probe: Target | undefined;
    const px = new Uint8Array(8 * 8 * 4);
    let inv = 0, invTarget = 0, gain = 1, pop = 0, hue = 180, lastFull = -99, frame = 0;
    const swings: number[] = []; // times of hard (invert) swings, for the ≤3/s cap
    const st = { inv: 0, pop: 0, gain: 1, swings: 0, capped: 0, full: 0, luma: 0 };
    (window as any).__soft = st;
    return {
      resize(W, H) { freeTargets(gl, [out]); out = target(gl, W, H); },
      render(f) {
        frame++;
        // Measure the picture's brightness on an 8×8 probe (every 3rd frame is plenty).
        if (!probe) probe = target(gl, 8, 8);
        if (frame % 3 === 1) {
          gl.viewport(0, 0, 8, 8);
          pass(gl, P, f.base.t, probe, f.time);
          gl.uniform1f(P.u("u_inv"), 0); gl.uniform1f(P.u("u_floor"), 0); gl.uniform1f(P.u("u_ceil"), 1);
          gl.uniform1f(P.u("u_gain"), 1); gl.uniform1f(P.u("u_pop"), 0); gl.uniform1f(P.u("u_hue"), 0);
          draw(gl); gl.readPixels(0, 0, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, px);
          let s = 0; for (let i = 0; i < 64; i++) s += (0.2126 * px[i * 4]! + 0.7152 * px[i * 4 + 1]! + 0.0722 * px[i * 4 + 2]!) / 255;
          st.luma = s / 64;
          gl.viewport(0, 0, f.W, f.H);
        }
        // Beats: a partial invert if we're under 3 hard swings this second, else color only.
        const now = f.time;
        while (swings.length && now - swings[0]! > 1) swings.shift();
        if (f.beat || f.burstFired) {
          const big = f.burstFired || (f.bass > 0.85 && f.hit > 0.9);
          if (INVERTS && swings.length < 3) {
            swings.push(now);
            if (big && now - lastFull >= 2) { invTarget = 1; lastFull = now; st.full++; }
            else invTarget = 0.3 + 0.2 * Math.min(1, f.mayhem + f.bass * 0.5);
            st.swings++;
          } else if (INVERTS) st.capped++;
          pop = Math.min(1, pop + 0.5 + 0.3 * f.mayhem);
          hue = (hue + 150 + rand() * 60) % 360;
        }
        // Invert rises/decays over ≥3 frames (never a one-frame flip).
        const k = 1 - Math.exp(-f.dt / 0.05);
        inv += (invTarget - inv) * k;
        invTarget *= Math.exp(-f.dt / 0.18);
        // Brightness: steer the mean toward the middle, slew-limited.
        const want = Math.min(Math.max(st.luma, 0.3), 0.7);
        const g = st.luma > 0.01 ? Math.log(Math.max(want, 0.01)) / Math.log(Math.max(st.luma, 0.01)) : 1;
        gain += (Math.min(2.5, Math.max(0.4, g)) - gain) * Math.min(1, f.dt * 4);
        pop *= Math.exp(-f.dt / 0.35);
        Object.assign(st, { inv: +inv.toFixed(3), pop: +pop.toFixed(3), gain: +gain.toFixed(3) });
        pass(gl, P, f.base.t, out, f.time);
        gl.uniform1f(P.u("u_inv"), inv); gl.uniform1f(P.u("u_floor"), FLOOR); gl.uniform1f(P.u("u_ceil"), CEIL);
        gl.uniform1f(P.u("u_gain"), gain); gl.uniform1f(P.u("u_pop"), pop); gl.uniform1f(P.u("u_hue"), hue);
        draw(gl); return out.t;
      },
    };
  },
};
