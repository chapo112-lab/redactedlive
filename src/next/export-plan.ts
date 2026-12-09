import type { Aspect } from "./settings";
import { TIKTOK_MAX_SEC, frameSize } from "./settings";

export interface ExportChoice {
  id: "tiktok" | "9:16" | "4:5" | "16:9";
  label: string;
  aspect: Aspect;
  maxSec: number | null;
  w: number;
  h: number;
  fps: number;
}

export const EXPORT_PRESETS: ExportChoice[] = [
  { id: "tiktok", label: "TikTok, 59 seconds, tall", aspect: "9:16", maxSec: TIKTOK_MAX_SEC, ...frameSize("9:16", true), fps: 30 },
  { id: "9:16", label: "Tall 9:16", aspect: "9:16", maxSec: null, ...frameSize("9:16", true), fps: 30 },
  { id: "4:5", label: "4:5", aspect: "4:5", maxSec: null, ...frameSize("4:5", true), fps: 30 },
  { id: "16:9", label: "Wide 16:9", aspect: "16:9", maxSec: null, ...frameSize("16:9", true), fps: 30 },
];

/** Next never burns a watermark or an end card. */
export const EXPORT_FLAGS = { watermark: false as const, ending: false as const };

export function clampRange(start: number, end: number, maxSec: number | null): { start: number; end: number; trimmed: boolean } {
  const a = Math.max(0, Math.min(start, end));
  const b = Math.max(a + 0.1, Math.max(start, end));
  if (maxSec == null || b - a <= maxSec + 1e-6) return { start: a, end: b, trimmed: false };
  return { start: a, end: a + maxSec, trimmed: true };
}

export function needsAacConvert(codec: string): boolean {
  return codec !== "aac";
}

export function exportFileName(song: string, preset: string, when = new Date()): string {
  const s = (song || "edit").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 40) || "edit";
  const stamp = when.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `redactedLive-Next-${s}-${preset}-${stamp}.mp4`;
}
