/**
 * Electric Edge: the picture's outlines become thin, jagged, wiggly electric
 * lines, like a flat sound wave coming alive. Built on openmosh's
 * "electric-veins" (src/lib/gl/novel-shaders.ts: Sobel edges + jitter + glow),
 * extended with a waveform/noise displacement along the edges, a slight RGB
 * split and tiny crackle sparks. Guitar-range energy (800 Hz–5 kHz) drives it.
 */
import { compile, target, freeTargets, pass, draw, type Target } from "../gl";
import type { Preset } from "./types";

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time;
uniform float u_amp;    // wiggle size in px (follows mids)
uniform float u_sizzle; // 0..1 guitar sizzle
uniform float u_hit;    // beat envelope
uniform float u_amount; // line brightness
in vec2 v_uv;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float sobelAt(vec2 uv, vec2 px) {
  float tl = lum(texture(u_texture, uv + px * vec2(-1.0, 1.0)).rgb);
  float t  = lum(texture(u_texture, uv + px * vec2(0.0, 1.0)).rgb);
  float tr = lum(texture(u_texture, uv + px * vec2(1.0, 1.0)).rgb);
  float l  = lum(texture(u_texture, uv + px * vec2(-1.0, 0.0)).rgb);
  float r  = lum(texture(u_texture, uv + px * vec2(1.0, 0.0)).rgb);
  float bl = lum(texture(u_texture, uv + px * vec2(-1.0, -1.0)).rgb);
  float b  = lum(texture(u_texture, uv + px * vec2(0.0, -1.0)).rgb);
  float br = lum(texture(u_texture, uv + px * vec2(1.0, -1.0)).rgb);
  float gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
  float gy = -bl - 2.0 * b - br + tl + 2.0 * t + tr;
  return length(vec2(gx, gy));
}
// The "sound wave": a sum of travelling sines plus stepped noise, so lines wiggle and jag.
vec2 wave(vec2 uv, vec2 res) {
  vec2 p = uv * res;
  float t = u_time;
  float w = sin(p.y * 0.09 + t * 7.0) * 0.55 + sin(p.y * 0.23 - t * 11.0) * 0.3 + sin(p.x * 0.05 + t * 3.0) * 0.25;
  float h = sin(p.x * 0.11 + t * 9.0) * 0.55 + sin(p.x * 0.27 + t * 13.0) * 0.3 + sin(p.y * 0.04 - t * 4.0) * 0.25;
  float fr = floor(t * 24.0);
  vec2 q = floor(p.yx / 3.0); vec2 jag = vec2(hash(vec2(q.x, fr)), hash(vec2(q.y, fr + 7.3))) - 0.5;
  return (vec2(w, h) + jag * (0.25 + 0.7 * u_sizzle)) * u_amp;
}
void main() {
  vec2 res = vec2(textureSize(u_texture, 0));
  vec2 px = 1.0 / res;
  vec3 c = texture(u_texture, v_uv).rgb;
  vec2 d = wave(v_uv, res) * px;
  float thr = 0.42;
  // Thin core line from the displaced edge, with a hair of RGB split.
  float split = (0.6 + 2.2 * u_sizzle) ;
  float eR = sobelAt(v_uv + d + vec2(split, 0.0) * px, px);
  float eG = sobelAt(v_uv + d, px);
  float eB = sobelAt(v_uv + d - vec2(split, 0.0) * px, px);
  vec3 core = vec3(smoothstep(thr, thr + 0.18, eR), smoothstep(thr, thr + 0.18, eG), smoothstep(thr, thr + 0.18, eB));
  // Faint glow: wider, softer sample of the same displaced edge.
  float glow = 0.0;
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 1.5708 + 0.785;
    glow += smoothstep(thr * 0.6, thr + 0.3, sobelAt(v_uv + d + vec2(cos(a), sin(a)) * px * 3.0, px));
  }
  glow *= 0.25;
  vec3 tint = vec3(0.62, 0.86, 1.0);
  // Tiny crackle sparks that only live on edges, more when the guitar sizzles.
  float fr = floor(u_time * 30.0);
  vec2 cell = floor(v_uv * res / 3.0);
  float spark = step(1.0 - (0.004 + 0.05 * u_sizzle + 0.03 * u_hit), hash(cell + fr)) * smoothstep(thr, thr + 0.3, eG);
  vec3 o = c * (1.0 - 0.18 * u_amount);
  o += (core * tint * 1.15 + glow * tint * (0.25 + 0.45 * u_sizzle) + spark * vec3(1.0)) * u_amount;
  outColor = vec4(clamp(o, 0.0, 1.0), 1.0);
}`;

export const electricEdge: Preset = {
  id: "electric-edge", name: "Electric Edge",
  blurb: "Edges turn into thin, wiggly electric lines; guitars and solos make them sizzle.",
  beatZoom: false,
  create(gl) {
    const P = compile(gl, FRAG);
    let out: Target, env = 0;
    return {
      resize(W, H) { freeTargets(gl, [out]); out = target(gl, W, H); },
      render(f) {
        if (f.beat) env = 1;
        env *= Math.exp(-f.dt / 0.15);
        const m = f.mayhem, k = m < 0.45 ? 0.6 + (m / 0.45) * 0.4 : 1 + ((m - 0.45) / 0.55) * 0.8;
        const sizzle = Math.min(1, f.mid * 1.1 + f.burst * 0.6);
        pass(gl, P, f.base.t, out, f.time);
        gl.uniform1f(P.u("u_amp"), (0.6 + 3.4 * sizzle + 0.8 * env) * k); // calm ≈ 0.6 px, solo ≈ 4 px
        gl.uniform1f(P.u("u_sizzle"), sizzle);
        gl.uniform1f(P.u("u_hit"), env);
        gl.uniform1f(P.u("u_amount"), Math.min(1, (0.6 + 0.3 * sizzle) * Math.min(1.25, k)));
        draw(gl); return out.t;
      },
    };
  },
};
