/**
 * Comfort glitches: subtle, audio-reactive, built for viewer comfort.
 * Rules every one follows: no strobes, no inverts, no hard cuts. All motion is eased (attack ≥ 120 ms,
 * release ≥ 300 ms), displacements stay under ~1% of the frame, and the slow motion runs at 0.5–2 Hz, tied
 * to the bass. Mids/highs only nudge colour or texture by a few percent, so luminance never swings enough to
 * count as a flash (WCAG 2.3.1: well under 3 flashes/s).
 */
import { compile, target, freeTargets, pass, draw, type Target } from "../gl";
import type { Preset, FrameIn } from "./types";

const HEAD = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time, u_bass, u_mid, u_hi, u_lfo, u_vocal;
in vec2 v_uv;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
`;

const SHADERS: Record<string, string> = {
  // Up to 0.35% of the width of RGB split; the split slowly rotates with the bass LFO.
  chroma: `void main() {
    vec2 dir = vec2(cos(u_lfo), sin(u_lfo) * 0.6);
    vec2 o = dir * (0.0006 + 0.0029 * u_bass);
    vec3 c = vec3(texture(u_texture, v_uv + o).r, texture(u_texture, v_uv).g, texture(u_texture, v_uv - o).b);
    outColor = vec4(c, 1.0);
  }`,
  // Soft scanlines (≤ 9% darker) that slowly drift and breathe in depth with the mids.
  scan: `void main() {
    vec3 c = texture(u_texture, v_uv).rgb;
    float h = float(textureSize(u_texture, 0).y);
    float line = 0.5 + 0.5 * sin((v_uv.y * h / 3.0 + u_lfo * 2.0) * 3.14159);
    float depth = 0.025 + 0.065 * u_mid;
    outColor = vec4(c * (1.0 - depth * line), 1.0);
  }`,
  // Fine film grain (≤ 4.5% luminance) that shimmers with hi-hats; refreshes at 12 fps, low contrast.
  grain: `void main() {
    vec3 c = texture(u_texture, v_uv).rgb;
    vec2 res = vec2(textureSize(u_texture, 0));
    float fr = floor(u_time * 12.0);
    float n = hash(floor(v_uv * res / 1.5) + fr) - 0.5;
    float a = 0.012 + 0.033 * u_hi;
    vec3 tint = vec3(1.0, 0.97, 1.03);
    outColor = vec4(clamp(c + n * a * tint, 0.0, 1.0), 1.0);
  }`,
  // Outlines peel off by ≤ 0.8% of the frame and drift slowly with the bass, tinted, at low opacity.
  peel: `void main() {
    vec2 px = 1.0 / vec2(textureSize(u_texture, 0));
    vec3 c = texture(u_texture, v_uv).rgb;
    vec2 off = vec2(cos(u_lfo), sin(u_lfo * 0.7)) * (0.002 + 0.006 * u_bass);
    vec2 q = v_uv - off;
    float gx = lum(texture(u_texture, q + vec2(px.x, 0.0)).rgb) - lum(texture(u_texture, q - vec2(px.x, 0.0)).rgb);
    float gy = lum(texture(u_texture, q + vec2(0.0, px.y)).rgb) - lum(texture(u_texture, q - vec2(0.0, px.y)).rgb);
    float e = smoothstep(0.08, 0.35, length(vec2(gx, gy)));
    vec3 tint = mix(vec3(0.35, 0.9, 1.0), vec3(1.0, 0.45, 0.85), 0.5 + 0.5 * sin(u_lfo * 0.5));
    outColor = vec4(mix(c, max(c, tint), e * (0.18 + 0.22 * u_mid)), 1.0);
  }`,
  // A gentle luminance + warmth swell (≤ 8%) that follows the vocal band, slow in and slower out.
  swell: `void main() {
    vec3 c = texture(u_texture, v_uv).rgb;
    float g = 1.0 + 0.08 * u_vocal;
    vec3 warm = vec3(1.0 + 0.03 * u_vocal, 1.0 + 0.01 * u_vocal, 1.0 - 0.02 * u_vocal);
    vec2 d = v_uv - 0.5; float vig = 1.0 - 0.25 * u_vocal * dot(d, d);
    outColor = vec4(clamp(c * g * warm * vig, 0.0, 1.0), 1.0);
  }`,
};

/** Asymmetric smoother: separate attack and release time constants (seconds). */
const ease = (cur: number, to: number, dt: number, atk: number, rel: number) => cur + (to - cur) * (1 - Math.exp(-dt / (to > cur ? atk : rel)));

function makeComfort(id: string, name: string, blurb: string, key: string): Preset {
  return {
    id, name, blurb: `${blurb} · Comfort: Gentle`, beatZoom: false,
    create(gl) {
      const P = compile(gl, HEAD + SHADERS[key]!);
      let out: Target, bass = 0, mid = 0, hi = 0, vocal = 0, lfo = 0;
      return {
        resize(W, H) { freeTargets(gl, [out]); out = target(gl, W, H); },
        render(f: FrameIn) {
          const dt = Math.min(0.1, Math.max(0, f.dt)), k = 0.7 + 0.6 * f.mayhem;
          bass = ease(bass, Math.min(1, f.bass * k), dt, 0.12, 0.45);
          mid = ease(mid, Math.min(1, f.mid * k), dt, 0.15, 0.5);
          hi = ease(hi, Math.min(1, f.hi * k), dt, 0.12, 0.35);
          vocal = ease(vocal, Math.min(1, (f.mid * 0.7 + f.energy * 0.3) * k), dt, 0.3, 0.7);
          lfo += dt * 2 * Math.PI * (0.5 + 1.5 * bass); // 0.5–2 Hz, faster with more bass
          pass(gl, P, f.base.t, out, f.time);
          const s = (u: string, v: number) => gl.uniform1f(P.u(u), v);
          s("u_bass", bass); s("u_mid", mid); s("u_hi", hi); s("u_vocal", vocal); s("u_lfo", lfo);
          draw(gl); return out.t;
        },
      };
    },
  };
}

export const microChroma = makeComfort("micro-chroma", "Micro Chroma", "A hair-thin RGB split (under 0.4% of the frame) that slowly turns with the bass.", "chroma");
export const scanBreathe = makeComfort("scan-breathe", "Scanline Breathe", "Soft scanlines drift and breathe a little deeper on the mids — never darker than 9%.", "scan");
export const grainShimmer = makeComfort("grain-shimmer", "Grain Shimmer", "Fine, low-contrast film grain that shimmers with the hi-hats.", "grain");
export const edgePeelDrift = makeComfort("edge-peel-drift", "Edge Peel Drift", "Outlines peel off by less than 1% and drift slowly with the bass, softly tinted.", "peel");
export const vocalSwell = makeComfort("vocal-swell", "Vocal Swell", "A gentle warm brightness swell (up to 8%) that follows the vocals, slow in and slower out.", "swell");
