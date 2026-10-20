/**
 * Ghost Peel, ported from openmosh:
 *  - color-peel: src/lib/gl/novel-shaders.ts ("color-peel"), trimmed to the
 *    straight-line / angle mode with edge-only lines (the Ghost Peel preset).
 *  - ghost:      src/lib/gl/ghost-shader.ts, unchanged math.
 * In Ghost Peel, Color Peel runs only inside the ghost plate, so the subject stays clean.
 */
export const VERT = `#version 300 es
layout(location = 0) in vec2 a_position;
out vec2 v_uv;
uniform float u_flipY;
void main() {
  gl_Position = vec4(a_position.x, a_position.y * u_flipY, 0.0, 1.0);
  v_uv = a_position * 0.5 + 0.5;
}`;

const H = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time;
in vec2 v_uv;
out vec4 outColor;
`;

/** Cover-fit the picture into the stage, with a tiny beat "punch" zoom. */
export const COVER = H + `
uniform vec2 u_res;
uniform vec2 u_img;
uniform float u_zoom;
void main() {
  float sa = u_res.x / u_res.y, ia = u_img.x / u_img.y;
  vec2 uv = v_uv - 0.5;
  if (ia > sa) uv.x *= sa / ia; else uv.y *= ia / sa;
  uv = uv / u_zoom + 0.5;
  uv.y = 1.0 - uv.y;
  outColor = vec4(texture(u_texture, uv).rgb, 1.0);
}`;

export const PEEL = H + `
uniform float u_amount;
uniform float u_offset;
uniform float u_zap;
uniform float u_hit;
uniform float u_angle;
uniform float u_palette;
uniform float u_edgeOnly;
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
void pal(float p, out vec3 a, out vec3 b) {
  if (p < 0.5) { a = vec3(1.0, 0.0, 0.0); b = vec3(0.0, 0.35, 1.0); }
  else if (p < 1.5) { a = vec3(0.0, 1.0, 1.0); b = vec3(1.0, 0.0, 1.0); }
  else if (p < 2.5) { a = vec3(0.62, 0.25, 1.0); b = vec3(0.0, 0.95, 0.8); }
  else { a = vec3(1.0, 0.68, 0.05); b = vec3(1.0, 0.08, 0.12); }
}
void main() {
  vec2 res = vec2(textureSize(u_texture, 0));
  vec2 px = 1.0 / res;
  vec4 base = texture(u_texture, v_uv);
  vec3 ca; vec3 cb; pal(u_palette, ca, cb);
  // Live: the hit envelope comes straight from the beat detector (zap length 0 = hits only).
  float env = clamp(u_hit, 0.0, 1.0);
  float big = env * env;
  float reach = u_offset + u_zap * big;
  float rad = u_angle * 3.14159265 / 180.0;
  vec2 dir = vec2(cos(rad), -sin(rad));
  vec2 d = dir * reach * px;
  vec3 o;
  if (u_edgeOnly > 0.5) {
    float ea = clamp(sobelAt(v_uv + d, px) * 1.6, 0.0, 1.0);
    float eb = clamp(sobelAt(v_uv - d, px) * 1.6, 0.0, 1.0);
    float here = clamp(sobelAt(v_uv, px) * 1.6, 0.0, 1.0);
    vec3 fringe = (ca * ea + cb * eb) * (1.0 - 0.6 * here);
    o = base.rgb + fringe * u_amount;
  } else {
    float lm = lum(base.rgb);
    float la = lum(texture(u_texture, v_uv + d).rgb);
    float lb = lum(texture(u_texture, v_uv - d).rgb);
    o = base.rgb + (ca * (la - lm) + cb * (lb - lm)) * u_amount * 1.4;
  }
  outColor = vec4(clamp(o, 0.0, 1.0), base.a);
}`;

export const GHOST = H + `
uniform float u_echoes;
uniform float u_trail;
uniform float u_angle;
uniform float u_spread;
uniform float u_decay;
uniform float u_drift;
uniform float u_palette;
uniform float u_blend;
uniform float u_static;
uniform float u_chroma;
uniform float u_opacity;
uniform float u_hit;
uniform float u_intensity;
uniform sampler2D u_texture2;
uniform sampler2D u_history;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 hsv(float h) {
  vec3 p = abs(fract(vec3(h) + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return clamp(p - 1.0, 0.0, 1.0);
}
vec3 foil(float pal, float t) {
  if (pal < 0.5) return hsv(fract(t));
  if (pal < 1.5) return mix(vec3(0.65, 0.92, 1.0), vec3(0.72, 0.35, 1.0), fract(t));
  if (pal < 2.5) return mix(vec3(1.0, 0.42, 0.12), vec3(1.0, 0.86, 0.35), fract(t));
  if (pal < 3.5) return vec3(step(0.5, fract(t)));
  return mix(vec3(0.15, 1.0, 0.45), vec3(1.0, 0.08, 0.72), fract(t));
}
vec3 blendMode(vec3 base, vec3 src, float a, float mode) {
  vec3 m;
  if (mode < 0.5) m = 1.0 - (1.0 - base) * (1.0 - src);
  else if (mode < 1.5) m = base + src;
  else if (mode < 2.5) m = mix(base, sqrt(max(base, vec3(0.0)) * max(src, vec3(0.0))), 0.85);
  else if (mode < 3.5) {
    vec3 lo = 2.0 * base * src;
    vec3 hi = 1.0 - 2.0 * (1.0 - base) * (1.0 - src);
    m = mix(lo, hi, step(vec3(0.5), base));
  } else m = src;
  return mix(base, clamp(m, 0.0, 1.0), a);
}
void main() {
  vec2 res = vec2(textureSize(u_texture, 0));
  vec4 crisp = texture(u_texture, v_uv);
  float amp = clamp(u_intensity, 0.0, 1.0);
  float echoes = clamp(floor(u_echoes + 0.5), 1.0, 5.0);
  float ang = radians(u_angle);
  vec2 dir = vec2(cos(ang), -sin(ang));
  float spread = u_spread * (0.65 + 0.35 * amp);
  vec3 ghosts = vec3(0.0);
  vec2 firstOff = dir * spread / res;
  for (int i = 0; i < 5; i++) {
    if (float(i) >= echoes) break;
    float n = float(i);
    vec2 off = dir * spread * (n + 1.0) / res;
    vec2 uvP = clamp(v_uv - off, 0.002, 0.998);
    vec2 uvH = clamp(v_uv - off * (1.0 + u_trail * 1.6), 0.002, 0.998);
    vec3 plate = texture(u_texture2, uvP).rgb;
    vec3 prev = texture(u_history, uvH).rgb;
    vec3 clean = texture(u_texture, uvP).rgb;
    vec3 s = mix(clean, plate, amp);
    s = mix(s, prev, clamp(u_trail, 0.0, 1.0) * (0.45 + 0.12 * n));
    float c = u_chroma * (1.5 + n) / max(res.x, 1.0);
    s.r = mix(s.r, texture(u_texture2, clamp(uvP + vec2(c, 0.0), 0.002, 0.998)).r, 0.8);
    s.b = mix(s.b, texture(u_texture2, clamp(uvP - vec2(c, 0.0), 0.002, 0.998)).b, 0.8);
    float sweep = v_uv.x * 0.35 + v_uv.y * 0.2 + u_time * u_drift * 0.17 + n * 0.16;
    if (u_palette > 2.5 && u_palette < 3.5) {
      float th = 0.48 + 0.08 * sin(u_time * max(u_drift, 0.15) + n);
      s = vec3(step(th, lum(s)));
    } else {
      vec3 tint = foil(u_palette, sweep);
      s = mix(s, clamp(s * tint + tint * 0.14, 0.0, 1.0), 0.78);
    }
    float nz = hash(floor(v_uv * res * 0.5) + vec2(n, floor(u_time * 24.0)));
    s += (nz - 0.5) * u_static * 0.65;
    float a = u_opacity * amp * pow(clamp(u_decay, 0.15, 0.95), n) * (0.72 + 0.28 * u_hit);
    ghosts = blendMode(ghosts, clamp(s, 0.0, 1.0), clamp(a, 0.0, 1.0), u_blend);
  }
  vec3 echo0 = texture(u_texture2, clamp(v_uv - firstOff, 0.002, 0.998)).rgb;
  float fringe = smoothstep(0.02, 0.22, abs(lum(echo0) - lum(crisp.rgb)));
  float hold = mix(0.9, 0.4, fringe);
  hold = mix(hold, hold * 0.78, u_hit * 0.55);
  hold = mix(1.0, hold, clamp(u_opacity * amp * 1.35, 0.0, 1.0));
  vec3 rgb = mix(ghosts, crisp.rgb, hold);
  outColor = vec4(clamp(rgb, 0.0, 1.0), crisp.a);
}`;

export const BLIT = H + `void main() { outColor = texture(u_texture, v_uv); }`;

/**
 * Buzzy static: fine grain, horizontal scan buzz, bass hum shimmer, beat buzz
 * flash and tiny electric zap crackles driven by hi-hat / sizzle energy.
 * One pass with fixed cost (~10 texture-free hashes per pixel, 1 texture read
 * + 2 for the buzz offset), so it stays 60 fps friendly.
 */
export const STATIC = H + `
uniform float u_amt;   // 0..1 static amount (slider × Calm↔Mayhem)
uniform float u_hi;    // 0..1 high-frequency crackle energy
uniform float u_beat;  // 0..1 beat buzz flash envelope
uniform float u_bass;  // 0..1 low hum
uniform float u_burst; // 0..1 Z pad burst
float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec2 res = vec2(textureSize(u_texture, 0));
  vec2 px = v_uv * res;
  float amt = clamp(u_amt + u_burst * 0.8, 0.0, 1.5);
  float fr = floor(u_time * 30.0);
  // Scan buzz: a few thin rows per frame jitter sideways a hair and brighten.
  float row = floor(px.y / 2.0);
  float rowN = h1(vec2(row, fr));
  float buzzRow = step(1.0 - (0.015 + 0.05 * u_beat + 0.06 * u_burst) * amt, rowN);
  float hum = sin(px.y * 0.35 + u_time * 50.0) * u_bass * amt;
  float xoff = (buzzRow * (rowN - 0.5) * 14.0 + hum * 1.2) / res.x;
  vec3 c = texture(u_texture, v_uv + vec2(xoff, 0.0)).rgb;
  // Buzzed rows split colour slightly, like an electric fringe.
  if (buzzRow > 0.5) {
    c.r = texture(u_texture, v_uv + vec2(xoff + 2.0 / res.x, 0.0)).r;
    c += vec3(0.55, 0.8, 1.0) * 0.12 * amt;
  }
  // Fine grain (a sizzle that thickens with highs).
  float g = h1(floor(px) + vec2(fr * 1.7, fr * 3.1)) - 0.5;
  c += g * (0.05 + 0.07 * u_hi + 0.06 * u_burst) * amt;
  // Faint scanlines + bass hum shimmer.
  c *= 1.0 - 0.06 * amt * step(0.5, fract(px.y * 0.5));
  c += vec3(0.3, 0.5, 1.0) * hum * 0.035;
  // Beat buzz flash: a quick cool lift.
  c += vec3(0.75, 0.88, 1.0) * u_beat * u_beat * 0.1 * amt;
  // Zap crackles: tiny jagged sparks in random cells, more with highs.
  vec2 cellSz = vec2(64.0, 40.0);
  vec2 cell = floor(px / cellSz);
  float zf = floor(u_time * 24.0);
  float chance = (u_hi * 0.09 + u_burst * 0.2 + 0.004) * amt;
  if (h1(cell + vec2(zf * 0.37, zf)) < chance) {
    vec2 q = fract(px / cellSz);
    float len = 0.35 + 0.5 * h1(cell + zf + 3.0);
    float x0 = 0.5 - len * 0.5;
    if (q.x > x0 && q.x < x0 + len) {
      float seg = floor(q.x * 9.0);
      float y = 0.5 + (h1(vec2(seg, zf) + cell) - 0.5) * 0.5;
      float y2 = 0.5 + (h1(vec2(seg + 1.0, zf) + cell) - 0.5) * 0.5;
      float yy = mix(y, y2, fract(q.x * 9.0));
      float d = abs(q.y - yy) * cellSz.y;
      float core = smoothstep(1.2, 0.0, d), glow = smoothstep(5.0, 0.0, d) * 0.35;
      c += vec3(0.7, 0.9, 1.0) * (core + glow) * (0.6 + 0.4 * u_hi);
    }
  }
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/** Lyric card: contain-fit, straight alpha; u_bgOn paints u_bg behind it (else see-through over the look). */
export const CARD = H + `
uniform vec2 u_res;
uniform vec2 u_img;
uniform vec3 u_bg;
uniform float u_bgOn;
uniform float u_pscale; // Lyric Pulse: 1 = still
uniform float u_pgain;
void main() {
  float sa = u_res.x / u_res.y, ia = u_img.x / u_img.y;
  vec2 uv = (v_uv - 0.5) / max(u_pscale, 0.5);
  if (ia > sa) uv.y *= ia / sa; else uv.x *= sa / ia;
  uv += 0.5; uv.y = 1.0 - uv.y;
  vec4 c = (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? vec4(0.0) : texture(u_texture, uv);
  c.rgb = min(c.rgb * max(u_pgain, 1.0), vec3(1.0));
  outColor = u_bgOn > 0.5 ? vec4(mix(u_bg, c.rgb, c.a), 1.0) : c;
}`;

/** Lyric layer composite: an effect rendered on the lyric card alone, laid over the background.
 * Keeps the card's own alpha; effect light that spills past the card (ghosts, peels) shows too. */
export const LYR_COMP = H + `
uniform sampler2D u_mask;
void main() {
  vec3 c = texture(u_texture, v_uv).rgb;
  float a = texture(u_mask, v_uv).a;
  float spill = smoothstep(0.06, 0.35, max(c.r, max(c.g, c.b)));
  outColor = vec4(c, max(a, spill));
}`;
