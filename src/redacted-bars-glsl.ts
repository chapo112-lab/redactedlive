/**
 * REDACTED Glitch bar-slice + hidden-word pass (v0.24).
 * Thick short horizontal RGB-split bars (never full-width) with soft ends and optional
 * magenta/cyan hairlines. Hidden "REDACTED" is sampled from u_word (R = alpha), clipped
 * to the bar bands by the host when baking the atlas. Comfort: flicker is a soft sine
 * envelope (≤ 2.5 Hz), not a hard strobe.
 */
export const REDACTED_BARS_GLSL = `
uniform vec2 u_resolution;
uniform float u_amount;
uniform float u_rgbOffset;
uniform float u_flicker;
uniform float u_hidden;
uniform float u_reveal;
uniform int u_barN;
uniform float u_barY[7];
uniform float u_barH[7];
uniform float u_barX0[7];
uniform float u_barW[7];
uniform float u_barDx[7];
uniform float u_barPhase[7];
uniform sampler2D u_word;
float rb_h(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  vec4 src = texture(u_texture, v_uv);
  vec2 R = u_resolution;
  vec2 px = v_uv * R;
  vec3 o = src.rgb;
  float s = R.x / 1080.0;
  for (int i = 0; i < 7; i++) {
    if (i >= u_barN) break;
    float y0 = u_barY[i], h = u_barH[i], x0 = u_barX0[i], bw = u_barW[i];
    float phase = u_barPhase[i];
    float env = 0.5 + 0.5 * sin(6.2831853 * (u_flicker * u_time + phase));
    if (u_flicker > 0.01 && env < 0.22) continue;
    float alpha = u_flicker > 0.01 ? (0.55 + 0.45 * env) : 1.0;
    alpha *= clamp(u_amount, 0.0, 1.0);
    if (px.y < y0 || px.y >= y0 + h || px.x < x0 || px.x >= x0 + bw) continue;
    float local = (px.x - x0) / max(bw, 1.0);
    float edge = max(4.0 * s, bw * 0.10);
    float fade = smoothstep(0.0, edge / max(bw, 1.0), local) * (1.0 - smoothstep(1.0 - edge / max(bw, 1.0), 1.0, local));
    float dx = u_barDx[i] * (1.35 + 1.4 * u_amount) * (u_rgbOffset / 8.0);
    float du = dx / R.x;
    float r = texture(u_texture, v_uv + vec2(du, 0.0)).r;
    float g = texture(u_texture, v_uv + vec2(du * 0.35, 0.0)).g;
    float b = texture(u_texture, v_uv - vec2(du, 0.0)).b;
    vec3 split = vec3(r, g, b);
    o = mix(o, split, fade * alpha);
    // thin magenta/cyan hairline on the bar edges
    float hair = min(2.0 * s, h * 0.35);
    float onHair = step(px.y, y0 + hair) + step(y0 + h - hair, px.y);
    if (onHair > 0.5 && rb_h(vec2(float(i), y0)) > 0.3) {
      vec3 col = rb_h(vec2(float(i) + 2.1, y0)) > 0.5 ? vec3(1.0, 0.2, 0.85) : vec3(0.15, 0.95, 1.0);
      o = mix(o, min(vec3(1.0), o * 0.4 + col * 0.75), fade * 0.85 * alpha);
    }
  }
  // Hidden REDACTED (or reveal) from word atlas
  float m = texture(u_word, v_uv).r;
  if (m > 0.02 && (u_hidden > 0.001 || u_reveal > 0.5)) {
    float dx = max(1.0, u_rgbOffset * (u_reveal > 0.5 ? 1.0 : 0.45));
    float du = dx / R.x;
    if (u_reveal > 0.5) {
      float lum = 0.32;
      o.r = clamp(o.r + texture(u_word, v_uv + vec2(du, 0.0)).r * lum, 0.0, 1.0);
      o.b = clamp(o.b + texture(u_word, v_uv - vec2(du, 0.0)).r * lum, 0.0, 1.0);
      o.g = clamp(o.g - m * lum * 0.35, 0.0, 1.0);
    } else {
      float lum = 0.008 + 0.014 * clamp(u_hidden, 0.0, 1.0);
      vec3 disp = texture(u_texture, v_uv + vec2(du * m, 0.0)).rgb;
      o = mix(o, disp, m * 0.55);
      o.r = clamp(o.r + texture(u_word, v_uv + vec2(du, 0.0)).r * lum * 1.1, 0.0, 1.0);
      o.g = clamp(o.g + m * lum * 0.4, 0.0, 1.0);
      o.b = clamp(o.b + texture(u_word, v_uv - vec2(du, 0.0)).r * lum * 1.1, 0.0, 1.0);
      o = clamp(o - m * lum * 0.55, 0.0, 1.0);
    }
  }
  outColor = vec4(clamp(o, 0.0, 1.0), src.a);
}
`;
