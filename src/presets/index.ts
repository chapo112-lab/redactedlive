/**
 * Preset registry. To add a preset:
 *  1. Make one file in src/presets/ (copy color-peel.ts for the simplest example,
 *     or use makeGhost / makeBreakoutLook for Ghost or break-out style looks).
 *  2. Import it below, add it to PRESETS, and give it an icon in ICONS.
 *  The board tile, 👍/👎 and Shift+number key appear automatically.
 */
import type { Preset } from "./types";
import { ghostPeel } from "./ghost-peel";
import { holoDrift, staticPhantom, neonEcho, hardContrastGhost } from "./ghost-looks";
import { colorPeel } from "./color-peel";
import { electricEdge } from "./electric-edge";
import { softFlash } from "./soft-flash";
import { prismRadialStatic, radialShakeWild, staticMeltdown } from "./breakout-looks";

export const PRESETS: Preset[] = [
  ghostPeel, prismRadialStatic, electricEdge, holoDrift, staticPhantom, neonEcho,
  hardContrastGhost, colorPeel, radialShakeWild, staticMeltdown, softFlash,
];

/** Starred presets: pinned first on the board with a ⭐, ahead of everything else. */
export const STARRED = new Set<string>(["soft-flash"]);

/** Board tile art: an emoji plus a two-color animated gradient. */
export const ICONS: Record<string, { emoji: string; a: string; b: string }> = {
  "ghost-peel": { emoji: "👻", a: "#00e5ff", b: "#ff2bd6" },
  "prism-radial-static": { emoji: "🌈", a: "#ff3d9a", b: "#00d5ee" },
  "electric-edge": { emoji: "〰️", a: "#0a1a3a", b: "#7fd7ff" },
  "holo-drift": { emoji: "🫧", a: "#8a5cff", b: "#5cffd6" },
  "static-phantom": { emoji: "📺", a: "#ff8a00", b: "#3a1a00" },
  "neon-echo": { emoji: "💚", a: "#c6ff3a", b: "#ff3d8a" },
  "hard-contrast-ghost": { emoji: "◐", a: "#ffffff", b: "#111111" },
  "color-peel": { emoji: "🔴", a: "#ff2a2a", b: "#0059ff" },
  "radial-shake-wild": { emoji: "💥", a: "#ff2a2a", b: "#ffb020" },
  "soft-flash": { emoji: "⭐", a: "#ffb3d1", b: "#7fd7ff" },
  "static-meltdown": { emoji: "⚡", a: "#c84bff", b: "#ff3d8a" },
};
export type { Preset, FrameIn } from "./types";
