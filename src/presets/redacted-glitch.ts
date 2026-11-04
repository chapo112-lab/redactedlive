/**
 * REDACTED Glitch ⭐ — signature look: Edge Spark + thick short bar slices + a faint
 * hidden "REDACTED" inside the bars. The real work is the shared EdgeGlitch layer in
 * main.ts; selecting this tile applies the Signature dials (and turns the layer on).
 */
import { compile, target, freeTargets, pass, draw, type Target } from "../gl";
import type { Preset } from "./types";
import { REDACTED_GLITCH_SIGNATURE } from "../edgeglitch";

const PASS = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time;
uniform float u_mayhem;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec3 c = texture(u_texture, v_uv).rgb;
  // Tiny complementary micro-shift so the board tile isn't a pure no-op when the
  // Edge Glitch layer is briefly off; Signature keeps the layer on.
  float d = (0.4 + 0.8 * u_mayhem) / 1080.0;
  float r = texture(u_texture, v_uv + vec2(d, 0.0)).r;
  float b = texture(u_texture, v_uv - vec2(d, 0.0)).b;
  outColor = vec4(mix(c, vec3(r, c.g, b), 0.12 + 0.18 * u_mayhem), 1.0);
}`;

export const redactedGlitch: Preset = {
  id: "redacted-glitch",
  name: "REDACTED Glitch ⭐",
  blurb: "Signature: Edge Spark streaks, thick RGB bar slices, and a faint hidden REDACTED.",
  beatZoom: false,
  create(gl) {
    const P = compile(gl, PASS);
    let out: Target | undefined;
    let applied = false;
    return {
      resize(W, H) { freeTargets(gl, [out]); out = target(gl, W, H); },
      render(f) {
        if (!applied) {
          applied = true;
          const hook = (window as any).__edgeGlitch as { set?: (p: object) => void } | undefined;
          hook?.set?.({ ...REDACTED_GLITCH_SIGNATURE });
        }
        pass(gl, P, f.base.t, out!, f.time);
        gl.uniform1f(P.u("u_mayhem"), f.mayhem);
        draw(gl);
        return out!.t;
      },
    };
  },
};
