/**
 * Combo looks: two existing looks bounce in rhythm. Both run every frame (so their echoes/trails stay alive);
 * a crossfade swaps which one leads every 2 beats (every beat when Mayhem is high), eased so it reads as a bounce,
 * and a soft "screen" blend of the two stays underneath so neither ever fully disappears.
 */
import { compile, target, freeTargets, pass, draw, type Target } from "../gl";
import type { Preset } from "./types";

const MIX = `#version 300 es
precision highp float;
uniform sampler2D u_texture;  // look A
uniform sampler2D u_texture2; // look B
uniform float u_w;            // 0 = A leads, 1 = B leads
uniform float u_layer;        // blended layer strength
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec3 a = texture(u_texture, v_uv).rgb, b = texture(u_texture2, v_uv).rgb;
  vec3 x = mix(a, b, u_w);
  vec3 scr = 1.0 - (1.0 - a) * (1.0 - b);
  outColor = vec4(clamp(mix(x, max(x, scr * 0.92), u_layer), 0.0, 1.0), 1.0);
}`;

export function makeCombo(id: string, name: string, blurb: string, A: Preset, B: Preset): Preset {
  return {
    id, name, blurb, beatZoom: A.beatZoom || B.beatZoom,
    create(gl) {
      const P = compile(gl, MIX), a = A.create(gl), b = B.create(gl);
      let out: Target, w = 0, lead = 0;
      return {
        resize(W, H) { a.resize(W, H); b.resize(W, H); freeTargets(gl, [out]); out = target(gl, W, H); },
        render(f) {
          const ta = a.render(f), tb = b.render(f);
          const every = f.mayhem > 0.7 ? 1 : 2;
          if (f.beat && f.beatIndex % every === 0) lead = 1 - lead;
          // Eased bounce: fast attack toward the new leader (~90 ms), never a hard cut.
          w += (lead - w) * (1 - Math.exp(-f.dt / 0.09));
          pass(gl, P, ta, out, f.time);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tb); gl.uniform1i(P.u("u_texture2"), 1);
          const e = w * w * (3 - 2 * w);
          gl.uniform1f(P.u("u_w"), e);
          gl.uniform1f(P.u("u_layer"), 0.28 + 0.2 * f.hit);
          draw(gl); gl.activeTexture(gl.TEXTURE0);
          return out.t;
        },
      };
    },
  };
}
