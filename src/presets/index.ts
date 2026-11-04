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
import { staticCombLook } from "./static-comb-look";
import { softFlash } from "./soft-flash";
import { makeCombo } from "./combos";
import { SINGLES, NESTED } from "./singles";
import { microChroma, scanBreathe, grainShimmer, edgePeelDrift, vocalSwell } from "./comfort-glitches";
import { prismRadialStatic, radialShakeWild, staticMeltdown } from "./breakout-looks";
import { cleanStory } from "./clean-story";
import { redactedGlitch } from "./redacted-glitch";

export const PRESETS: Preset[] = [
  redactedGlitch, ghostPeel, prismRadialStatic, electricEdge, holoDrift, staticPhantom, staticCombLook, neonEcho,
  hardContrastGhost, colorPeel, radialShakeWild, staticMeltdown, softFlash,
  makeCombo("combo-phantom-edge", "Static Phantom + Electric Edge", "Bounces between Static Phantom and Electric Edge on the beat, with both blended underneath.", staticPhantom, electricEdge),
  makeCombo("combo-holo-ghost", "Holo Drift + Ghost Peel", "Bounces between Holo Drift and Ghost Peel on the beat, with both blended underneath.", holoDrift, ghostPeel),
  microChroma, scanBreathe, grainShimmer, edgePeelDrift, vocalSwell,
  ...SINGLES, ...NESTED,
  cleanStory,
];

/** Starred presets: pinned first on the board with a ⭐, ahead of everything else. */
export const STARRED = new Set<string>(["redacted-glitch", "soft-flash"]);

/** Board tile art: an emoji plus a two-color animated gradient. */
export const ICONS: Record<string, { emoji: string; a: string; b: string }> = {
  "redacted-glitch": { emoji: "⬛", a: "#120018", b: "#ff2bd6" },
  "clean-story": { emoji: "📖", a: "#0f1d33", b: "#7fe3ff" },
  "ghost-peel": { emoji: "👻", a: "#00e5ff", b: "#ff2bd6" },
  "prism-radial-static": { emoji: "🌈", a: "#ff3d9a", b: "#00d5ee" },
  "electric-edge": { emoji: "〰️", a: "#0a1a3a", b: "#7fd7ff" },
  "holo-drift": { emoji: "🫧", a: "#8a5cff", b: "#5cffd6" },
  "static-comb": { emoji: "⩚", a: "#120a2a", b: "#c9a8ff" },
  "static-phantom": { emoji: "📺", a: "#ff8a00", b: "#3a1a00" },
  "neon-echo": { emoji: "💚", a: "#c6ff3a", b: "#ff3d8a" },
  "hard-contrast-ghost": { emoji: "◐", a: "#ffffff", b: "#111111" },
  "color-peel": { emoji: "🔴", a: "#ff2a2a", b: "#0059ff" },
  "radial-shake-wild": { emoji: "💥", a: "#ff2a2a", b: "#ffb020" },
  "soft-flash": { emoji: "⭐", a: "#ffb3d1", b: "#7fd7ff" },
  "combo-phantom-edge": { emoji: "📺〰️", a: "#ff8a00", b: "#7fd7ff" },
  "combo-holo-ghost": { emoji: "🫧👻", a: "#8a5cff", b: "#ff2bd6" },
  "micro-chroma": { emoji: "🔺", a: "#3a1030", b: "#103a3a" },
  "scan-breathe": { emoji: "📟", a: "#1a2a3a", b: "#2a4a5a" },
  "grain-shimmer": { emoji: "✨", a: "#2a2a2a", b: "#5a4a3a" },
  "edge-peel-drift": { emoji: "🪶", a: "#103a4a", b: "#4a1040" },
  "vocal-swell": { emoji: "🎙️", a: "#4a2a10", b: "#ffb36b" },
  "fx-bass-breathe": { emoji: "🫁", a: "#1a3a5a", b: "#5ab0ff" },
  "fx-hue-drift": { emoji: "🎨", a: "#5a1a5a", b: "#ffb05a" },
  "fx-poster-pulse": { emoji: "🧱", a: "#3a3a1a", b: "#c6ff3a" },
  "fx-slit-echo": { emoji: "🎞️", a: "#1a1a3a", b: "#8a8aff" },
  "fx-rgb-orbit": { emoji: "🪐", a: "#3a1a1a", b: "#5affd6" },
  "fx-snare-bloom": { emoji: "🌟", a: "#2a2a10", b: "#fff07a" },
  "fx-pixel-sliver": { emoji: "📊", a: "#102a2a", b: "#ff7ad6" },
  "fx-glow": { emoji: "🕯️", a: "#2a1a0a", b: "#ffd9a0" },
  "fx-vignette-pulse": { emoji: "🔦", a: "#000000", b: "#ffb36b" },
  "fx-ghost-trail": { emoji: "🌫️", a: "#202a3a", b: "#cfd8ff" },
  "nest-soft-lens": { emoji: "🔍", a: "#0a2a3a", b: "#7fd7ff" },
  "nest-retro-tv": { emoji: "📼", a: "#3a0a2a", b: "#ff8ac0" },
  "nest-bar-tour": { emoji: "🧭", a: "#1a3a1a", b: "#ffd23a" },
  "nest-bar-pulse": { emoji: "🔁", a: "#2a1a3a", b: "#7affc0" },
  "static-meltdown": { emoji: "⚡", a: "#c84bff", b: "#ff3d8a" },
};
export type { Preset, FrameIn } from "./types";
