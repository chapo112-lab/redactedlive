/** Pure helpers for beat-synced GIF picture swaps.
 * Decode/ImageBitmap work lives in main; this plans which frames to warm and
 * which picture index a synthetic beat clock should show, so swaps are index-only. */

/** Frames to upload next: frame 0 first (instant first paint on cut), then from the
 * current playhead forward so animation never stalls, filling gaps within `budget`. */
export function nextFramesToWarm(ready: boolean[], current: number, budget: number): number[] {
  const n = ready.length;
  if (!n || budget < 1) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  const push = (i: number) => {
    if (i < 0 || i >= n || seen.has(i)) return;
    seen.add(i);
    if (!ready[i]) out.push(i);
  };
  push(0);
  const i0 = current < 0 ? 0 : current;
  for (let k = 0; k < n && out.length < budget; k++) push((i0 + k) % n);
  for (let i = 0; i < n && out.length < budget; i++) push(i);
  return out.slice(0, budget);
}

export function allFramesReady(ready: boolean[]): boolean {
  return ready.length > 0 && ready.every(Boolean);
}

/** Picture index after `nSteps` cycle advances from start index `i0` in a pool of `len`. */
export function cycleIndex(i0: number, nSteps: number, len: number): number {
  if (len < 1) return 0;
  return ((i0 + nSteps) % len + len) % len;
}

/** How many cycle steps fire between song times a→b given beat times and swapEvery. */
export function stepsBetween(beats: number[], a: number, b: number, every: number): number {
  if (every < 1 || beats.length < 1 || b <= a) return 0;
  let n = 0;
  for (const t of beats) if (t > a && t <= b) n++;
  return Math.floor(n / every);
}

/** Remaining flash time (ms) after a swap at `swapAt`. 0 when idle. */
export function swapFlashLeft(now: number, swapAt: number, dur = 140): number {
  const d = now - swapAt;
  return d < 0 || d >= dur ? 0 : dur - d;
}

/** Plan: given a pool of GIF readiness flags and the current/next indices, return
 * which pool slots still need warming (current + next first). */
export function warmOrder(poolLen: number, cur: number, next: number): number[] {
  if (poolLen < 1) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  const add = (i: number) => {
    const j = ((i % poolLen) + poolLen) % poolLen;
    if (seen.has(j)) return;
    seen.add(j); out.push(j);
  };
  add(cur); add(next);
  for (let i = 0; i < poolLen; i++) add(i);
  return out;
}
