import type { FxCard, MixSnap, PartSwitches } from "./fx";
import { defaultParts } from "./fx";
import type { Aspect } from "./settings";
import { LAYER_COUNT, MATRIX_COLS } from "./settings";
import { defaultLayers, emptyLight, type GapMode, type LayerState, type LightLanes, type Pattern, type TlBlock, type XStyle } from "./edit";

export interface ClipMeta {
  id: string;
  name: string;
  kind: "image" | "gif" | "video";
  dur: number;
  trimA: number;
  trimB: number;
}

export interface NextProject {
  version: 1;
  songName: string;
  clean: boolean;
  glitchSound: boolean;
  parts: PartSwitches;
  cards: FxCard[];
  layers: LayerState[];
  slots: (string | null)[][];
  blocks: TlBlock[];
  clips: ClipMeta[];
  lockBeat: boolean;
  bpmTap: number | null;
  x: number;
  xStyle: XStyle;
  xAuto: boolean;
  calmBlocks: boolean;
  smooth: boolean;
  aspect: Aspect;
  paletteId: string;
  lightOn: boolean;
  light: LightLanes;
  pattern: Pattern;
  gapMode: GapMode;
  loop: { a: number; b: number } | null;
  loopOn: boolean;
  mode: "edit" | "live";
  /** Live record. Always starts off when the app opens. */
  rec: boolean;
  words: string;
  gentleQuiet: boolean;
  mix: MixSnap | null;
}

export function emptySlots(): (string | null)[][] {
  return Array.from({ length: LAYER_COUNT }, () => Array.from({ length: MATRIX_COLS }, () => null));
}

export function defaultProject(cards: FxCard[]): NextProject {
  return {
    version: 1,
    songName: "",
    clean: false,
    glitchSound: false,
    parts: defaultParts(),
    cards,
    layers: defaultLayers(),
    slots: emptySlots(),
    blocks: [],
    clips: [],
    lockBeat: false,
    bpmTap: null,
    x: 0,
    xStyle: "fade",
    xAuto: false,
    calmBlocks: false,
    smooth: true,
    aspect: "9:16",
    paletteId: "edge",
    lightOn: false,
    light: emptyLight(),
    pattern: "series",
    gapMode: "random",
    loop: null,
    loopOn: false,
    mode: "edit",
    rec: false,
    words: "",
    gentleQuiet: true,
    mix: null,
  };
}

export function projectToJson(p: NextProject): string {
  return JSON.stringify(p);
}

export function projectFromJson(text: string, cards: FxCard[]): NextProject {
  const base = defaultProject(cards);
  try {
    const o = JSON.parse(text) as Partial<NextProject>;
    if (!o || o.version !== 1) return base;
    return {
      ...base,
      ...o,
      glitchSound: false,
      cards,
      layers: Array.isArray(o.layers) && o.layers.length ? o.layers.slice(0, LAYER_COUNT) : base.layers,
      slots: Array.isArray(o.slots) ? o.slots : base.slots,
      blocks: Array.isArray(o.blocks) ? o.blocks : [],
      clips: Array.isArray(o.clips) ? o.clips : [],
      parts: { ...base.parts, ...(o.parts ?? {}) },
      light: { ...base.light, ...(o.light ?? {}) },
    };
  } catch {
    return base;
  }
}
