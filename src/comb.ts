/**
 * Static Comb (v0.17): jagged per-line displacement (saw-tooth static edges) applied ONLY to the
 * shape / sticker layer (Motion Path shapes and Grok Bot Static graphics), never the whole picture.
 * Pure: works on RGBA buffers, so it runs the same live, in export and in tests.
 *   dir   horizontal | vertical | inward | outward | radial | spiral
 *   mask  shape (whole shape) | outline (band hugging the edge, width px) | peel-line (leading edge of
 *         the color peel) | peel (all peel layers)
 * Strength follows bass or the beat; the jag pattern only re-rolls on a "kick" and kicks are spaced
 * ≥ 0.36 s apart, so the static can never change more than ~2.8 times a second (comfort cap < 3/s).
 */
export type CombDir = "horizontal" | "vertical" | "inward" | "outward" | "radial" | "spiral";
export type CombMask = "shape" | "outline" | "peel-line" | "peel";
export interface CombState { on: boolean; dir: CombDir; mask: CombMask; band: number; follow: "bass" | "beat"; amount: number }
export const COMB_OFF: CombState = { on: false, dir: "horizontal", mask: "outline", band: 14, follow: "bass", amount: 0.6 };
export const COMB_DIRS: CombDir[] = ["horizontal", "vertical", "inward", "outward", "radial", "spiral"];
export const COMB_MASKS: CombMask[] = ["shape", "outline", "peel-line", "peel"];
export const MIN_KICK_GAP = 0.36;
export const PEEL_COLORS: [number, number, number][] = [[170, 110, 255], [240, 240, 255], [255, 210, 70]];

const hash = (n: number) => { let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
/** Jagged wave: sawtooth mixed with per-line noise, -1..1. */
export function jag(line: number, seed: number) {
  const saw = ((line * 0.37 + seed * 0.13) % 1 + 1) % 1 * 2 - 1;
  return saw * 0.55 + (hash(line * 131 + seed * 7919) * 2 - 1) * 0.45;
}
/** Strength 0..1 and pattern seed at song time t, comfort-capped. kicks = sorted kick/beat times. */
export function combDrive(t: number, kicks: number[], bass: number, follow: "bass" | "beat") {
  let seed = 0, last = -1e9, n = 0;
  for (const k of kicks) { if (k > t) break; if (k - last >= MIN_KICK_GAP) { last = k; n++; } }
  seed = n;
  const since = t - last, pulse = since >= 0 && since < 1 ? Math.exp(-since * 5) : 0;
  const s = follow === "bass" ? Math.min(1, 0.25 + bass * 0.75) * (0.5 + 0.5 * pulse) : 0.2 + 0.8 * pulse;
  return { strength: s, seed };
}
/** Kicks kept after the comfort gap (for tests: max changes per second). */
export const comfortKicks = (kicks: number[]) => { const o: number[] = []; for (const k of kicks) if (!o.length || k - o[o.length - 1]! >= MIN_KICK_GAP) o.push(k); return o; };

/** Alpha-edge band: 1 where a pixel is inside the shape and within `w` px of the outside (chamfer distance). */
export function edgeBand(a: Uint8ClampedArray | Uint8Array, W: number, H: number, w: number): Uint8Array {
  const INF = 1e6, d = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) d[i] = a[i]! > 24 ? INF : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!d[i]) continue; let v = d[i]!; if (x) v = Math.min(v, d[i - 1]! + 1); if (y) v = Math.min(v, d[i - W]! + 1); if (x && y) v = Math.min(v, d[i - W - 1]! + 1.414); if (y && x < W - 1) v = Math.min(v, d[i - W + 1]! + 1.414); d[i] = v; }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const i = y * W + x; if (!d[i]) continue; let v = d[i]!; if (x < W - 1) v = Math.min(v, d[i + 1]! + 1); if (y < H - 1) v = Math.min(v, d[i + W]! + 1); if (x < W - 1 && y < H - 1) v = Math.min(v, d[i + W + 1]! + 1.414); if (y < H - 1 && x) v = Math.min(v, d[i + W - 1]! + 1.414); d[i] = v; }
  const o = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) o[i] = d[i]! > 0 && d[i]! <= w ? 1 : 0; return o;
}

/**
 * Apply the comb to a transparent shape layer (RGBA, W×H) in place.
 * For peel masks, 3 tinted peel layers are first laid behind the shape (offset by the peel direction);
 * "peel" combs all of them, "peel-line" only the leading edge of the outermost layer.
 */
export function applyComb(px: Uint8ClampedArray, W: number, H: number, st: CombState, strength: number, seed: number, peelDir = 0) {
  const S = Math.min(W, H), amp = Math.max(1, S * 0.045 * st.amount * strength);
  const alpha = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) alpha[i] = px[i * 4 + 3]!;
  let maskA: Uint8Array;
  if (st.mask === "peel" || st.mask === "peel-line") {
    // build peel layers behind the shape
    const step = Math.max(2, Math.round(S * 0.018)), dx = Math.cos(peelDir), dy = Math.sin(peelDir);
    const peel = new Uint8Array(W * H), lead = new Uint8Array(W * H);
    const base = px.slice();
    for (let k = 1; k <= PEEL_COLORS.length; k++) {
      const ox = Math.round(dx * step * k), oy = Math.round(dy * step * k), [r, g, b] = PEEL_COLORS[k - 1]!;
      for (let y = 0; y < H; y++) { const sy = y - oy; if (sy < 0 || sy >= H) continue; for (let x = 0; x < W; x++) { const sx = x - ox; if (sx < 0 || sx >= W) continue;
        const sa = alpha[sy * W + sx]!; const i = y * W + x; if (sa < 24 || alpha[i]! > 24) continue;
        if (!peel[i]) { peel[i] = k; base[i * 4] = r; base[i * 4 + 1] = g; base[i * 4 + 2] = b; base[i * 4 + 3] = Math.min(255, sa * 0.8); } } }
    }
    // leading edge: outermost layer pixels next to empty space in the peel direction
    const lw = Math.max(2, Math.round(st.band * 0.5));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (peel[i] !== PEEL_COLORS.length) continue;
      for (let s = 1; s <= lw; s++) { const nx = Math.round(x + dx * s), ny = Math.round(y + dy * s); if (nx < 0 || ny < 0 || nx >= W || ny >= H) { lead[i] = 1; break; } const j = ny * W + nx; if (!peel[j] && alpha[j]! <= 24) { lead[i] = 1; break; } } }
    px.set(base);
    maskA = st.mask === "peel" ? peel.map((v) => (v ? 1 : 0)) : lead;
  } else if (st.mask === "outline") maskA = edgeBand(alpha, W, H, Math.max(1, st.band));
  else maskA = alpha.map((v) => (v > 24 ? 1 : 0));
  // displacement: sample source at p - off; the source is the pre-comb layer, written only where masked.
  // A masked pixel can pull content from outside the shape (transparent), which carves the saw-tooth edge;
  // pixels outside the shape near a masked band also get pulled in (dilated mask) so teeth stick out.
  const src = px.slice(), cx = W / 2, cy = H / 2, reach = Math.ceil(amp) + 1;
  const near = st.mask === "shape" ? dilate(maskA, W, H, reach) : st.mask === "outline" ? dilate(maskA, W, H, reach) : dilate(maskA, W, H, reach);
  const lineW = Math.max(2, Math.round(S / 180));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!near[i]) continue;
    let ox = 0, oy = 0;
    const rx = x - cx, ry = y - cy, r = Math.hypot(rx, ry) || 1, ux = rx / r, uy = ry / r;
    switch (st.dir) {
      case "horizontal": ox = jag(Math.floor(y / lineW), seed) * amp; break;
      case "vertical": oy = jag(Math.floor(x / lineW), seed) * amp; break;
      case "inward": case "outward": { const ang = Math.atan2(ry, rx), line = Math.floor((ang + Math.PI) * r / lineW / 6); const m = Math.abs(jag(line, seed)) * amp * (st.dir === "inward" ? 1 : -1); ox = ux * m; oy = uy * m; break; }
      case "radial": { const line = Math.floor((Math.atan2(ry, rx) + Math.PI) * 90 / Math.PI); const m = jag(line, seed) * amp; ox = ux * m; oy = uy * m; break; }
      case "spiral": { const line = Math.floor((r / lineW) + (Math.atan2(ry, rx) + Math.PI) * 6); const m = jag(line, seed) * amp; ox = -uy * m; oy = ux * m; break; }
    }
    const sx = Math.round(x - ox), sy = Math.round(y - oy), o = i * 4;
    if (sx < 0 || sy < 0 || sx >= W || sy >= H) { px[o + 3] = 0; continue; }
    const s = (sy * W + sx) * 4;
    // outline/peel-line: only displace while staying inside the band region to keep the core clean
    if (!maskA[i] && !maskA[sy * W + sx]) continue;
    px[o] = src[s]!; px[o + 1] = src[s + 1]!; px[o + 2] = src[s + 2]!; px[o + 3] = src[s + 3]!;
  }
}
function dilate(m: Uint8Array, W: number, H: number, r: number): Uint8Array {
  const h = new Uint8Array(W * H), o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { let last = -1e9; for (let x = 0; x < W; x++) { if (m[y * W + x]) last = x; if (x - last <= r) h[y * W + x] = 1; } last = 1e9; for (let x = W - 1; x >= 0; x--) { if (m[y * W + x]) last = x; if (last - x <= r) h[y * W + x] = 1; } }
  for (let x = 0; x < W; x++) { let last = -1e9; for (let y = 0; y < H; y++) { if (h[y * W + x]) last = y; if (y - last <= r) o[y * W + x] = 1; } last = 1e9; for (let y = H - 1; y >= 0; y--) { if (h[y * W + x]) last = y; if (last - y <= r) o[y * W + x] = 1; } }
  return o;
}
