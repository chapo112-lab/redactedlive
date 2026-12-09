/** redactedLive Next settings. Classic stays on port 4703. Next never uses 8765. */
export const APP_NAME = "redactedLive Next";
/** Dev server port. Classic's speed check uses a different port so the two can run together. */
export const PORT = 4713;
export const CLASSIC_PORT = 4703;
export const STORAGE_PREFIX = "rlnext.";
export const IDB_NAME = "redactedlive-next";
/**
 * Layers lit in the matrix. Raise this to 8 only after the big-project speed test passes.
 * Off layers are not drawn.
 */
export const LAYER_COUNT = 4;
export const MAX_LAYERS = 8;
export const MATRIX_COLS = 8;
export const TIKTOK_MAX_SEC = 59;
/** At most this many videos decode at once. The rest hold their last picture. */
export const MAX_VIDEOS = 2;

export type Aspect = "9:16" | "4:5" | "16:9";

export function frameSize(aspect: Aspect, full: boolean): { w: number; h: number } {
  const table: Record<Aspect, [number, number]> = { "16:9": [1920, 1080], "9:16": [1080, 1920], "4:5": [1080, 1350] };
  let w = table[aspect][0], h = table[aspect][1];
  if (!full) { w = Math.max(2, w >> 1); h = Math.max(2, h >> 1); }
  if (w % 2) w -= 1;
  if (h % 2) h -= 1;
  return { w, h };
}
