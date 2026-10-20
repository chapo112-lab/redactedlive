/**
 * Single-effect study looks (v0.13): one effect each, audio-reactive and comfortable.
 * Same comfort rules as comfort-glitches.ts: eased envelopes (attack ≥ 100 ms, release ≥ 250 ms), motion
 * under ~2% of the frame at 0.5–2 Hz, colour/texture nudges only, no strobes, no inverts, no hard cuts.
 * Each look carries a comfort rating shown in its tile tooltip.
 */
import { compile, target, freeTargets, pass, draw, type Target } from "../gl";
import type { Preset, FrameIn, PresetInstance } from "./types";

export type Comfort = "Gentle" | "Medium" | "Bold";
export const COMFORT: Record<string, Comfort> = {};
/** Removed looks and what replaces them in saved takes and templates. */
export const PRESET_RENAMES: Record<string, string> = { "fx-dither-shimmer": "fx-glow" };
export const migrateIds = (json: string) => json.replace(/"fx-dither-shimmer"/g, '"fx-glow"');

const HEAD = `#version 300 es
precision highp float;
uniform sampler2D u_texture;   // current picture
uniform sampler2D u_hist;      // previous output (feedback looks)
uniform float u_time, u_bass, u_mid, u_hi, u_hit, u_lfo, u_snare, u_slow;
in vec2 v_uv;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 hueRot(vec3 c, float a) { const vec3 k = vec3(0.57735); float ca = cos(a); return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca); }
`;

const FX: Record<string, { glsl: string; hist?: boolean }> = {
  // Whole frame breathes in by at most 1.8% with the bass.
  breathe: { glsl: `void main(){ float z = 1.0 - 0.018 * u_bass; vec2 uv = (v_uv - 0.5) * z + 0.5; outColor = vec4(texture(u_texture, uv).rgb, 1.0); }` },
  // Hue drifts slowly; the mids push it a little further (max ~25°).
  hue: { glsl: `void main(){ vec3 c = texture(u_texture, v_uv).rgb; outColor = vec4(clamp(hueRot(c, 0.25 * sin(u_lfo * 0.5) + 0.2 * u_mid), 0.0, 1.0), 1.0); }` },
  // Colour steps soften from 6 to 16 levels with the beat envelope — a gentle posterize pulse.
  poster: { glsl: `void main(){ vec3 c = texture(u_texture, v_uv).rgb; float lv = mix(16.0, 6.0, u_hit); vec3 p = floor(c * lv + 0.5) / lv; outColor = vec4(mix(c, p, 0.75), 1.0); }` },
  // Light slit-scan: each horizontal band reads from a slightly older frame (feedback), max 1% shift.
  slit: { hist: true, glsl: `void main(){ vec3 c = texture(u_texture, v_uv).rgb; float band = floor(v_uv.y * 24.0); float o = (hash(vec2(band, 3.0)) - 0.5) * 0.01 * u_mid; vec3 h = texture(u_hist, v_uv + vec2(o, 0.0)).rgb; outColor = vec4(mix(c, h, 0.45 + 0.2 * u_mid), 1.0); }` },
  // RGB channels offset by ≤ 0.3% and the offset direction rotates slowly with the bass LFO.
  rgbrot: { glsl: `void main(){ float r = 0.0008 + 0.0022 * u_bass; vec2 a = vec2(cos(u_lfo), sin(u_lfo)) * r, b = vec2(cos(u_lfo + 2.094), sin(u_lfo + 2.094)) * r; outColor = vec4(texture(u_texture, v_uv + a).r, texture(u_texture, v_uv + b).g, texture(u_texture, v_uv - a - b).b, 1.0); }` },
  // Soft bloom that swells on snares (≤ +12% glow), eased.
  bloom: { glsl: `void main(){ vec2 px = 1.0 / vec2(textureSize(u_texture, 0)); vec3 c = texture(u_texture, v_uv).rgb, g = vec3(0.0);
    for (int i = 0; i < 8; i++) { float a = float(i) * 0.785; g += texture(u_texture, v_uv + vec2(cos(a), sin(a)) * px * 9.0).rgb; } g /= 8.0;
    vec3 br = max(g - 0.55, 0.0) * 2.2; outColor = vec4(clamp(c + br * (0.06 + 0.12 * u_snare), 0.0, 1.0), 1.0); }` },
  // A few thin vertical slivers sort toward brighter pixels — small, slow, mid-driven.
  sort: { glsl: `void main(){ vec2 px = 1.0 / vec2(textureSize(u_texture, 0)); vec3 c = texture(u_texture, v_uv).rgb; float col = floor(v_uv.x * 120.0);
    float on = step(0.93 - 0.05 * u_mid, hash(vec2(col, floor(u_slow)))); vec3 best = c;
    for (int i = 1; i < 10; i++) { vec3 s = texture(u_texture, v_uv - vec2(0.0, float(i) * px.y * (2.0 + 4.0 * u_mid))).rgb; if (lum(s) > lum(best)) best = s; }
    outColor = vec4(mix(c, best, on * 0.8), 1.0); }` },
  // Glow: a wide, soft bloom. Highlights get a gentle halo (≤ 22%), easing up a touch with the mids. No flashing.
  glow: { glsl: `void main(){ vec2 px = 1.0 / vec2(textureSize(u_texture, 0)); vec3 c = texture(u_texture, v_uv).rgb, g = vec3(0.0); float wsum = 0.0;
    for (int r = 1; r <= 3; r++) for (int i = 0; i < 8; i++) { float a = float(i) * 0.785 + float(r) * 0.39; float w = 1.0 / float(r); g += w * texture(u_texture, v_uv + vec2(cos(a), sin(a)) * px * 7.0 * float(r)).rgb; wsum += w; }
    g /= wsum; vec3 halo = smoothstep(0.35, 1.0, g) * g; outColor = vec4(1.0 - (1.0 - c) * (1.0 - halo * (0.16 + 0.06 * u_mid)), 1.0); }` },
  // Vignette deepens a little on the bass (edges ≤ 22% darker), eased.
  vignette: { glsl: `void main(){ vec3 c = texture(u_texture, v_uv).rgb; vec2 d = v_uv - 0.5; float v = 1.0 - (0.08 + 0.14 * u_bass) * smoothstep(0.1, 0.75, dot(d, d) * 2.4); outColor = vec4(c * v, 1.0); }` },
  // A soft ghost trail: the last frames linger at ≤ 50%, longer on sustained mids.
  ghost: { hist: true, glsl: `void main(){ vec3 c = texture(u_texture, v_uv).rgb; vec3 h = texture(u_hist, (v_uv - 0.5) * 0.997 + 0.5).rgb; outColor = vec4(max(c, h * (0.35 + 0.15 * u_mid)), 1.0); }` },
};

const ease = (cur: number, to: number, dt: number, atk: number, rel: number) => cur + (to - cur) * (1 - Math.exp(-dt / (to > cur ? atk : rel)));

function makeSingle(id: string, name: string, blurb: string, key: string, comfort: Comfort): Preset {
  COMFORT[id] = comfort;
  return {
    id, name, blurb: `${blurb} · Comfort: ${comfort}`, beatZoom: false,
    create(gl) {
      const fx = FX[key]!, P = compile(gl, HEAD + fx.glsl);
      let a: Target, b: Target, n = 0, bass = 0, mid = 0, hi = 0, hit = 0, snare = 0, lfo = 0, slow = 0;
      return {
        resize(W, H) { freeTargets(gl, [a, b]); a = target(gl, W, H); b = target(gl, W, H); },
        render(f: FrameIn) {
          const dt = Math.min(0.1, Math.max(0, f.dt)), k = 0.7 + 0.6 * f.mayhem;
          bass = ease(bass, Math.min(1, f.bass * k), dt, 0.12, 0.45); mid = ease(mid, Math.min(1, f.mid * k), dt, 0.15, 0.5);
          hi = ease(hi, Math.min(1, f.hi * k), dt, 0.1, 0.3); hit = ease(hit, f.beat ? 1 : 0, dt, 0.1, 0.35);
          snare = ease(snare, Math.min(1, (f.hi * 0.6 + f.hit * 0.4) * k), dt, 0.1, 0.4);
          lfo += dt * 2 * Math.PI * (0.5 + 1.5 * bass); slow += dt * 0.7; // slow: sliver pattern changes < 1×/s
          const [prev, next] = ++n % 2 ? [a, b] : [b, a];
          pass(gl, P, f.base.t, next, f.time);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, fx.hist && n > 1 ? prev.t : f.base.t); gl.uniform1i(P.u("u_hist"), 1);
          const s = (u: string, v: number) => gl.uniform1f(P.u(u), v);
          s("u_bass", bass); s("u_mid", mid); s("u_hi", hi); s("u_hit", hit); s("u_snare", snare); s("u_lfo", lfo); s("u_slow", slow);
          draw(gl); gl.activeTexture(gl.TEXTURE0); return next.t;
        },
      };
    },
  };
}

export const SINGLES: Preset[] = [
  makeSingle("fx-bass-breathe", "Bass Breathe", "The frame breathes in under 2% with the bass.", "breathe", "Gentle"),
  makeSingle("fx-hue-drift", "Hue Drift", "Colours drift slowly round the wheel; mids push a little further.", "hue", "Gentle"),
  makeSingle("fx-poster-pulse", "Posterize Pulse", "Colour steps tighten softly on each beat, then relax.", "poster", "Medium"),
  makeSingle("fx-slit-echo", "Slit Echo", "Thin bands lag a moment behind — a light slit-scan time echo.", "slit", "Medium"),
  makeSingle("fx-rgb-orbit", "RGB Orbit", "Hair-thin RGB offset that slowly orbits with the bass.", "rgbrot", "Gentle"),
  makeSingle("fx-snare-bloom", "Snare Bloom", "Highlights glow a little brighter on snares and claps.", "bloom", "Gentle"),
  makeSingle("fx-pixel-sliver", "Pixel Sliver", "A few thin columns pixel-sort toward the light on the mids.", "sort", "Medium"),
  makeSingle("fx-glow", "Glow", "A gentle soft bloom: highlights get a warm halo. No flashing.", "glow", "Gentle"),
  makeSingle("fx-vignette-pulse", "Vignette Pulse", "Edges dim slightly on the bass, like a breathing lens.", "vignette", "Gentle"),
  makeSingle("fx-ghost-trail", "Ghost Trail", "Soft trails linger behind moving shapes; longer on held notes.", "ghost", "Bold"),
];

// ---- Nested presets: layer or sequence singles ----
/** Run looks in series: each one's output is the next one's picture. */
export function makeStack(id: string, name: string, blurb: string, parts: Preset[], comfort: Comfort): Preset {
  COMFORT[id] = comfort;
  return {
    id, name, blurb: `${blurb} · Comfort: ${comfort}`, beatZoom: false,
    create(gl) {
      const inst = parts.map((p) => p.create(gl));
      return {
        resize(W, H) { inst.forEach((i) => i.resize(W, H)); },
        render(f) { let t = f.base.t; for (const i of inst) t = i.render({ ...f, base: { t, f: null as unknown as WebGLFramebuffer } }); return t; },
      };
    },
  };
}
const MIX = `#version 300 es
precision highp float; uniform sampler2D u_texture; uniform sampler2D u_texture2; uniform float u_w; in vec2 v_uv; out vec4 outColor;
void main(){ outColor = vec4(mix(texture(u_texture, v_uv).rgb, texture(u_texture2, v_uv).rgb, u_w), 1.0); }`;
/** Sequence looks: switch every `beats` beats with a 1-beat eased crossfade. */
export function makeChain(id: string, name: string, blurb: string, parts: Preset[], beats: number, comfort: Comfort): Preset {
  COMFORT[id] = comfort;
  return {
    id, name, blurb: `${blurb} · Comfort: ${comfort}`, beatZoom: false,
    create(gl) {
      const inst: PresetInstance[] = parts.map((p) => p.create(gl)), P = compile(gl, MIX);
      let out: Target, idx = 0, prev = -1, w = 1, beatsIn = 0, period = 0.5, lastBeatT = -1;
      return {
        resize(W, H) { inst.forEach((i) => i.resize(W, H)); freeTargets(gl, [out]); out = target(gl, W, H); },
        render(f) {
          if (f.beat) { if (lastBeatT >= 0) { const g = f.time - lastBeatT; if (g > 0.25 && g < 1.5) period = period * 0.7 + g * 0.3; } lastBeatT = f.time;
            if (++beatsIn >= beats) { beatsIn = 0; prev = idx; idx = (idx + 1) % inst.length; w = 0; } }
          w = Math.min(1, w + f.dt / period);
          const tb = inst[idx]!.render(f);
          if (w >= 1 || prev < 0) return tb;
          const ta = inst[prev]!.render(f);
          pass(gl, P, ta, out, f.time); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tb); gl.uniform1i(P.u("u_texture2"), 1);
          gl.uniform1f(P.u("u_w"), w * w * (3 - 2 * w)); draw(gl); gl.activeTexture(gl.TEXTURE0); return out.t;
        },
      };
    },
  };
}
const S = (id: string) => SINGLES.find((p) => p.id === id)!;
export const NESTED: Preset[] = [
  makeStack("nest-soft-lens", "Soft Lens (stack)", "Bass Breathe → Snare Bloom → Vignette Pulse, layered.", [S("fx-bass-breathe"), S("fx-snare-bloom"), S("fx-vignette-pulse")], "Gentle"),
  makeStack("nest-retro-tv", "Retro TV (stack)", "Posterize Pulse → RGB Orbit, layered.", [S("fx-poster-pulse"), S("fx-rgb-orbit")], "Medium"),
  makeChain("nest-bar-tour", "Bar Tour (chain)", "Changes look every 4 bars: Hue Drift → Slit Echo → Pixel Sliver → Ghost Trail.", [S("fx-hue-drift"), S("fx-slit-echo"), S("fx-pixel-sliver"), S("fx-ghost-trail")], 16, "Medium"),
  makeChain("nest-bar-pulse", "Bar Pulse (chain)", "Swaps every bar between Bass Breathe+Bloom and RGB Orbit+Vignette.", [makeStack("nest-bp-a", "a", "", [S("fx-bass-breathe"), S("fx-snare-bloom")], "Gentle"), makeStack("nest-bp-b", "b", "", [S("fx-rgb-orbit"), S("fx-vignette-pulse")], "Gentle")], 4, "Gentle"),
];
