import { AudioEngine } from "../audio";
import { analyzeSong, featAt, type Analysis } from "../hits";
import { PRESETS } from "../presets";
import { altHits, altState } from "../alternate";
import { PALETTE_PRESETS, hexToRgb } from "../palette";
import { canExport, exportMp4 } from "../export";
import { FrameTimer } from "../perf";
import { reseed } from "../rng";
import { decodeGif } from "../gif";
import { wordShapes } from "../wordshapes";
import { buildTemplate, parseTemplate, templateToTake } from "../template";
import type { LookState, Take } from "../take";
import { checkFlash } from "./flash";
import { activeHeavy, applyMix, captureMix, cardByKind, cardDrive, freshCards, mergeCards, type DriveIn, type FxCard } from "./fx";
import { EXPORT_FLAGS, EXPORT_PRESETS, clampRange, exportFileName, needsAacConvert } from "./export-plan";
import { NUDGE_MODE } from "./flat-shaders";
import {
  BlockIndex, UndoStack, bakeLightShow, beatLight, blocksFromTake, bounceX, defaultLayers,
  gapFill, glitchSwapAmount, laneIds, loopTemplate, newBlockId, patternPlace, replaceClassicBlocks,
  seedBlockIds, seriesOrder, shiftLoop, sideGain, takesFromBackup, tapBpm, wrapTime, buildCheckpoints,
  buildPyramid, clipsAt, makePerfMoves, type LayerState, type LightLanes, type LoopFile, type TlBlock, type WaveLevel,
} from "./edit";
import { NextStage, type DrawClip, type DrawLayer, type DrawLook } from "./stage";
import { TimelineView } from "./timeline-view";
import { HELP } from "./help-text";
import { CLASSIC_PORT, LAYER_COUNT, MATRIX_COLS, frameSize, type Aspect } from "./settings";
import { importEntries, loadProjectJson, saveBackupRecord, saveProjectJson } from "./storage";
import { defaultProject, emptySlots, projectFromJson, projectToJson, type ClipMeta, type NextProject } from "./project";
import { idbGet, idbPut } from "./idb";

export interface LiveClip extends ClipMeta {
  url: string;
  img?: HTMLImageElement;
  vid?: HTMLVideoElement;
  frames?: { canvas: HTMLCanvasElement; delay: number }[];
  gifDur: number;
  w: number;
  h: number;
  color: [number, number, number];
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class Session {
  readonly perf = new FrameTimer(240);
  readonly audio = new AudioEngine();
  readonly index = new BlockIndex();
  readonly history = new UndoStack();
  project!: NextProject;
  stage: NextStage | null = null;
  timeline!: TimelineView;
  clips = new Map<string, LiveClip>();
  analysis: Analysis | null = null;
  songBuf: AudioBuffer | null = null;
  wave: WaveLevel[] | null = null;
  riffHits: number[] = [];
  selectedClip = "";
  selectedBlock: number | null = null;
  liveHold: (string | null)[] = Array.from({ length: LAYER_COUNT }, () => null);
  prevT = 0;
  hitEnv = 0;
  burstEnv = 0;
  manual = false;
  manualT = 0;
  bpmScale = 1;
  liveBpm = 0;
  exporting = false;
  cancelExport = false;
  pendingBlob: Blob | null = null;
  pendingAudio = "aac";
  seekDrag = false;
  lyricEcho = true;
  wordCanvas: HTMLCanvasElement | null = null;
  wordKey = "";
  rackReady = false;
  drewError = false;
  zTold = false;
  glitchLatched = false;
  taps: number[] = [];
  saveTimer = 0;
  uiAcc = 0;
  fpsN = 0;
  fpsT = 0;
  queued: { layer: number; slot: number; col: number } | null = null;
  lastFrame = 0;

  toast(msg: string) {
    const el = $("toast");
    el.hidden = false;
    el.textContent = msg;
    window.setTimeout(() => { if (el.textContent === msg) el.hidden = true; }, 4600);
  }
  setStatus(msg: string) { $("status").textContent = msg; }
  sw(id: string, on: boolean) { $(id).setAttribute("aria-checked", on ? "true" : "false"); }
  fmt(t: number) {
    if (!isFinite(t) || t < 0) t = 0;
    return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  }
  parseClock(s: string) {
    const bits = s.trim().split(":");
    if (bits.length === 2) { const m = Number(bits[0]), sec = Number(bits[1]); if (!Number.isNaN(m) && !Number.isNaN(sec)) return m * 60 + sec; }
    const n = Number(s);
    return Number.isNaN(n) ? NaN : n;
  }
  duration() {
    if (this.audio.el && isFinite(this.audio.el.duration)) return this.audio.el.duration;
    if (this.analysis) return this.analysis.duration;
    let end = 60;
    for (const b of this.project.blocks) end = Math.max(end, b.t + b.dur);
    return end;
  }
  songTime() { return this.audio.el ? (this.audio.el.currentTime || 0) : this.manualT; }
  colorOf(id: string): [number, number, number] {
    let h = 2166136261;
    for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return [0.22 + ((h >>> 0) & 255) / 700, 0.28 + ((h >>> 8) & 255) / 700, 0.4 + ((h >>> 16) & 255) / 700];
  }
  touch(draw = true, save = true) {
    this.index.rebuild(this.project.blocks);
    if (draw) this.timeline.invalidate();
    if (!save) return;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      try {
        this.project.clips = [...this.clips.values()].map(({ id, name, kind, dur, trimA, trimB }) => ({ id, name, kind, dur, trimA, trimB }));
        saveProjectJson(localStorage, projectToJson(this.project));
      } catch { this.toast("Couldn't save in this browser. Your pictures were not changed."); }
    }, 350);
  }
  clockNow() {
    if (this.project.bpmTap) return { bpm: this.project.bpmTap, offset: 0, period: 60 / this.project.bpmTap };
    const g = this.analysis?.grid;
    const bpm = Math.max(40, Math.min(220, (g?.bpm || this.liveBpm || 120) * this.bpmScale));
    return { bpm, offset: g?.offset ?? 0, period: 60 / bpm };
  }
  lastWordAt(t: number): string | null {
    const a = this.index.byLane.get("lyrics");
    if (!a?.length) return null;
    let lo = 0, hi = a.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (a[m]!.t <= t + 1e-9) lo = m + 1; else hi = m; }
    for (let i = lo - 1; i >= 0; i--) if (a[i]!.words) return a[i]!.words!;
    return null;
  }
}

function crossed(times: number[] | undefined, a: number, b: number) {
  if (!times || !(b >= a)) return false;
  let lo = 0, hi = times.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (times[m]! <= a + 1e-4) lo = m + 1; else hi = m; }
  return lo < times.length && times[lo]! <= b + 1e-3;
}
function gridPulse(a: number, b: number, offset: number, period: number) {
  if (!(period > 0) || b < a) return false;
  return Math.floor((b - offset) / period + 1e-6) > Math.floor((a - offset) / period + 1e-6);
}
void crossed; void gridPulse;
