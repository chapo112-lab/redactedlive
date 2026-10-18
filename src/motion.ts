/**
 * Motion Path mode (v0.15): the picture (or a Grok Bot Static bot) steps along a path, one frame per beat
 * (or half-beat). Free play switches path sets every N bars, alternating order and chaos sets (seeded).
 * Manual placement: 9 screen spots (numpad layout) and call-up groups that light several spots at once.
 * Pure 2D drawing on an overlay canvas (live) or the export canvas; nothing runs when the mode is off.
 */
export type Bot = [number, number, number, string]; // x, y (0..1), scale, color
export interface MotionState { on: boolean; set: string; rate: 1 | 2; free: boolean; bars: number; src: "bot" | "pics"; spots: number[] | null }
export const MOTION_OFF: MotionState = { on: false, set: "spiral", rate: 1, free: true, bars: 4, src: "pics", spots: null };
export const ORDER_SETS = ["spiral", "orbit", "figure8", "zigzag", "corners", "cross", "grid_march", "triangle", "pulse", "duo_orbit", "trio_triangle", "duo_mirror_zig"];
export const CHAOS_SETS = ["scatter", "bounce", "slashes"];
/** Numpad layout: 7 8 9 / 4 5 6 / 1 2 3 → spot centers. */
export const SPOT: Record<number, [number, number]> = { 7: [0.18, 0.2], 8: [0.5, 0.2], 9: [0.82, 0.2], 4: [0.18, 0.5], 5: [0.5, 0.5], 6: [0.82, 0.5], 1: [0.18, 0.8], 2: [0.5, 0.8], 3: [0.82, 0.8] };
export const GROUPS: { name: string; spots: number[] }[] = [
  { name: "center", spots: [5] }, { name: "triangle", spots: [8, 1, 3] }, { name: "row", spots: [4, 5, 6] },
  { name: "column", spots: [8, 5, 2] }, { name: "corners", spots: [7, 9, 1, 3] }, { name: "X", spots: [7, 9, 5, 1, 3] }];
let paths: Record<string, Bot[][]> = {};
const bots: Record<string, HTMLImageElement> = {};
export async function loadMotion() {
  if (Object.keys(paths).length) return;
  try { paths = await (await fetch("/motion/paths.json")).json(); } catch { paths = {}; }
  for (const c of ["pink", "cyan", "lime", "orange", "violet", "yellow", "red"]) { const i = new Image(); i.src = `/motion/bot_${c}.png`; bots[c] = i; }
}
export const motionSets = () => Object.keys(paths);
function mulberry(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** Free play: segment k → set, alternating an order set and (every third) a chaos set, seeded per song. */
export function freeSet(k: number, seed: number): string {
  const r = mulberry(seed * 7919 + k * 104729); r();
  const chaos = k % 3 === 2; const l = (chaos ? CHAOS_SETS : ORDER_SETS).filter((s) => paths[s]);
  return l.length ? l[Math.floor(r() * l.length)]! : "spiral";
}
/** Bots to draw at beat position b (beats since song start, fractional), for a given bar length. */
export function motionFrame(st: MotionState, b: number, perBar: number, seed: number): { set: string; bots: Bot[] } {
  if (st.spots && st.spots.length) return { set: "spots", bots: st.spots.map((s) => [SPOT[s]![0], SPOT[s]![1], st.spots!.length > 3 ? 0.7 : 0.85, "pink"] as Bot) };
  const step = Math.max(0, Math.floor(b * st.rate));
  const set = st.free ? freeSet(Math.floor(Math.max(0, b) / (perBar * Math.max(1, st.bars))), seed) : st.set;
  const p = paths[set] ?? paths.spiral; if (!p || !p.length) return { set, bots: [] };
  return { set, bots: p[step % p.length]! };
}
/** Draw: dark field + the picture (contain-fit) or tinted bot at every bot position. */
/** post: optional shape-layer effect (v0.17 Static Comb). Shapes are then drawn on their own transparent
 * layer, the effect runs on that layer only, and the layer is composited over the dark field. */
export function drawMotion(c: CanvasRenderingContext2D, W: number, H: number, bs: Bot[], pic: CanvasImageSource | null, picW: number, picH: number, src: "bot" | "pics", post?: (px: Uint8ClampedArray, w: number, h: number) => void) {
  c.fillStyle = "#06050c"; c.fillRect(0, 0, W, H);
  if (post) {
    const lw = Math.max(1, Math.round(W / 2)), lh = Math.max(1, Math.round(H / 2));
    if (!layer || layer.width !== lw || layer.height !== lh) { layer = document.createElement("canvas"); layer.width = lw; layer.height = lh; }
    const lc = layer.getContext("2d", { willReadFrequently: true })!; lc.clearRect(0, 0, lw, lh);
    drawShapes(lc, lw, lh, bs, pic, picW, picH, src);
    const d = lc.getImageData(0, 0, lw, lh); post(d.data, lw, lh); lc.putImageData(d, 0, 0);
    c.drawImage(layer, 0, 0, W, H); return;
  }
  drawShapes(c, W, H, bs, pic, picW, picH, src);
}
let layer: HTMLCanvasElement | null = null;
function drawShapes(c: CanvasRenderingContext2D, W: number, H: number, bs: Bot[], pic: CanvasImageSource | null, picW: number, picH: number, src: "bot" | "pics") {
  const S = Math.min(W, H);
  for (const [x, y, s, col] of bs) {
    const box = S * 0.34 * s;
    let img: CanvasImageSource | null = src === "bot" ? bots[col] ?? null : pic, iw = picW, ih = picH;
    if (src === "bot") { const b = bots[col]; if (!b || !b.complete) continue; iw = b.naturalWidth; ih = b.naturalHeight; img = b; }
    if (!img || !iw || !ih) continue;
    const k = Math.min(box / iw, box / ih), w = iw * k, h = ih * k;
    c.drawImage(img, x * W - w / 2, y * H - h / 2, w, h);
  }
}
