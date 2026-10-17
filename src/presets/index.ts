/**
 * Preset registry. To add a preset:
 *  1. Copy presets/ghost-peel.ts to presets/my-look.ts and change id/name/blurb/render.
 *  2. Import it below and add it to PRESETS. It gets a picker pad automatically
 *     (keys 1–9 in order of this list, with Shift).
 */
import type { Preset } from "./types";
import { ghostPeel } from "./ghost-peel";
import { prismRadialStatic } from "./prism-radial-static";

export const PRESETS: Preset[] = [ghostPeel, prismRadialStatic];
export type { Preset, FrameIn } from "./types";
