/** Seeded randomness so a take replays (and exports) the same every time. */
let s = 0x9e3779b9;
let seedBase = Number(localStorage.getItem("redactedlive.seed") || 1) >>> 0;
/** mulberry32 */
export function rand(): number {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** Reset the stream for a given frame: same seed + same frame = same numbers. */
export function reseed(frame: number, seed = seedBase) {
  s = (Math.imul(seed ^ 0x85ebca6b, 0x27d4eb2f) ^ Math.imul(frame | 0, 0x165667b1)) | 0;
  rand(); rand();
}
export const getSeed = () => seedBase;
export function setSeed(v: number) { seedBase = v >>> 0; localStorage.setItem("redactedlive.seed", String(seedBase)); }
export function reroll() { setSeed((Math.random() * 2 ** 32) >>> 0); return seedBase; }
