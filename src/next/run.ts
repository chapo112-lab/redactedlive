import { analyzeSong, featAt } from "../hits";
import { PRESETS } from "../presets";
import { altHits, altState } from "../alternate";
import { PALETTE_PRESETS, hexToRgb } from "../palette";
import { canExport, exportMp4 } from "../export";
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
  bakeLightShow, beatLight, blocksFromTake, bounceX, defaultLayers, gapFill, glitchSwapAmount,
  laneIds, loopTemplate, newBlockId, patternPlace, replaceClassicBlocks, seedBlockIds, seriesOrder,
  shiftLoop, sideGain, takesFromBackup, tapBpm, wrapTime, buildCheckpoints, buildPyramid, clipsAt,
  makePerfMoves, type LayerState, type LightLanes, type LoopFile, type TlBlock,
} from "./edit";
import { NextStage, type DrawClip, type DrawLayer, type DrawLook } from "./stage";
import { TimelineView } from "./timeline-view";
import { HELP } from "./help-text";
import { CLASSIC_PORT, LAYER_COUNT, MATRIX_COLS, frameSize, type Aspect } from "./settings";
import { importEntries, loadProjectJson, saveBackupRecord, saveProjectJson } from "./storage";
import { defaultProject, emptySlots, projectFromJson, projectToJson, type NextProject } from "./project";
import { idbGet, idbPut } from "./idb";
import { Session, type LiveClip } from "./session";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const STARTERS: [string, string][] = [
  ["/sprites/shapes-white/eye.webp", "01 eye"],
  ["/sprites/shapes-white/star.webp", "02 star"],
  ["/sprites/shapes-white/heart.webp", "03 heart"],
  ["/sprites/shapes-white/bolt.webp", "04 bolt"],
  ["/sprites/shapes-neon/ring.webp", "05 ring"],
  ["/sprites/shapes-white/smiley.webp", "06 smiley"],
  ["/sprites/katakana/kata_05_elation.webp", "07 elation"],
  ["/sprites/shapes-neon/arrow.webp", "08 arrow"],
];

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

function driveAt(s: Session, t: number, dt: number): DriveIn {
  let beat = false, kick = 0, snare = 0, bass = 0, guitar = 0, vocals = 0, energy = 0;
  const clk = s.clockNow();
  if (s.analysis && t + 0.05 >= s.prevT) {
    const f = featAt(s.analysis.feat, t);
    bass = f.bass; guitar = f.mid; energy = f.energy; snare = f.hi; kick = f.bass;
    vocals = Math.max(0, Math.min(1, f.energy * 0.85));
    beat = gridPulse(s.prevT, t, clk.offset, clk.period);
    if (crossed(s.analysis.hits.kick, s.prevT, t)) kick = 1;
    if (crossed(s.analysis.hits.snare, s.prevT, t)) snare = 1;
  } else if (!s.analysis) {
    const a = s.audio.read(performance.now() / 1000);
    beat = a.beat; bass = a.bass; guitar = a.mid; energy = a.energy; snare = a.hi;
    kick = a.beat ? 1 : a.bass;
    vocals = Math.max(0, Math.min(1, a.energy - a.bass * 0.25));
    if (a.bpm) s.liveBpm = a.bpm;
  }
  s.prevT = t;
  if (beat) s.hitEnv = 1;
  s.hitEnv *= Math.exp(-Math.max(0, dt) / 0.16);
  if (s.burstEnv > 0 && s.project.parts.bursts) { s.hitEnv = Math.max(s.hitEnv, s.burstEnv); s.burstEnv *= Math.exp(-dt / 0.22); }
  else s.burstEnv = 0;
  if (s.queued && beat) {
    const q = s.queued; s.queued = null;
    if (q.col < 0) launchCell(s, q.layer, q.slot, t); else launchColumn(s, q.col, t, true);
  }
  return { kick, snare, bass, guitar, vocals, energy, hit: Math.max(s.hitEnv, beat ? 1 : 0), beat: beat || s.burstEnv > 0.45 };
}

function lightNow(s: Session, t: number): string | null {
  if (!s.analysis) return s.project.light.calm;
  const f = featAt(s.analysis.feat, t);
  const order: [keyof LightLanes, number][] = [["kick", f.bass], ["snare", f.hi], ["guitar", f.mid], ["vocals", f.energy], ["bass", f.bass]];
  order.sort((a, b) => b[1] - a[1]);
  for (const [k, v] of order) if (v > 0.35 && s.project.light[k]) return s.project.light[k];
  if (f.energy < 0.12) return s.project.light.calm;
  return null;
}
function resolveClip(s: Session, i: number, t: number): string | null {
  if (s.project.lightOn && i === 0) { const id = lightNow(s, t); if (id) return id; }
  if (s.project.mode === "live" && s.liveHold[i]) return s.liveHold[i]!;
  const lane = "L" + (i + 1);
  const block = s.index.at(lane, t);
  if (block?.clipId && s.clips.has(block.clipId)) return block.clipId;
  const laneBlocks = s.index.byLane.get(lane);
  if (!laneBlocks?.length) {
    const resting = s.project.slots[i]?.find((id) => !!id && s.clips.has(id));
    if (resting) return resting;
  }
  if (!s.project.parts.pictures) return null;
  return gapFill({ covered: false, clipIds: [...s.clips.keys()], lastWord: s.lastWordAt(t), mode: s.project.gapMode, t: t + i * 0.13 }).clipId;
}
function toDraw(s: Session, id: string | null, t: number, calm: boolean): DrawClip {
  const key = id || "gap";
  const color = s.colorOf(key);
  if (calm || !id || !s.clips.has(id)) return { id: key, source: null, w: 2, h: 2, color, live: false };
  const clip = s.clips.get(id)!;
  if (clip.kind === "gif" && clip.frames?.length) {
    const span = Math.max(0.05, clip.gifDur);
    let local = ((t % span) + span) % span, acc = 0, canvas = clip.frames[0]!.canvas;
    for (const f of clip.frames) { acc += f.delay; if (local <= acc) { canvas = f.canvas; break; } }
    return { id, source: canvas, w: clip.w, h: clip.h, color, live: true };
  }
  if (clip.kind === "video" && clip.vid && clip.vid.readyState >= 2) return { id, source: clip.vid, w: clip.w || 2, h: clip.h || 2, color, live: true };
  if (clip.img && clip.img.complete) return { id, source: clip.img, w: clip.w || 2, h: clip.h || 2, color, live: false };
  return { id, source: null, w: 2, h: 2, color, live: false };
}
function wordsSource(s: Session) {
  const text = s.project.words.trim();
  if (!text) return null;
  if (s.wordKey !== text) { s.wordCanvas = wordShapes(text)[0] ?? null; s.wordKey = text; }
  return s.wordCanvas;
}
function blank(layer: LayerState): DrawLayer {
  return { on: false, fx: false, gain: 0, blend: layer.blend, luma: layer.luma, clip: null, spot: "full", zoom: 1 };
}
function fxFromLane(s: Session, t: number): FxCard | null {
  const b = s.index.at("fx", t);
  if (!b?.fxId || s.project.clean) return null;
  const found = s.project.cards.find((c) => c.presetId === b.fxId);
  return found ? { ...found, on: true } : null;
}
function lookNow(s: Session, t: number, drive: DriveIn, heavy: FxCard | null): DrawLook {
  const g = cardByKind(s.project.cards, "ghost");
  const st = cardByKind(s.project.cards, "static");
  const c = cardByKind(s.project.cards, "crt");
  const p = cardByKind(s.project.cards, "palette");
  let nudgeMode = -1, nudgeAmt = 0;
  if (s.project.parts.nudges) {
    const nb = s.index.at("nudges", t);
    if (nb?.nudge) { nudgeMode = NUDGE_MODE[nb.nudge] ?? 3; nudgeAmt = nb.amt ?? 0.6; }
    else if (s.project.gentleQuiet && drive.energy < 0.12) { nudgeMode = 3; nudgeAmt = 0.28; }
  }
  const pal = PALETTE_PRESETS.find((x) => x.id === s.project.paletteId) ?? PALETTE_PRESETS[0]!;
  const hex = pal.colors[Math.floor((s.stage?.beatIndex ?? 0) / 4) % pal.colors.length] ?? pal.colors[0]!;
  const rgb = hexToRgb(hex);
  const x = s.project.xAuto ? bounceX(s.riffHits, t) : s.project.x;
  return {
    heavy, drive,
    ghost: g ? cardDrive(g, s.project.clean, drive, t) : 0,
    ghostDepth: g?.ghostDepth ?? 1,
    staticAmt: st ? cardDrive(st, s.project.clean, drive, t) : 0,
    crtAmt: c ? cardDrive(c, s.project.clean, drive, t) : 0,
    paletteAmt: p ? cardDrive(p, s.project.clean, drive, t) : 0,
    palette: [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255],
    nudgeMode, nudgeAmt,
    glitchSwap: glitchSwapAmount(s.project.xStyle, x, t, drive.energy),
  };
}

export function drawAt(s: Session, t: number, dt: number) {
  if (!s.stage) return;
  let playT = t;
  if (s.project.loopOn && s.project.loop) {
    playT = wrapTime(t, s.project.loop, true);
    if (s.audio.el && t >= s.project.loop.b - 0.03) s.audio.el.currentTime = s.project.loop.a;
  }
  reseed(Math.round(playT * 30));
  const drive = driveAt(s, playT, dt);
  const x = s.project.xAuto ? bounceX(s.riffHits, playT) : s.project.x;
  const heavyCard = s.project.clean ? null : fxFromLane(s, playT) ?? activeHeavy(s.project.cards, false);
  const list = seriesOrder([...s.clips.values()]);
  const layers: DrawLayer[] = s.project.layers.map((layer, i) => {
    const gain = layer.on ? sideGain(layer.side, x, s.project.xStyle) * layer.fade : 0;
    if (!layer.on || gain <= 0.001) return blank(layer);
    let id = resolveClip(s, i, playT);
    if (layer.mode === "alternate" && s.riffHits.length && list.length) id = list[altState(s.riffHits, playT, list.length, "order").pic]?.id ?? id;
    const spot = i === 0 && s.project.pattern !== "series" ? patternPlace(s.project.pattern, s.stage!.beatIndex, Math.max(1, list.length)).spot : "full" as const;
    const zoom = layer.mode === "bloom" ? 1 + 0.03 * drive.hit : 1;
    const fx = layer.fx && !!heavyCard && (heavyCard.layer === "all" || heavyCard.layer === i);
    if (layer.mode === "words") {
      const src = wordsSource(s);
      if (src) return { on: true, fx, gain, blend: layer.blend, luma: layer.luma, spot, zoom, clip: { id: "words", source: src, w: src.width, h: src.height, color: s.colorOf("words"), live: false } };
    }
    const calm = s.project.calmBlocks || !s.project.parts.pictures;
    return { on: true, fx, gain, blend: layer.blend, luma: layer.luma, spot, zoom, clip: toDraw(s, calm ? null : id, playT, calm || !id) };
  });
  try { s.stage.render(layers, lookNow(s, playT, drive, heavyCard), playT, dt); s.drewError = false; }
  catch (err) {
    if (!s.drewError) { s.drewError = true; s.project.clean = true; s.sw("clean", true); $("rack").classList.add("cleaned"); s.toast("The picture hit a problem, so CLEAN is on. Your files were not changed."); console.error(err); }
  }
  paintWords(s, playT, drive);
  blip(s, playT, drive);
}
function paintWords(s: Session, t: number, drive: DriveIn) {
  const canvas = $<HTMLCanvasElement>("words");
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!s.project.parts.lyrics) return;
  const block = s.index.at("lyrics", t);
  const text = block?.words || s.lastWordAt(t);
  if (!text) return;
  const pulseCard = cardByKind(s.project.cards, "lyric");
  const pulse = pulseCard ? cardDrive(pulseCard, s.project.clean, drive, t) : 0;
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(1 + 0.035 * pulse, 1 + 0.035 * pulse);
  ctx.fillStyle = "#f4f7fb";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.max(18, Math.round(canvas.width * 0.08))}px system-ui, sans-serif`;
  ctx.fillText(text, 0, 0, canvas.width * 0.9);
  ctx.restore();
  if (s.lyricEcho && s.project.parts.overlays) {
    const spots = [[0.08, 0.12], [0.62, 0.1], [0.08, 0.72], [0.6, 0.7]];
    const spot = spots[(s.stage?.beatIndex ?? 0) % spots.length]!;
    ctx.globalAlpha = 0.85;
    ctx.font = `700 ${Math.max(12, Math.round(canvas.width * 0.035))}px system-ui, sans-serif`;
    ctx.fillStyle = "#d5fff4";
    ctx.fillText(text, canvas.width * spot[0]!, canvas.height * spot[1]!, canvas.width * 0.34);
    ctx.globalAlpha = 1;
  }
}
function blip(s: Session, t: number, drive: DriveIn) {
  if (!s.project.glitchSound || !s.audio.ctx || s.exporting) { s.glitchLatched = false; return; }
  const st = cardByKind(s.project.cards, "static");
  const hot = (!!st && cardDrive(st, s.project.clean, drive, t) > 0.2) || glitchSwapAmount(s.project.xStyle, s.project.x, t, drive.energy) > 0.2;
  if (hot && !s.glitchLatched) {
    s.glitchLatched = true;
    const ctx = s.audio.ctx, o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 160; g.gain.value = 0.02; o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.04);
  } else if (!hot) s.glitchLatched = false;
}

export function launchCell(s: Session, layer: number, slot: number, t = s.songTime()) {
  const id = s.project.slots[layer]?.[slot];
  if (!id) { s.toast("That square is empty. Click a clip, then click the square."); return; }
  s.liveHold[layer] = id;
  if (!s.project.rec) return;
  const block: TlBlock = { id: newBlockId(), lane: ("L" + (layer + 1)) as TlBlock["lane"], t, dur: 2, label: s.clips.get(id)?.name || "Clip", clipId: id };
  s.project.blocks.push(block);
  s.touch();
}
export function launchColumn(s: Session, col: number, t = s.songTime(), locked = false) {
  if (s.project.lockBeat && !locked) { s.queued = { layer: 0, slot: 0, col }; s.toast("Locked. It will land on the next beat."); return; }
  for (let i = 0; i < s.project.layers.length; i++) if (s.project.slots[i]?.[col]) launchCell(s, i, col, t);
}

async function syncVideos(s: Session, t: number, strict: boolean) {
  let budget = 0;
  for (const clip of s.clips.values()) {
    if (clip.kind !== "video" || !clip.vid) continue;
    const allow = budget < 2;
    if (allow) budget++;
    if (!allow) { clip.vid.pause(); continue; }
    const span = Math.max(0.05, (clip.trimB || clip.dur || 1) - clip.trimA);
    const local = clip.trimA + (((t % span) + span) % span);
    if (Math.abs(clip.vid.currentTime - local) > (strict ? 0.03 : 0.2)) {
      await new Promise<void>((ok) => {
        const done = () => { clip.vid!.removeEventListener("seeked", done); ok(); };
        clip.vid!.addEventListener("seeked", done);
        try { clip.vid!.currentTime = local; } catch { ok(); }
        window.setTimeout(ok, strict ? 250 : 30);
      });
    }
    if (strict) clip.vid.pause();
    else if (s.audio.el && !s.audio.el.paused) void clip.vid.play().catch(() => {});
  }
}

function paintUi(s: Session, dt: number) {
  s.uiAcc += dt; s.fpsN++;
  if (s.uiAcc < 0.12) return;
  s.uiAcc = 0;
  const t = s.songTime();
  $("time").textContent = `${s.fmt(t)} / ${s.fmt(s.duration())}`;
  if (!s.seekDrag) $<HTMLInputElement>("seek").value = String(Math.round((t / Math.max(0.01, s.duration())) * 1000));
  const clk = s.clockNow();
  $("bpm").textContent = "BPM " + Math.round(clk.bpm);
  const light = beatLight(clk.offset, clk.period, t);
  $("lights").querySelectorAll("i").forEach((n, i) => n.classList.toggle("on", i === light));
  const now = performance.now();
  if (now - s.fpsT > 500) {
    $("fps").textContent = `${Math.round((s.fpsN * 1000) / (now - s.fpsT))} fps · ${s.perf.p95().toFixed(2)} ms`;
    s.fpsN = 0; s.fpsT = now;
  }
}

function frame(s: Session, now: number) {
  requestAnimationFrame((n) => frame(s, n));
  if (s.exporting) return;
  const t0 = performance.now();
  const dt = Math.min(0.05, s.lastFrame ? (now - s.lastFrame) / 1000 : 0.016);
  s.lastFrame = now;
  try {
    if (!s.audio.el && s.manual) s.manualT = Math.min(s.duration(), s.manualT + dt);
    const t = s.songTime();
    void syncVideos(s, t, false);
    drawAt(s, t, dt);
    s.timeline.paint();
    paintUi(s, dt);
  } finally { s.perf.add(performance.now() - t0); }
}

export async function addClip(s: Session, file: File, name = file.name) {
  const id = "c" + Math.random().toString(36).slice(2, 9);
  const lower = name.toLowerCase();
  const kind: LiveClip["kind"] = lower.endsWith(".gif") || file.type === "image/gif" ? "gif" : file.type.startsWith("video") || /\.(mp4|mov|webm|m4v)$/.test(lower) ? "video" : "image";
  const url = URL.createObjectURL(file);
  const clip: LiveClip = { id, name, kind, dur: 0, trimA: 0, trimB: 0, url, gifDur: 1, w: 2, h: 2, color: s.colorOf(id) };
  s.clips.set(id, clip);
  await idbPut("media", id, file);
  if (kind === "gif") {
    const g = decodeGif(new Uint8Array(await file.arrayBuffer()), 40);
    clip.w = g.w; clip.h = g.h; clip.gifDur = g.dur || 1; clip.dur = clip.gifDur; clip.trimB = clip.dur;
    clip.frames = g.frames.map((f) => {
      const c = document.createElement("canvas"); c.width = g.w; c.height = g.h;
      c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(f.rgba), g.w, g.h), 0, 0);
      return { canvas: c, delay: f.delay || 0.1 };
    });
  } else if (kind === "video") {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    await new Promise<void>((ok) => { v.onloadeddata = () => ok(); v.onerror = () => ok(); });
    clip.vid = v; clip.dur = isFinite(v.duration) ? v.duration : 0; clip.trimB = clip.dur; clip.w = v.videoWidth || 2; clip.h = v.videoHeight || 2;
  } else {
    const img = new Image(); img.src = url; await img.decode().catch(() => {});
    clip.img = img; clip.w = img.naturalWidth || 2; clip.h = img.naturalHeight || 2;
  }
  if (!s.selectedClip) s.selectedClip = id;
  return clip;
}

export async function loadSong(s: Session, file: Blob, name: string, persist: boolean) {
  s.project.songName = name;
  $("song-name").textContent = name;
  $("stage-hint").hidden = true;
  s.audio.unlock();
  s.setStatus("Reading the song…");
  try { await s.audio.useFile(file); } catch { s.setStatus("This browser couldn't play that song."); return; }
  if (persist) await idbPut("song", "current", file);
  s.setStatus("Finding the beat…");
  try {
    s.analysis = await analyzeSong(file, (p) => s.setStatus("Finding the beat… " + Math.round(p * 100) + "%"));
    s.songBuf = s.analysis.buffer;
    s.wave = buildPyramid(s.analysis.peaks, s.analysis.peakHop);
    s.riffHits = altHits(s.analysis.strum?.length ? s.analysis.strum : s.analysis.hits.guitar, [{ a: 0, b: s.analysis.duration }]);
    s.timeline.fit();
    s.setStatus("");
  } catch { s.setStatus("The beat finder had a problem. Playback still works."); }
  s.touch();
}

export function ingest(s: Session, entries: readonly (readonly [string, string])[]) {
  const r = importEntries(localStorage, entries);
  try { saveBackupRecord(localStorage, entries); } catch { /* the copy in rlnext.import still stands */ }
  const blocks = takesFromBackup(entries).flatMap((t) => blocksFromTake(t));
  s.project.blocks = replaceClassicBlocks(s.project.blocks, blocks);
  seedBlockIds(s.project.blocks);
  s.touch();
  s.toast(`Copied ${r.copied} Classic items into Next. Classic was not changed.`);
}

function importTemplate(s: Session, text: string) {
  try {
    const tpl = parseTemplate(text);
    const base: LookState = { preset: "clean-story", pic: 0, held: [], freeze: false, static: false, mayhem: 0.45, cycle: false, bloom: false, hits: "kick" };
    const take = templateToTake(tpl, { song: s.project.songName || tpl.song?.name || "song", name: "Imported", picCount: Math.max(1, s.clips.size), base });
    const blocks = blocksFromTake(take);
    s.project.blocks = replaceClassicBlocks(s.project.blocks, blocks);
    seedBlockIds(s.project.blocks);
    s.touch();
    s.toast(`Copied the template (${blocks.length} blocks). The file itself was not changed.`);
  } catch (e) { s.toast(e instanceof Error ? e.message : "Template could not be read."); }
}
function importLoop(s: Session, file: LoopFile) {
  if (file.format !== "redacted.nextLoop" || !Array.isArray(file.blocks)) { s.toast("That isn't a loop file."); return; }
  s.project.blocks.push(...shiftLoop(file, s.songTime()));
  s.project.loop = { a: s.songTime(), b: s.songTime() + file.b };
  s.touch();
  s.toast("Loop copied onto the timeline.");
}
async function addJson(s: Session, file: File) {
  const text = await file.text();
  let o: { format?: string; kind?: string; entries?: [string, string][] };
  try { o = JSON.parse(text); } catch { s.toast("That file isn't readable JSON."); return; }
  if (o.format === "redacted.liveTemplate") { importTemplate(s, text); return; }
  if (o.format === "redacted.nextLoop") { importLoop(s, o as LoopFile); return; }
  if (o.kind === "classic-backup" && Array.isArray(o.entries)) { ingest(s, o.entries); return; }
  s.toast("That file isn't a template, a loop, or a Classic backup.");
}
export async function addFiles(s: Session, files: File[]) {
  const media: File[] = [], jsons: File[] = [];
  for (const f of files) {
    if (f.type.startsWith("audio") || /\.(mp3|wav|m4a|aac|flac|ogg|aiff?)$/i.test(f.name)) { await loadSong(s, f, f.name, true); continue; }
    if (f.name.endsWith(".json") || f.type.includes("json")) jsons.push(f); else media.push(f);
  }
  for (const f of seriesOrder(media.map((file) => ({ name: file.name, file }))).map((x) => x.file)) await addClip(s, f);
  for (const f of jsons) await addJson(s, f);
  renderBin(s); renderLight(s); renderMatrix(s); s.touch();
}

function opt(value: string, label: string, selected: boolean) {
  const o = document.createElement("option");
  o.value = value; o.textContent = label; o.selected = selected;
  return o;
}
function btn(label: string, attrs: Record<string, string>, className = "") {
  const b = document.createElement("button");
  b.type = "button"; b.textContent = label; if (className) b.className = className;
  for (const [k, v] of Object.entries(attrs)) b.dataset[k] = v;
  return b;
}

export function renderMatrix(s: Session) {
  const root = $("matrix");
  root.replaceChildren();
  $("layer-count").textContent = LAYER_COUNT + " layers lit. 8 unlocks after the speed test.";
  const head = document.createElement("div"); head.className = "m-head";
  for (let c = 0; c < MATRIX_COLS; c++) head.append(btn("Play " + (c + 1), { act: "col", c: String(c) }));
  root.append(head);
  s.project.layers.forEach((layer, i) => {
    const row = document.createElement("div"); row.className = "m-row";
    const tools = document.createElement("div"); tools.className = "layer-tools";
    const title = document.createElement("b"); title.textContent = "L" + (i + 1); tools.append(title);
    const on = btn("", { act: "on", i: String(i) }, "switch"); on.setAttribute("aria-checked", String(layer.on)); on.setAttribute("aria-label", "Layer " + (i + 1) + " on"); on.append(document.createElement("i")); tools.append(on);
    tools.append(document.createTextNode(" FX "));
    const fx = btn("", { act: "fx", i: String(i) }, "switch"); fx.setAttribute("aria-checked", String(layer.fx)); fx.setAttribute("aria-label", "Layer " + (i + 1) + " effects"); fx.append(document.createElement("i")); tools.append(fx);
    const blend = document.createElement("select"); blend.dataset.act = "blend"; blend.dataset.i = String(i);
    ["normal", "add", "screen", "multiply", "difference"].forEach((b) => blend.append(opt(b, b, layer.blend === b)));
    const luma = document.createElement("select"); luma.dataset.act = "luma"; luma.dataset.i = String(i);
    [["off", "No cut-out"], ["black", "Cut black"], ["white", "Cut white"]].forEach(([v, l]) => luma.append(opt(v!, l!, layer.luma === v)));
    const side = document.createElement("select"); side.dataset.act = "side"; side.dataset.i = String(i);
    ["A", "B", "both"].forEach((b) => side.append(opt(b, b, layer.side === b)));
    const mode = document.createElement("select"); mode.dataset.act = "mode"; mode.dataset.i = String(i);
    [["picture", "Picture"], ["bloom", "Bloom"], ["alternate", "Alternate"], ["words", "Words"]].forEach(([v, l]) => mode.append(opt(v!, l!, layer.mode === v)));
    tools.append(blend, luma, side, mode);
    row.append(tools);
    for (let c = 0; c < MATRIX_COLS; c++) {
      const id = s.project.slots[i]?.[c];
      const cell = btn(id ? (s.clips.get(id)?.name || "Clip") : "Empty", { act: "cell", i: String(i), c: String(c) }, "cell" + (id ? "" : " empty"));
      row.append(cell);
    }
    root.append(row);
  });
}
export function renderLayerSwitches(s: Session) {
  const root = $("layer-switches");
  root.replaceChildren();
  s.project.layers.forEach((layer, i) => {
    const label = document.createElement("label");
    label.append(document.createTextNode("Layer " + (i + 1) + " "));
    const on = btn("", { layerOn: String(i) }, "switch"); on.setAttribute("aria-checked", String(layer.on)); on.setAttribute("aria-label", "Layer " + (i + 1)); on.append(document.createElement("i"));
    label.append(on, document.createTextNode(" FX "));
    const fx = btn("", { layerFx: String(i) }, "switch"); fx.setAttribute("aria-checked", String(layer.fx)); fx.setAttribute("aria-label", "Layer " + (i + 1) + " effects"); fx.append(document.createElement("i"));
    label.append(fx); root.append(label);
  });
}
export function renderParts(s: Session) {
  const root = $("parts");
  root.replaceChildren();
  const items: [keyof NextProject["parts"], string][] = [["pictures", "Pictures"], ["lyrics", "Lyrics"], ["overlays", "Overlays"], ["bursts", "Bursts"], ["nudges", "Nudges"]];
  for (const [k, label] of items) {
    root.append(document.createTextNode(label + " "));
    const b = btn("", { part: k }, "switch");
    b.setAttribute("aria-checked", String(s.project.parts[k]));
    b.setAttribute("aria-label", label);
    b.append(document.createElement("i"));
    root.append(b);
  }
}
export function renderLight(s: Session) {
  const root = $("light");
  root.replaceChildren();
  const bands: (keyof LightLanes)[] = ["kick", "snare", "bass", "guitar", "vocals", "calm"];
  for (const band of bands) {
    const label = document.createElement("label");
    label.append(document.createTextNode(band[0]!.toUpperCase() + band.slice(1) + " "));
    const sel = document.createElement("select"); sel.dataset.light = band;
    sel.append(opt("", "None", !s.project.light[band]));
    for (const c of s.clips.values()) sel.append(opt(c.id, c.name, s.project.light[band] === c.id));
    label.append(sel); root.append(label);
  }
}
export function renderBin(s: Session) {
  const items = seriesOrder([...s.clips.values()]);
  const sc = $("bin-scroll"), spacer = $("bin-spacer");
  const ROW = 62;
  spacer.style.height = Math.max(ROW, items.length * ROW) + "px";
  const start = Math.max(0, Math.floor(sc.scrollTop / ROW) - 1);
  const count = Math.max(8, Math.ceil((sc.clientHeight || 240) / ROW) + 3);
  spacer.replaceChildren();
  items.slice(start, start + count).forEach((clip, i) => {
    const row = document.createElement("div");
    row.className = "clip" + (clip.id === s.selectedClip ? " sel" : "");
    row.style.top = (start + i) * ROW + "px";
    row.dataset.id = clip.id;
    const ico = document.createElement("span"); ico.textContent = clip.kind === "video" ? "🎬" : clip.kind === "gif" ? "🎞" : "🖼";
    const body = document.createElement("div");
    const name = document.createElement("div"); name.textContent = clip.name;
    const bar = document.createElement("div"); bar.className = "bar";
    const dur = clip.kind === "image" || !(clip.dur > 0) ? 0 : clip.dur;
    const a = dur ? (clip.trimA / dur) * 100 : 0;
    const w = dur ? Math.max(4, ((clip.trimB - clip.trimA) / dur) * 100) : 100;
    const fill = document.createElement("i"); fill.style.left = a + "%"; fill.style.width = w + "%"; bar.append(fill);
    if (dur) {
      const ha = document.createElement("b"); ha.className = "h"; ha.dataset.trim = "a"; ha.style.left = a + "%";
      const hb = document.createElement("b"); hb.className = "h"; hb.dataset.trim = "b"; hb.style.left = (a + w) + "%";
      bar.append(ha, hb);
    }
    const meta = document.createElement("span"); meta.className = "dim"; meta.textContent = dur ? s.fmt(dur) : "Still";
    body.append(name, bar, meta); row.append(ico, body); spacer.append(row);
  });
  $("stage-hint").hidden = s.clips.size > 0;
}
export function syncRack(s: Session) {
  $("rack").classList.toggle("cleaned", s.project.clean);
  const heavy = activeHeavy(s.project.cards, false);
  for (const card of s.project.cards) {
    const el = document.querySelector(`.fx-card[data-id="${CSS.escape(card.id)}"]`);
    if (!el) continue;
    el.querySelector(".switch")!.setAttribute("aria-checked", card.on ? "true" : "false");
    (el.querySelector("[data-amt]") as HTMLInputElement).value = String(card.amount);
    (el.querySelector("[data-react]") as HTMLSelectElement).value = card.reacts;
    (el.querySelector("[data-layer]") as HTMLSelectElement).value = String(card.layer);
    const depth = el.querySelector("[data-depth]") as HTMLInputElement | null;
    if (depth) depth.value = String(card.ghostDepth ?? 1);
    const waiting = card.kind === "heavy" && card.on && !!heavy && heavy.id !== card.id;
    el.classList.toggle("wait", waiting);
    el.querySelector(".waitmsg")!.textContent = waiting ? "Waiting. One heavy look plays at a time." : "";
  }
  s.sw("clean", s.project.clean);
  s.sw("glitch-sound", s.project.glitchSound);
}
export function renderRack(s: Session) {
  const root = $("rack");
  root.replaceChildren();
  s.rackReady = true;
  for (const card of s.project.cards) {
    const el = document.createElement("article");
    el.className = "fx-card"; el.dataset.id = card.id;
    const head = document.createElement("header");
    const name = document.createElement("b"); name.textContent = card.name;
    const sw = btn("", { fx: card.id }, "switch"); sw.setAttribute("aria-label", card.name + " on or off"); sw.append(document.createElement("i"));
    head.append(name, sw);
    const amt = document.createElement("label"); amt.append(document.createTextNode("Amount "));
    const range = document.createElement("input"); range.type = "range"; range.min = "0"; range.max = "1"; range.step = "0.01"; range.dataset.amt = card.id; amt.append(range);
    const reactL = document.createElement("label"); reactL.append(document.createTextNode("Reacts to "));
    const react = document.createElement("select"); react.dataset.react = card.id;
    [["kick", "Kick"], ["snare", "Snare"], ["bass", "Bass"], ["guitar", "Guitar"], ["vocals", "Vocals"], ["energy", "Energy"], ["off", "Always, gentle"]].forEach(([v, l]) => react.append(opt(v!, l!, false)));
    reactL.append(react);
    const layerL = document.createElement("label"); layerL.append(document.createTextNode("Applies to "));
    const layer = document.createElement("select"); layer.dataset.layer = card.id;
    layer.append(opt("all", "All layers", false));
    for (let i = 0; i < LAYER_COUNT; i++) layer.append(opt(String(i), "Layer " + (i + 1), false));
    layerL.append(layer);
    const hint = document.createElement("p"); hint.className = "hint";
    hint.textContent = card.note || (card.kind === "heavy" ? "Heavy look. One plays at a time so the picture stays smooth." : "");
    const wait = document.createElement("p"); wait.className = "waitmsg hint";
    el.append(head, amt, reactL, layerL);
    if (card.kind === "ghost") {
      const d = document.createElement("label"); d.append(document.createTextNode("Stack "));
      const n = document.createElement("input"); n.type = "number"; n.min = "1"; n.max = "3"; n.step = "1"; n.dataset.depth = card.id; d.append(n); el.append(d);
    }
    if (card.kind === "custom") el.append(btn("Save mix", { saveMix: card.id }));
    el.append(hint, wait);
    root.append(el);
  }
  syncRack(s);
}

function applyFrame(s: Session) {
  const size = frameSize(s.project.aspect, !s.project.smooth);
  s.stage?.resize(size.w, size.h);
  $("frame").style.aspectRatio = s.project.aspect === "16:9" ? "16 / 9" : s.project.aspect === "4:5" ? "4 / 5" : "9 / 16";
  document.querySelectorAll<HTMLButtonElement>(".aspect").forEach((b) => b.classList.toggle("on", b.dataset.aspect === s.project.aspect));
  s.sw("calm", s.project.calmBlocks); s.sw("smooth", s.project.smooth);
}
function applyMode(s: Session) {
  document.body.classList.toggle("live", s.project.mode === "live");
  document.body.classList.toggle("edit", s.project.mode !== "live");
  $("mode-edit").classList.toggle("on", s.project.mode !== "live");
  $("mode-live").classList.toggle("on", s.project.mode === "live");
  s.timeline.compact = s.project.mode === "live";
  s.timeline.resize();
  if (s.project.mode === "edit") s.liveHold = s.liveHold.map(() => null);
}
function download(text: string, name: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
}
function deleteSelected(s: Session) {
  if (s.selectedBlock == null) return;
  const i = s.project.blocks.findIndex((b) => b.id === s.selectedBlock);
  if (i < 0) return;
  const [block] = s.project.blocks.splice(i, 1);
  s.history.push({ label: "Delete", undo: () => { s.project.blocks.push(block!); s.touch(); }, redo: () => { s.project.blocks = s.project.blocks.filter((b) => b.id !== block!.id); s.touch(); } });
  s.selectedBlock = null; s.touch();
}
function exportTemplate(s: Session) {
  const events: Take["events"] = [];
  let n = 1;
  for (const b of [...s.project.blocks].sort((a, c) => a.t - c.t)) {
    if (b.lane === "fx" && b.fxId) events.push({ id: n++, t: b.t, type: "preset", v: b.fxId });
    if (b.lane.startsWith("L") && b.clipId) events.push({ id: n++, t: b.t, type: "pic", v: 0 });
  }
  const lyrics = s.project.blocks.filter((b) => b.lane === "lyrics" && b.words).map((b) => ({ id: n++, start: b.t, end: b.t + b.dur, words: b.words!, card: b.card || "" }));
  const take: Take = { version: 1, name: "Next", song: s.project.songName || "song", seed: 1, start: { preset: "clean-story", pic: 0, held: [], freeze: false, static: false, mayhem: 0.4, cycle: false, bloom: false, hits: "kick" }, events, lyrics };
  const clk = s.clockNow();
  const grid = s.analysis?.grid ?? { bpm: clk.bpm, offset: clk.offset, period: clk.period, perBar: 4 };
  const tpl = buildTemplate({ take, songName: s.project.songName || "song", grid, fps: 30, appVersion: "next", ctx: { duration: s.duration(), picCount: Math.max(1, s.clips.size), beats: () => s.analysis?.hits.kick ?? [], swapEvery: () => 1 }, presetName: (id) => PRESETS.find((p) => p.id === id)?.name ?? id, picNames: [...s.clips.values()].map((c) => c.name) });
  download(JSON.stringify(tpl, null, 2), "redacted-next.rmtemplate.json", "application/json");
  s.toast("Template downloaded. Nothing on disk was overwritten.");
}
function paintExportLen(s: Session) {
  const preset = EXPORT_PRESETS.find((p) => p.id === $<HTMLSelectElement>("exp-preset").value) ?? EXPORT_PRESETS[0]!;
  const a = s.parseClock($<HTMLInputElement>("exp-from").value), b = s.parseClock($<HTMLInputElement>("exp-to").value);
  const range = clampRange(Number.isNaN(a) ? 0 : a, Number.isNaN(b) ? s.duration() : b, preset.maxSec);
  $("exp-len").textContent = range.trimmed ? "Cut to " + s.fmt(range.end - range.start) + " so it stays within the limit." : "Length " + s.fmt(range.end - range.start) + ".";
  return { preset, range };
}
function silentBuffer(sec: number) {
  const ctx = new AudioContext();
  const buf = ctx.createBuffer(2, Math.max(1, Math.ceil(sec * 44100)), 44100);
  void ctx.close();
  return buf;
}
async function finishSave(s: Session) {
  if (!s.pendingBlob) return;
  const name = exportFileName(s.project.songName, $<HTMLSelectElement>("exp-preset").value || "export");
  $("exp-anyway").hidden = true;
  try {
    const res = await fetch("/__next/save", { method: "POST", headers: { "x-filename": name, "x-audio": s.pendingAudio }, body: s.pendingBlob });
    const info = await res.json() as { path?: string; warning?: string; error?: string; converted?: boolean; audio?: string };
    if (!res.ok || !info.path) throw new Error(info.error || "Save failed");
    $("saved-path").textContent = info.path;
    const extra = info.warning || (info.converted ? "Audio was converted to AAC so TikTok can take it." : needsAacConvert(info.audio || "aac") ? "" : "Audio is AAC.");
    if (extra) $("exp-flash").textContent = ($("exp-flash").textContent + " " + extra).trim();
    s.toast("Saved. The path is in the export window.");
  } catch {
    const a = document.createElement("a"); a.href = URL.createObjectURL(s.pendingBlob); a.download = name; a.click();
    $("saved-path").textContent = "The browser downloaded " + name + ". Start Next with its launcher to save into your Videos or Movies folder.";
  }
}
async function runExport(s: Session) {
  if (!s.stage) { s.toast("The picture isn't available in this browser."); return; }
  if (!canExport()) { s.toast("This browser can't make an MP4. Use Chrome."); return; }
  const { preset, range } = paintExportLen(s);
  const song = s.songBuf ?? silentBuffer(range.end - range.start);
  if (!s.songBuf) $("exp-flash").textContent = "No song is loaded, so the file will be silent pictures.";
  s.cancelExport = false; s.exporting = true;
  s.stage.resize(preset.w, preset.h);
  const lumas: number[] = [];
  let result: { blob: Blob; audio: string } | null = null;
  try {
    result = await exportMp4({
      W: preset.w, H: preset.h, fps: preset.fps, start: range.start, end: range.end, song,
      watermark: EXPORT_FLAGS.watermark, ending: EXPORT_FLAGS.ending, glCanvas: s.stage.canvas,
      render: async (t, dt) => { await syncVideos(s, t, true); drawAt(s, t, dt); lumas.push(s.stage!.readLuma()); },
      onProgress: (p, label) => { $("exp-progress").textContent = label + " · " + Math.round(p * 100) + "%"; },
      cancelled: () => s.cancelExport,
    });
  } catch (e) { s.toast(e instanceof Error ? e.message : "Export failed."); }
  finally { s.exporting = false; applyFrame(s); }
  if (!result) return;
  const report = checkFlash(lumas, preset.fps);
  $("exp-flash").textContent = report.message;
  if (report.hard) { s.pendingBlob = null; return; }
  s.pendingBlob = result.blob; s.pendingAudio = result.audio;
  if (report.warn) { $("exp-anyway").hidden = false; return; }
  await finishSave(s);
}

function wire(s: Session) {
  $("play").onclick = () => {
    s.audio.unlock();
    if (s.audio.el) { if (s.audio.el.paused) void s.audio.el.play(); else s.audio.el.pause(); $("play").textContent = s.audio.el.paused ? "Play" : "Pause"; }
    else { s.manual = !s.manual; $("play").textContent = s.manual ? "Pause" : "Play"; }
  };
  $("stop").onclick = () => { s.manual = false; s.manualT = 0; if (s.audio.el) { s.audio.el.pause(); s.audio.el.currentTime = 0; } $("play").textContent = "Play"; s.prevT = 0; };
  $("load-song").onclick = () => $<HTMLInputElement>("file-song").click();
  $<HTMLInputElement>("file-song").onchange = () => { const f = $<HTMLInputElement>("file-song").files?.[0]; if (f) void loadSong(s, f, f.name, true); };
  $("add-clips").onclick = () => $<HTMLInputElement>("file-clips").click();
  $<HTMLInputElement>("file-clips").onchange = () => { const list = $<HTMLInputElement>("file-clips").files; if (list?.length) void addFiles(s, [...list]); };
  $("clear-clips").onclick = () => { s.clips.clear(); s.selectedClip = ""; s.project.slots = emptySlots(); renderBin(s); renderMatrix(s); renderLight(s); s.touch(); s.toast("Clip list cleared. Your original files were not touched."); };
  $("bin-scroll").addEventListener("scroll", () => renderBin(s));
  $("bin-spacer").addEventListener("click", (e) => { const row = (e.target as HTMLElement).closest(".clip") as HTMLElement | null; if (!row?.dataset.id) return; s.selectedClip = row.dataset.id; renderBin(s); });
  $("bin-spacer").addEventListener("pointerdown", (e) => {
    const h = (e.target as HTMLElement).closest("[data-trim]") as HTMLElement | null;
    if (!h) return;
    e.preventDefault(); e.stopPropagation();
    const clip = s.clips.get(((h.closest(".clip") as HTMLElement).dataset.id) || "");
    if (!clip || !(clip.dur > 0)) return;
    const bar = h.parentElement!.getBoundingClientRect();
    const edge = h.dataset.trim === "a" ? "a" : "b";
    const move = (ev: PointerEvent) => {
      const p = Math.max(0, Math.min(1, (ev.clientX - bar.left) / Math.max(1, bar.width)));
      const sec = p * clip.dur;
      if (edge === "a") clip.trimA = Math.min(sec, clip.trimB - 0.05); else clip.trimB = Math.max(sec, clip.trimA + 0.05);
      renderBin(s);
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); s.touch(); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  });
  document.querySelectorAll<HTMLButtonElement>(".aspect").forEach((b) => { b.onclick = () => { s.project.aspect = b.dataset.aspect as Aspect; applyFrame(s); s.touch(); }; });
  $("calm").onclick = () => { s.project.calmBlocks = !s.project.calmBlocks; s.sw("calm", s.project.calmBlocks); s.touch(); };
  $("smooth").onclick = () => { s.project.smooth = !s.project.smooth; applyFrame(s); s.touch(); };
  $("pop").onclick = () => $("stage-card").classList.toggle("pop");
  $("burst").onclick = () => { if (!s.project.parts.bursts) { s.toast("Bursts are off."); return; } s.burstEnv = 1; };
  $<HTMLInputElement>("words").oninput = () => { s.project.words = $<HTMLInputElement>("words").value; s.touch(); };
  $("mode-edit").onclick = () => { s.project.mode = "edit"; applyMode(s); s.touch(); };
  $("mode-live").onclick = () => { s.project.mode = "live"; applyMode(s); s.touch(); };
  $("rec").onclick = () => { s.project.rec = !s.project.rec; $("rec").classList.toggle("rec-on", s.project.rec); $("rec").textContent = s.project.rec ? "REC on" : "REC"; };
  $("lock").onclick = () => { s.project.lockBeat = !s.project.lockBeat; s.sw("lock", s.project.lockBeat); s.touch(); };
  $("tap").onclick = () => { const now = performance.now() / 1000; if (s.taps.length && now - s.taps[s.taps.length - 1]! > 2) s.taps.length = 0; s.taps.push(now); const bpm = tapBpm(s.taps); if (bpm) { s.project.bpmTap = bpm; s.bpmScale = 1; s.touch(); } };
  $("bpm-auto").onclick = () => { s.project.bpmTap = null; s.bpmScale = 1; s.taps.length = 0; s.touch(); };
  $("bpm-half").onclick = () => { if (s.project.bpmTap) s.project.bpmTap = Math.max(40, Math.round(s.project.bpmTap / 2)); else s.bpmScale = Math.max(0.25, s.bpmScale / 2); s.touch(); };
  $("bpm-double").onclick = () => { if (s.project.bpmTap) s.project.bpmTap = Math.min(220, Math.round(s.project.bpmTap * 2)); else s.bpmScale = Math.min(4, s.bpmScale * 2); s.touch(); };
  $<HTMLInputElement>("seek").addEventListener("pointerdown", () => { s.seekDrag = true; });
  $<HTMLInputElement>("seek").addEventListener("input", () => { const t = (Number($<HTMLInputElement>("seek").value) / 1000) * s.duration(); if (s.audio.el) s.audio.el.currentTime = t; else s.manualT = t; s.prevT = t; });
  window.addEventListener("pointerup", () => { s.seekDrag = false; });
  $<HTMLInputElement>("xfade").oninput = () => { s.project.x = Number($<HTMLInputElement>("xfade").value); s.project.xAuto = false; s.sw("xauto", false); s.touch(false, true); };
  document.querySelectorAll<HTMLButtonElement>(".xstyle").forEach((b) => { b.onclick = () => { s.project.xStyle = b.dataset.x as NextProject["xStyle"]; document.querySelectorAll(".xstyle").forEach((n) => n.classList.toggle("on", n === b)); s.touch(); }; });
  $("xauto").onclick = () => { s.project.xAuto = !s.project.xAuto; s.sw("xauto", s.project.xAuto); s.touch(); };
  $("clean").onclick = () => { s.project.clean = !s.project.clean; syncRack(s); s.touch(); };
  $("glitch-sound").onclick = () => { s.project.glitchSound = !s.project.glitchSound; s.sw("glitch-sound", s.project.glitchSound); s.toast(s.project.glitchSound ? "Glitch sounds are on. They stay quiet." : "Glitch sounds are off."); };
  $("parts").addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest("[data-part]") as HTMLElement | null; if (!b?.dataset.part) return; const k = b.dataset.part as keyof NextProject["parts"]; s.project.parts[k] = !s.project.parts[k]; b.setAttribute("aria-checked", String(s.project.parts[k])); s.touch(); });
  $("rack").addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const sw = t.closest("[data-fx]") as HTMLElement | null;
    if (sw?.dataset.fx) {
      const card = s.project.cards.find((c) => c.id === sw.dataset.fx);
      if (!card) return;
      card.on = !card.on;
      if (card.kind === "custom" && card.on && s.project.mix) { s.project.cards = applyMix(s.project.cards, s.project.mix); renderRack(s); }
      else syncRack(s);
      s.touch(); return;
    }
    const save = t.closest("[data-save-mix]") as HTMLElement | null;
    if (save) { s.project.mix = captureMix(s.project.cards); s.toast("Mix saved on Custom glitch. Turn that card on to use it."); s.touch(); }
  });
  $("rack").addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    const id = t.dataset.amt || t.dataset.react || t.dataset.layer || t.dataset.depth;
    const card = s.project.cards.find((c) => c.id === id);
    if (!card) return;
    if (t.dataset.amt) card.amount = Number(t.value);
    if (t.dataset.react) card.reacts = t.value as FxCard["reacts"];
    if (t.dataset.layer) card.layer = t.value === "all" ? "all" : Number(t.value);
    if (t.dataset.depth) card.ghostDepth = Math.max(1, Math.min(3, Number(t.value) || 1));
    s.touch(false, true);
  });
  $("matrix").addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest("[data-act]") as HTMLElement | null;
    if (!t) return;
    const i = Number(t.dataset.i ?? 0), c = Number(t.dataset.c ?? 0);
    if (t.dataset.act === "col") launchColumn(s, c);
    else if (t.dataset.act === "cell") {
      if (!s.project.slots[i]?.[c]) { if (!s.selectedClip) s.toast("Click a clip in the list first."); else { s.project.slots[i]![c] = s.selectedClip; renderMatrix(s); s.touch(); } }
      else if (s.project.lockBeat) { s.queued = { layer: i, slot: c, col: -1 }; s.toast("Locked. It lands on the next beat."); }
      else launchCell(s, i, c);
    } else if (t.dataset.act === "on" || t.dataset.act === "fx") {
      if (t.dataset.act === "on") s.project.layers[i]!.on = !s.project.layers[i]!.on; else s.project.layers[i]!.fx = !s.project.layers[i]!.fx;
      renderMatrix(s); renderLayerSwitches(s); s.touch();
    }
  });
  $("matrix").addEventListener("change", (e) => {
    const t = e.target as HTMLSelectElement; const i = Number(t.dataset.i ?? -1); const layer = s.project.layers[i]; if (!layer) return;
    if (t.dataset.act === "blend") layer.blend = t.value as LayerState["blend"];
    if (t.dataset.act === "luma") layer.luma = t.value as LayerState["luma"];
    if (t.dataset.act === "side") layer.side = t.value as LayerState["side"];
    if (t.dataset.act === "mode") layer.mode = t.value as LayerState["mode"];
    s.touch();
  });
  $("layer-switches").addEventListener("click", (e) => {
    const t = (e.target as HTMLElement).closest("button") as HTMLButtonElement | null; if (!t) return;
    if (t.dataset.layerOn != null) { const i = Number(t.dataset.layerOn); s.project.layers[i]!.on = !s.project.layers[i]!.on; }
    if (t.dataset.layerFx != null) { const i = Number(t.dataset.layerFx); s.project.layers[i]!.fx = !s.project.layers[i]!.fx; }
    renderLayerSwitches(s); renderMatrix(s); s.touch();
  });
  $("fill-matrix").onclick = () => {
    const list = seriesOrder([...s.clips.values()]);
    s.project.slots = emptySlots();
    list.forEach((clip, n) => { const i = Math.floor(n / MATRIX_COLS), c = n % MATRIX_COLS; if (s.project.slots[i]) s.project.slots[i]![c] = clip.id; });
    renderMatrix(s); s.touch();
  };
  $("undo").onclick = () => { s.history.undo(); };
  $("redo").onclick = () => { s.history.redo(); };
  $("zoom-fit").onclick = () => s.timeline.fit();
  $("zoom-in").onclick = () => { const mid = (s.timeline.t0 + s.timeline.t1) / 2, span = (s.timeline.t1 - s.timeline.t0) * 0.8; s.timeline.t0 = mid - span / 2; s.timeline.t1 = mid + span / 2; s.timeline.invalidate(); };
  $("zoom-out").onclick = () => { const mid = (s.timeline.t0 + s.timeline.t1) / 2, span = (s.timeline.t1 - s.timeline.t0) * 1.25; s.timeline.t0 = Math.max(0, mid - span / 2); s.timeline.t1 = s.timeline.t0 + span; s.timeline.invalidate(); };
  $<HTMLSelectElement>("nudge-kind").onchange = () => { s.timeline.nudge = $<HTMLSelectElement>("nudge-kind").value as TimelineView["nudge"]; };
  $("loop-set").onclick = () => { const t = s.songTime(); s.project.loop = { a: Math.max(0, t - 2), b: t + 6 }; s.toast("Loop marked from " + s.fmt(s.project.loop.a) + " to " + s.fmt(s.project.loop.b) + "."); s.touch(); };
  $("loop-on").onclick = () => { s.project.loopOn = !s.project.loopOn; $("loop-on").textContent = s.project.loopOn ? "Loop on" : "Loop off"; s.touch(); };
  $("save-loop").onclick = () => { if (!s.project.loop) { s.toast("Set a loop first."); return; } download(JSON.stringify(loopTemplate(s.project.blocks, s.project.loop.a, s.project.loop.b)), "redacted-next-loop.json", "application/json"); s.toast("Loop file downloaded. The timeline was not changed."); };
  $("light").addEventListener("change", (e) => { const t = e.target as HTMLSelectElement; const band = t.dataset.light as keyof LightLanes | undefined; if (!band) return; s.project.light[band] = t.value || null; s.touch(); });
  $("light-on").onclick = () => { s.project.lightOn = !s.project.lightOn; s.sw("light-on", s.project.lightOn); s.touch(); };
  $<HTMLSelectElement>("pattern").onchange = () => { s.project.pattern = $<HTMLSelectElement>("pattern").value as NextProject["pattern"]; s.touch(); };
  $<HTMLSelectElement>("gap-mode").onchange = () => { s.project.gapMode = $<HTMLSelectElement>("gap-mode").value as NextProject["gapMode"]; s.touch(); };
  $("bake-show").onclick = () => {
    if (!s.analysis) { s.toast("Load a song first so the show can follow the hits."); return; }
    const events: { band: keyof LightLanes; t: number }[] = [];
    (["kick", "snare", "guitar"] as const).forEach((band) => s.analysis!.hits[band].forEach((t) => events.push({ band, t })));
    const hop = s.analysis.feat.hop;
    for (let i = 0; i < s.analysis.feat.energy.length; i += 25) {
      const t = i * hop;
      if (s.analysis.feat.bass[i]! > 0.55) events.push({ band: "bass", t });
      if (s.analysis.feat.energy[i]! > 0.45 && s.analysis.feat.bass[i]! < 0.25) events.push({ band: "vocals", t });
      if (s.analysis.feat.energy[i]! < 0.1) events.push({ band: "calm", t });
    }
    const blocks = bakeLightShow(events, s.project.light, s.duration());
    if (!blocks.length) { s.toast("Assign a picture to at least one band first."); return; }
    s.project.blocks.push(...blocks); s.touch(); s.toast("Put " + blocks.length + " light-show blocks on layer 1.");
  };
  $("double-lyrics").onclick = () => { s.lyricEcho = !s.lyricEcho; s.toast(s.lyricEcho ? "Lyric cards also show in a corner." : "Corner lyric copies are off."); };
  $("help").onclick = () => $<HTMLDialogElement>("help-dlg").showModal();
  $("help-close").onclick = () => $<HTMLDialogElement>("help-dlg").close();
  $("export").onclick = () => {
    const sel = $<HTMLSelectElement>("exp-preset");
    if (!sel.options.length) for (const p of EXPORT_PRESETS) sel.append(opt(p.id, p.label, false));
    $<HTMLInputElement>("exp-from").value = "0:00";
    $<HTMLInputElement>("exp-to").value = s.fmt(Math.min(s.duration(), 59));
    $("exp-flash").textContent = ""; $("saved-path").textContent = ""; $("exp-anyway").hidden = true;
    paintExportLen(s); $<HTMLDialogElement>("export-dlg").showModal();
  };
  $("exp-close").onclick = () => { s.cancelExport = true; $<HTMLDialogElement>("export-dlg").close(); };
  $("exp-go").onclick = () => void runExport(s);
  $("exp-anyway").onclick = () => void finishSave(s);
  $("open-folder").onclick = () => void fetch("/__next/open", { method: "POST" }).then(() => s.toast("Opening the export folder."));
  $("exp-tpl").onclick = () => exportTemplate(s);
  $<HTMLSelectElement>("exp-preset").onchange = () => paintExportLen(s);
  $("copy-classic").onclick = () => {
    const w = window.open("http://localhost:" + CLASSIC_PORT + "/export-classic.html?send=1", "rl-classic", "width=560,height=680");
    s.toast(w ? "If Classic is open, the copy page will send your projects. Classic is not changed." : "Allow pop-up windows, then try Copy from Classic again.");
  };
  $("load-backup").onclick = () => $<HTMLInputElement>("file-json").click();
  $<HTMLInputElement>("file-json").onchange = () => { const f = $<HTMLInputElement>("file-json").files?.[0]; if (f) void addJson(s, f); };
  window.addEventListener("message", (e) => {
    if (e.origin !== "http://localhost:" + CLASSIC_PORT) return;
    const data = e.data as { type?: string; entries?: [string, string][]; cards?: { key: string; blob: Blob }[] };
    if (data?.type === "rl-classic-backup" && Array.isArray(data.entries)) {
      ingest(s, data.entries);
      for (const card of data.cards ?? []) if (card?.blob && card.key) void idbPut("cards", "classic:" + card.key, card.blob);
    }
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); const list = e.dataTransfer?.files; if (list?.length) void addFiles(s, [...list]); });
  window.addEventListener("keydown", (e) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
    if (typing) return;
    if ((e.key === "z" || e.key === "Z") && !e.metaKey && !e.ctrlKey) { e.preventDefault(); if (!s.zTold) { s.zTold = true; s.toast("The old cartoon static is gone. Turn on Real static in the FX rack if you want grain."); } return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? s.history.redo() : s.history.undo(); return; }
    if (e.key === " ") { e.preventDefault(); $("play").click(); }
    if (e.key === "r" || e.key === "R") $("rec").click();
    if (e.key === "E" && e.shiftKey) $("export").click();
    if (e.key === "Delete" || e.key === "Backspace") deleteSelected(s);
    if (e.key >= "1" && e.key <= "8") launchColumn(s, Number(e.key) - 1);
  });
  new ResizeObserver(() => {
    const r = $("frame").getBoundingClientRect();
    const c = $<HTMLCanvasElement>("words");
    const w = Math.max(2, Math.floor(r.width)), h = Math.max(2, Math.floor(r.height));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }).observe($("frame"));
}

export async function boot(s: Session) {
  if (s.project.clips.length) {
    for (const meta of [...s.project.clips]) {
      const blob = await idbGet("media", meta.id);
      if (!blob) continue;
      const created = await addClip(s, new File([blob], meta.name), meta.name);
      s.clips.delete(created.id);
      created.id = meta.id; created.trimA = meta.trimA; created.trimB = meta.trimB || created.trimB; created.dur = meta.dur || created.dur;
      s.clips.set(meta.id, created);
    }
  } else {
    for (const [url, name] of STARTERS) {
      try { const res = await fetch(url); if (!res.ok) continue; await addClip(s, new File([await res.blob()], name + ".webp", { type: "image/webp" }), name); } catch { /* starter is optional */ }
    }
    $("fill-matrix").click();
  }
  const song = await idbGet("song", "current");
  if (song) await loadSong(s, song, s.project.songName || "Song", false);
  renderBin(s); renderLight(s); renderMatrix(s);
}

export async function start() {
  const s = new Session();
  const fresh = freshCards(PRESETS.map((p) => ({ id: p.id, name: p.name })));
  const saved = loadProjectJson(localStorage);
  let cards = fresh;
  if (saved) { try { cards = mergeCards((JSON.parse(saved) as NextProject).cards ?? [], fresh); } catch { /* use fresh */ } }
  s.project = saved ? projectFromJson(saved, cards) : defaultProject(fresh);
  while (s.project.layers.length < LAYER_COUNT) s.project.layers.push(defaultLayers()[s.project.layers.length]!);
  if (s.project.slots.length < LAYER_COUNT) { const slots = emptySlots(); s.project.slots.forEach((row, i) => { if (slots[i]) slots[i] = row; }); s.project.slots = slots; }
  s.project.glitchSound = false; s.project.rec = false;
  seedBlockIds(s.project.blocks);
  s.index.rebuild(s.project.blocks);
  try { s.stage = new NextStage($<HTMLCanvasElement>("gl")); } catch (e) { s.setStatus(e instanceof Error ? e.message : "No WebGL2."); }
  s.timeline = new TimelineView({
    duration: () => s.duration(), time: () => s.songTime(),
    seek: (t) => { if (s.audio.el) s.audio.el.currentTime = t; else s.manualT = t; s.prevT = t; s.timeline.paintHead(); },
    lanes: () => laneIds(LAYER_COUNT), index: () => s.index, wave: () => s.wave,
    hits: () => {
      if (!s.analysis) return [];
      const out: { t: number; color: string }[] = [];
      const col: Record<string, string> = { kick: "#ff5a7a", snare: "#ffb02e", cymbal: "#3fd8ff", guitar: "#9b7bff" };
      for (const band of ["kick", "snare", "cymbal", "guitar"] as const) for (const t of s.analysis.hits[band]) if (t >= s.timeline.t0 && t <= s.timeline.t1) out.push({ t, color: col[band]! });
      return out;
    },
    fps: () => 30, onChange: () => s.touch(),
    addNudge: (a, b, fx) => {
      const block: TlBlock = { id: newBlockId(), lane: "nudges", t: a, dur: Math.max(0.25, b - a), label: fx, nudge: fx, amt: 0.6 };
      s.project.blocks.push(block);
      s.history.push({ label: "Nudge", undo: () => { s.project.blocks = s.project.blocks.filter((x) => x.id !== block.id); s.touch(); }, redo: () => { s.project.blocks.push(block); s.touch(); } });
      s.touch();
    },
    moveBlock: (id, t, done, orig) => {
      const b = s.project.blocks.find((x) => x.id === id); if (!b) return;
      b.t = Math.max(0, t);
      if (done && Math.abs(b.t - orig) > 0.001) { const after = b.t; s.history.push({ label: "Move", undo: () => { b.t = orig; s.touch(); }, redo: () => { b.t = after; s.touch(); } }); }
      s.touch(true, done);
    },
    select: (id) => { s.selectedBlock = id; },
  }, $("timeline"));
  wire(s);
  renderParts(s); renderRack(s); renderLayerSwitches(s); renderMatrix(s); renderLight(s);
  applyFrame(s); applyMode(s);
  $("help-body").replaceChildren();
  for (const sec of HELP) {
    const h = document.createElement("h3"); h.textContent = sec.title; $("help-body").append(h);
    for (const p of sec.body) { const el = document.createElement("p"); el.textContent = p; $("help-body").append(el); }
  }
  s.sw("lock", s.project.lockBeat); s.sw("xauto", s.project.xAuto);
  $<HTMLInputElement>("xfade").value = String(s.project.x);
  $<HTMLInputElement>("words").value = s.project.words;
  $<HTMLSelectElement>("pattern").value = s.project.pattern;
  $<HTMLSelectElement>("gap-mode").value = s.project.gapMode;
  document.querySelectorAll(".xstyle").forEach((n) => n.classList.toggle("on", (n as HTMLElement).dataset.x === s.project.xStyle));
  try {
    const health = await fetch("/__next/health").then((r) => r.json()) as { folder?: string; ffmpeg?: boolean };
    $("exp-folder").textContent = (health.folder ? "Files save to " + health.folder : "Files save through the Next launcher.") + (health.ffmpeg === false ? " ffmpeg was not found, so Opus audio cannot be converted to AAC." : "");
  } catch { $("exp-folder").textContent = "Start Next with its launcher so exports can be saved into a folder."; }
  void boot(s);
  const api = window as unknown as Record<string, unknown>;
  api.__nextPerf = s.perf; api.__nextReady = true;
  api.__scrubTest = (t: number) => { const a = performance.now(); if (s.audio.el) s.audio.el.currentTime = t; else s.manualT = t; s.prevT = t; s.index.at("L1", t); s.timeline.paintHead(); return performance.now() - a; };
  api.__nextBench = () => {
    const layers = 8, moves = 2000, pics = 500, dur = 180;
    const ms = makePerfMoves(layers, moves, pics, dur);
    const cps = buildCheckpoints(ms, layers, 64);
    const samples: number[] = [];
    for (let i = 0; i < 80; i++) { const t = ((i * 47) % 1000) / 1000 * dur; const a = performance.now(); clipsAt(ms, t, cps, layers); samples.push(performance.now() - a); }
    samples.sort((a, b) => a - b);
    return { scrubMedian: samples[samples.length >> 1], scrubMax: samples[samples.length - 1], layers, moves, pics };
  };
  requestAnimationFrame((n) => frame(s, n));
}
