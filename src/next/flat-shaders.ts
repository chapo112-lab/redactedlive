/** Flat filters written for Next. No TV bezel, no strobe, no edge-glow bleed. */

export const LUMA_KEY = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_mode, u_cut;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec4 c = texture(u_texture, v_uv);
  float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
  float a = 1.0;
  if (u_mode > 0.5 && u_mode < 1.5 && l < u_cut) a = 0.0;
  if (u_mode >= 1.5 && l > u_cut) a = 0.0;
  outColor = vec4(c.rgb, a);
}`;

export const BLEND = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform sampler2D u_base;
uniform float u_mode, u_fade;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec3 b = texture(u_base, v_uv).rgb;
  vec4 s = texture(u_texture, v_uv);
  vec3 src = s.rgb;
  vec3 o = src;
  if (u_mode > 0.5 && u_mode < 1.5) o = min(vec3(1.0), b + src);
  else if (u_mode < 2.5 && u_mode >= 1.5) o = vec3(1.0) - (vec3(1.0) - b) * (vec3(1.0) - src);
  else if (u_mode < 3.5 && u_mode >= 2.5) o = b * src;
  else if (u_mode >= 3.5) o = abs(b - src);
  outColor = vec4(mix(b, o, clamp(s.a * u_fade, 0.0, 1.0)), 1.0);
}`;

/** CRT as a flat filter: moving scan lines and a hair of color shift. No curvature, no bezel. */
export const CRT_FLAT = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time, u_amt;
uniform vec2 u_res;
in vec2 v_uv;
out vec4 outColor;
void main() {
  float roll = u_time * 0.15;
  float scan = 0.94 + 0.06 * sin((v_uv.y + roll) * max(u_res.y, 2.0) * 1.5708);
  float shift = 0.0012 * u_amt;
  vec3 c;
  c.r = texture(u_texture, v_uv + vec2(shift, 0.0)).r;
  c.g = texture(u_texture, v_uv).g;
  c.b = texture(u_texture, v_uv - vec2(shift, 0.0)).b;
  c *= mix(1.0, scan, clamp(u_amt, 0.0, 1.0) * 0.7);
  float breathe = 0.97 + 0.03 * sin(u_time * 1.3 + v_uv.y * 4.0);
  c *= mix(1.0, breathe, u_amt);
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/** Grain that stays see-through. u_amt is already capped by the rack. */
export const REAL_STATIC = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time, u_amt;
uniform vec2 u_res;
in vec2 v_uv;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec3 c = texture(u_texture, v_uv).rgb;
  float n = hash(floor(v_uv * u_res) + floor(u_time * 18.0));
  float cap = min(u_amt, 0.42);
  outColor = vec4(mix(c, vec3(n), cap), 1.0);
}`;

/** Trails under the sharp current frame. Edges of the subject stay on the current picture. */
export const GHOST_UNDER = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform sampler2D u_prev;
uniform float u_amt;
uniform vec2 u_res;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec3 now = texture(u_texture, v_uv).rgb;
  vec3 prev = texture(u_prev, v_uv).rgb;
  vec2 px = 1.0 / max(u_res, vec2(2.0));
  float l = dot(now, vec3(0.299, 0.587, 0.114));
  float lx = dot(texture(u_texture, v_uv + vec2(px.x, 0.0)).rgb, vec3(0.299, 0.587, 0.114));
  float ly = dot(texture(u_texture, v_uv + vec2(0.0, px.y)).rgb, vec3(0.299, 0.587, 0.114));
  float edge = smoothstep(0.02, 0.16, abs(l - lx) + abs(l - ly));
  vec3 trail = mix(prev, now, 0.35);
  vec3 ghost = mix(trail, now, edge);
  outColor = vec4(mix(now, ghost, clamp(u_amt, 0.0, 1.0)), 1.0);
}`;

export const PALETTE_TINT = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_amt;
uniform vec3 u_color;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec3 c = texture(u_texture, v_uv).rgb;
  outColor = vec4(mix(c, u_color, clamp(u_amt, 0.0, 1.0) * 0.45), 1.0);
}`;

/** Same gentle limits as Classic nudges: small, always moving, no flash. */
export const NUDGE = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time, u_amt, u_mode, u_drive;
in vec2 v_uv;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 uv = v_uv;
  float k = clamp(u_amt, 0.0, 1.0) * (0.35 + 0.65 * clamp(u_drive, 0.0, 1.0));
  if (u_mode < 0.5) {
    vec3 c = texture(u_texture, uv).rgb;
    outColor = vec4(c * (1.0 + 0.035 * k * sin(u_time * 6.283 * 1.5)), 1.0);
    return;
  }
  if (u_mode < 1.5) {
    vec2 px = 1.0 / vec2(textureSize(u_texture, 0));
    uv += vec2(sin(u_time * 6.283 * 7.0), cos(u_time * 6.283 * 5.0)) * px * 1.5 * k;
  } else if (u_mode < 2.5) {
    uv = (uv - 0.5) * (1.0 - 0.008 * k * (0.5 + 0.5 * sin(u_time * 6.283 * 2.0))) + 0.5;
  } else if (u_mode < 3.5) {
    uv = (uv - 0.5) * (1.0 - 0.015 * k * (0.5 + 0.5 * sin(u_time * 6.283 * 0.5))) + 0.5;
  }
  vec3 c = texture(u_texture, uv).rgb;
  if (u_mode > 3.5) {
    float n = hash(floor(uv * vec2(textureSize(u_texture, 0)) / 1.5) + floor(u_time * 12.0)) - 0.5;
    c += n * 0.03 * k;
  }
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

export const GLITCH_SWAP = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_amt, u_time;
in vec2 v_uv;
out vec4 outColor;
void main() {
  float a = min(u_amt, 0.35);
  float y = floor(v_uv.y * 40.0);
  float slide = sin(u_time * 9.0 + y) * 0.012 * a;
  vec2 uv = v_uv + vec2(slide, 0.0);
  vec3 c;
  c.r = texture(u_texture, uv + vec2(0.004 * a, 0.0)).r;
  c.g = texture(u_texture, uv).g;
  c.b = texture(u_texture, uv - vec2(0.004 * a, 0.0)).b;
  vec3 base = texture(u_texture, v_uv).rgb;
  outColor = vec4(mix(base, c, a), 1.0);
}`;

export const SOLID = `#version 300 es
precision highp float;
uniform vec3 u_color;
in vec2 v_uv;
out vec4 outColor;
void main() { outColor = vec4(u_color, 1.0); }`;

export const NUDGE_MODE: Record<string, number> = { hum: 0, vibrate: 1, pulse: 2, breathe: 3, shimmer: 4 };
export const BLEND_MODE: Record<string, number> = { normal: 0, add: 1, screen: 2, multiply: 3, difference: 4 };
