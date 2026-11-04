/**
 * Edge Glitch shader body (shared by redactedMosh and redactedLive).
 * Magenta/cyan horizontal streaks + RGB slivers bleed outward from the subject's outline after a
 * small gap. Strength pushes streaks and slivers into the subject. Variety: streaks clump in
 * clusters (slow noise down the frame) and a few rows become long, thick "tears".
 * Expects the host header to declare: sampler2D u_texture, float u_time, in vec2 v_uv, out vec4 outColor.
 * u_egMask: subject mask (R channel, 1 = subject) sampled with the same uv as u_texture.
 * u_seed is chosen by the host and changes at most ~2.5x a second (comfort cap < 3/s).
 */
export const EDGE_GLITCH_GLSL = `
uniform sampler2D u_egMask;
uniform vec2 u_resolution;
uniform float u_strength;
uniform float u_gap;
uniform float u_length;
uniform float u_density;
uniform float u_tears;
uniform float u_slivers;
uniform float u_seed;
uniform float u_grad;
uniform float u_srcMix;
uniform float u_anywhere;
uniform float u_rgbBoost;
uniform vec3 u_pal[6];
uniform int u_palN;
float eg_h(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float eg_noise(float y) { float i = floor(y), f = fract(y); f = f * f * (3.0 - 2.0 * f); return mix(eg_h(vec2(i, u_seed * 0.37)), eg_h(vec2(i + 1.0, u_seed * 0.37)), f); }
float eg_m(vec2 uv) { return step(0.5, texture(u_egMask, clamp(uv, 0.0, 1.0)).r); }
vec3 eg_pal(float i) { int n = max(u_palN, 1); int k = int(mod(i, float(n))); vec3 c = u_pal[0];
  for (int j = 0; j < 6; j++) if (j == k) c = u_pal[j]; return c; }
void main() {
  vec4 src = texture(u_texture, v_uv);
  vec2 R = u_resolution;
  vec2 px = v_uv * R;
  float s = R.x / 800.0;
  float gap = u_gap * s, len = u_length * s;
  float depth = pow(u_strength, 1.5) * 0.35 * min(R.x, R.y);
  float m0 = eg_m(v_uv);
  // March along the row to the nearest outline on each side.
  float reach = max(gap + len * (1.0 + 2.0 * u_tears), depth + 12.0 * s);
  float stepPx = max(1.0, reach / 56.0);
  float dL = 1e5, dR = 1e5;
  for (int i = 1; i <= 56; i++) {
    float d = float(i) * stepPx;
    if (dL > 1e4 && eg_m(v_uv - vec2(d / R.x, 0.0)) != m0) dL = d;
    if (dR > 1e4 && eg_m(v_uv + vec2(d / R.x, 0.0)) != m0) dR = d;
  }
  float D = min(dL, dR);
  float side = dL < dR ? -1.0 : 1.0; // which side the outline is on
  vec3 o = src.rgb;
  // 1) RGB slivers: thin horizontal bands where red/blue split, in a band around the outline.
  float inBand = m0 < 0.5 ? step(D, gap + len * 0.4) : step(D, 3.0 * s + depth);
  if (D > 1e4) inBand = 0.0;
  float sh = max(1.0, 2.0 * s);
  float srow = floor(px.y / sh);
  float sb = eg_h(vec2(srow, u_seed + 11.0));
  float clump = eg_noise(px.y / (60.0 * s) + u_seed);
  if (inBand > 0.5 && u_slivers > 0.0 && sb < 0.35 * u_density * u_slivers * (0.5 + u_strength) * (0.4 + 1.2 * clump)) {
    float dx = (3.0 + eg_h(vec2(srow, u_seed + 5.0)) * 30.0 * s * (0.3 + u_strength) * (0.55 + 0.9 * u_rgbBoost)) / R.x;
    o.r = texture(u_texture, v_uv - vec2(dx, 0.0)).r;
    o.b = texture(u_texture, v_uv + vec2(dx, 0.0)).b;
  }
  // 2) Streaks: two row sizes (fine lines + thick tears), each row gets its own gap, length, colour.
  vec3 glow = vec3(0.0);
  if (D < 1e4) {
    for (int layer = 0; layer < 2; layer++) {
      float th = layer == 0 ? max(1.0, 1.4 * s) : max(2.0, 4.0 * s);
      float row = floor(px.y / th);
      vec2 key = vec2(row, u_seed * 3.1 + float(layer) * 17.0 + (side > 0.0 ? 0.0 : 101.0));
      float r1 = eg_h(key), r2 = eg_h(key + 1.7), r3 = eg_h(key + 3.3), r4 = eg_h(key + 5.9);
      bool tear = layer == 1;
      float clusterP = 0.25 + 0.95 * smoothstep(0.35, 0.85, eg_noise(px.y / (45.0 * s) + u_seed * 1.3 + float(layer) * 9.0));
      float p, g, L;
      if (m0 < 0.5) {
        p = tear ? 0.045 * u_density * u_tears : 0.32 * u_density * clusterP;
        g = gap * (0.6 + r2);
        L = len * (0.15 + 0.85 * r3 * r3) * (tear ? 1.6 + 1.4 * r4 : 1.0);
      } else {
        p = (tear ? 0.03 * u_tears : 0.25 * clusterP) * u_density * u_strength;
        g = r2 * 4.0 * s;
        L = min(len * r3 * r3 * (0.3 + u_strength) * (tear ? 1.8 : 1.0), depth + 8.0 * s);
      }
      if (r1 > p || L < 1.0) continue;
      float t = (D - g) / L;
      if (t < 0.0 || t > 1.0) continue;
      float fade = pow(1.0 - t, 1.3) * (0.5 + 0.5 * r4);
      float ci = floor(r2 * 97.0);
      vec3 col = mix(eg_pal(ci), eg_pal(ci + 1.0), clamp(t * u_grad, 0.0, 1.0));
      // Some rows carry the picture's own colour from the outline instead of the palette.
      if (r3 > 1.0 - u_srcMix) col = texture(u_texture, v_uv + vec2(side * D / R.x, 0.0)).rgb;
      glow = max(glow, col * fade * (tear ? 1.0 : 0.95));
    }
  }
  // Anywhere mode: sparse full-frame RGB hairlines (kept quieter than edge band).
  if (u_anywhere > 0.5 && u_slivers > 0.0) {
    float sh2 = max(1.0, 2.0 * s);
    float srow2 = floor(px.y / sh2);
    float sb2 = eg_h(vec2(srow2, u_seed + 41.0));
    if (sb2 < 0.045 * u_density * u_slivers * (0.35 + u_strength)) {
      float dx2 = (2.0 + eg_h(vec2(srow2, u_seed + 7.0)) * (8.0 + 20.0 * u_rgbBoost) * s) / R.x;
      o.r = texture(u_texture, v_uv - vec2(dx2, 0.0)).r;
      o.b = texture(u_texture, v_uv + vec2(dx2, 0.0)).b;
    }
  }
  o = 1.0 - (1.0 - o) * (1.0 - glow);
  outColor = vec4(clamp(o, 0.0, 1.0), src.a);
}
`;
