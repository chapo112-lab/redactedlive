import { COVER, STATIC, CARD, LYR_COMP } from "./shaders";
import { unzipSync } from "fflate";
import { AudioEngine } from "./audio";
import { fitCard } from "./fitcard";
import { wordShapes } from "./wordshapes";
import { analyzeSong, HitCursor, BANDS, featAt, gridBeat, type HitMap, type Analysis } from "./hits";
import { gateHitStream, autoPictureCuts, watchableMinGap, hitModeAfterHitsValue, type GatedHit } from "./fxtrigger";
import { combLook, setCombLook } from "./presets/static-comb-look";
import { applyComb, combDrive, COMB_OFF, type CombState } from "./comb";
import { EdgeGlitch, EDGE_GLITCH_DEFAULT, REDACTED_GLITCH_SIGNATURE, type EdgeGlitchState } from "./edgeglitch";
import { PALETTE_PRESETS, loadPalettes, savePalette, deletePalette, paletteFromFile, pickColor, findPalette } from "./palette";
import { loadMotion, motionFrame, drawMotion, motionSets, MOTION_OFF, GROUPS, type MotionState } from "./motion";
import { reseed, rand } from "./rng";
import { compile, target, freeTargets, pass, draw, tex, type Target } from "./gl";
import { PRESETS, ICONS, STARRED, type FrameIn } from "./presets";
import { Bloom, loadPacks, type Tone } from "./bloom";
import { FrameTimer } from "./perf";
import type { AudioFrame } from "./audio";
import { exportMp4, canExport, preloadBrand, previewEnding } from "./export";
import { drawHearts, playPoofs, mixPoofs, preloadHearts, HEART_LEN } from "./hearts";
import { Timeline, timecode } from "./timeline";
import { buildTemplate, templateFileName, parseTemplate, songWarnings, templateToTake, cardKey, card916, TEMPLATE_EXT, hasToggles, toggleList, applyToggles, type LiveTemplate } from "./template";
import { saveCard, loadCard } from "./cardstore";
import { mountClipList, getTrim, setTrim, type ClipItem } from "./clips";
import { makeZip, type ZipEntry } from "./zip";
import { decodeGif, gifFrameAt, isGif } from "./gif";
import { nextFramesToWarm, swapFlashLeft, warmOrder, cycleIndex as gifCycleIndex } from "./gifswap";
import { buildProject, projectFileName } from "./moshproject";
import type { NudgeFx } from "./take";
import { onsetEnvelope, monoOf, envToB64, envFromB64, findShift } from "./align";
import { lyricAt, lyricHold, shiftLyrics, stateAt, lastEventT, punch, sortEvents, newId, loadTakes, saveTakes, type Take, type Ev, type EvType, type LookState } from "./take";
import { barBeat } from "./hits";
import {
  PIC_TRIGGERS, PIC_TRIGGER_LABEL, buildPicTimes, picSwapEvery, picTriggerFromHits, hitsFromPicTrigger,
  isPicTrigger, type PicTrigger,
} from "./piccycle";
import { getSeed, setSeed, reroll } from "./rng";
import { mountPlayerWindow } from "./playerwin";
import { loadPulse, savePulse, pulseAt, thinKicks, type PulseSetting } from "./lyricpulse";
import { riffSections, altHits, altState, maxPerSecond, ease, type AltMode, type Range as AltRange } from "./alternate";
/** Studio hook: user moves get recorded (or edit the take at the playhead). Bound later. */
let rec: (type: EvType, v: any) => void = () => {};
let applying = false;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("gl");
const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: true })!;
if (!gl) document.body.innerHTML = "<p style='padding:20px'>This browser has no WebGL2. Try Chrome.</p>";

const progCover = compile(gl, COVER), progStatic = compile(gl, STATIC), progCard = compile(gl, CARD);
// v0.13 nudge regions: one small pass, only runs inside an active region.
const progNudge = compile(gl, `#version 300 es
precision highp float; uniform sampler2D u_texture; uniform float u_time, u_amt, u_mode, u_drive; in vec2 v_uv; out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 uv = v_uv; float k = u_amt * (0.35 + 0.65 * u_drive);
  if (u_mode < 0.5) { vec3 c = texture(u_texture, uv).rgb; outColor = vec4(c * (1.0 + 0.035 * k * sin(u_time * 6.283 * 1.5)), 1.0); return; }            // hum: ±3.5% glow at 1.5 Hz
  if (u_mode < 1.5) { vec2 px = 1.0 / vec2(textureSize(u_texture, 0)); uv += vec2(sin(u_time * 6.283 * 7.0), cos(u_time * 6.283 * 5.0)) * px * 1.5 * k; } // vibrate: ≤ 1.5 px
  else if (u_mode < 2.5) { uv = (uv - 0.5) * (1.0 - 0.008 * k * (0.5 + 0.5 * sin(u_time * 6.283 * 2.0))) + 0.5; }                                     // micro pulse: ≤ 0.8% at 2 Hz
  else if (u_mode < 3.5) { uv = (uv - 0.5) * (1.0 - 0.015 * k * (0.5 + 0.5 * sin(u_time * 6.283 * 0.5))) + 0.5; }                                    // breathe: ≤ 1.5% at 0.5 Hz
  vec3 c = texture(u_texture, uv).rgb;
  if (u_mode > 3.5) { float n = hash(floor(uv * vec2(textureSize(u_texture, 0)) / 1.5) + floor(u_time * 12.0)) - 0.5; c += n * 0.03 * k; }            // shimmer: ≤ 3% grain
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`);
let nudgeTgt: ReturnType<typeof target> | null = null, nudgeW = 0, nudgeH = 0;
// Quiet-part auto-gain: levels relative to a slow rolling average so soft vocals/pads still move things a little.
let autoGain = localStorage.getItem("redactedlive.autogain") !== "0";
let lvlMid = 0.05, lvlE = 0.05, qMid = 0, qOn = 0, prevE = 0;
const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

// ---------- Presets ----------
const instances = PRESETS.map((p) => p.create(gl));
let presetIdx = 0;
const presetQuery = new URLSearchParams(location.search).get("preset");
if (presetQuery) presetIdx = Math.max(0, PRESETS.findIndex((p) => p.id === presetQuery));

let W = 0, H = 0, base!: Target;
// Phone view: the visual renders at a fixed 16:9 or 9:16 frame, letterboxed and centered.
let vertical = localStorage.getItem("redactedlive.aspect") === "9:16";
function fitPhone() {
  const st = document.getElementById("stage")!, ph = document.getElementById("phone")!;
  const r = st.getBoundingClientRect(), pad = document.fullscreenElement ? 0 : 18, a = vertical ? 9 / 16 : 16 / 9;
  const pt = parseFloat(getComputedStyle(st).paddingTop) || 0; // the floating player window has a title bar
  const aw = Math.max(10, r.width - pad * 2), ah = Math.max(10, r.height - pt - pad * 2);
  const w = Math.min(aw, ah * a);
  ph.style.width = Math.floor(w) + "px"; ph.style.height = Math.floor(w / a) + "px";
  ph.classList.toggle("vertical", vertical);
}
function resize() {
  const w = vertical ? 1080 : 1920, h = vertical ? 1920 : 1080;
  if (w === W && h === H) return;
  W = canvas.width = w; H = canvas.height = h;
  freeTargets(gl, [base]); base = target(gl, W, H);
  for (const i of instances) i.resize(W, H);
}
// ---------- Fireworks mode ----------
const fw = new Bloom();
const modeQ = new URLSearchParams(location.search).get("mode");
let fwOn = modeQ === "bloom" || modeQ === "fireworks"; // "fireworks" kept as an alias
let fwTex: WebGLTexture | null = null;
let packs: Record<string, HTMLImageElement[]> = {};
let spriteSource = "grokbot-static";
let words: HTMLCanvasElement[] = [];
const cardCache = new Map<string, HTMLImageElement | HTMLCanvasElement>();
/** User pictures, refit to the Grok Bot Static card at load time (cached per picture).
 * v0.17.4: only while Bloom is on. Decoding every photo for a mode that isn't showing
 * was a long task on the playback thread, so picture cuts landed late. */
function userSprites(onlyMine = false) {
  if (!fwOn) return [];
  return pics.filter((p) => !onlyMine || !p.def).map((p) => {
    const c = cardCache.get(p.url); if (c) return c;
    const im = new Image(); im.src = p.url;
    im.onload = () => { cardCache.set(p.url, p.def?.startsWith("grokbot-static/") ? im : fitCard(im)); refreshSprites(); };
    return im;
  });
}
function refreshSprites() {
  const P = (k: string) => packs[k] ?? [];
  const isAscii = (im: HTMLImageElement) => /ascii_/.test(im.src);
  type S = HTMLImageElement | HTMLCanvasElement;
  let list: S[] = [], w: number[] = [];
  const add = (l: S[], wt: number | ((im: HTMLImageElement) => number)) => { for (const im of l) { list.push(im); w.push(typeof wt === "number" ? wt : wt(im as HTMLImageElement)); } };
  if (spriteSource === "grokbot-static") { add(P("grokbot-static"), 3); add(P("gb-style"), 2); add(userSprites(true), 3); }
  else if (spriteSource === "gb-style") add(P("gb-style"), 1);
  else if (spriteSource === "words") { /* only the words */ }
  else if (spriteSource === "all") {
    // Favor high-detail art (katakana / ASCII): it shows effects best.
    add(P("grokbot-static"), 3); add(P("gb-style"), 2); add(P("katakana"), 4); add(P("chapo"), (im) => (isAscii(im) ? 3 : 1));
    add(P("silhouette-white"), 0.6); add(P("silhouette-black"), 0.4); add(userSprites(), 2);
  } else if (spriteSource === "katakana") add(P("katakana"), 1);
  else if (spriteSource === "white") add(P("silhouette-white"), 1);
  else if (spriteSource === "black") add(P("silhouette-black"), 1);
  else if (spriteSource === "chapo") add(P("chapo"), 1);
  else if (spriteSource === "mine") add(userSprites(), 1);
  // Word Shapes: about half of all appearances when words are set.
  if (words.length) { const tot = w.reduce((a, b) => a + b, 0) || words.length; add(words, tot / words.length); }
  if (!list.length) { add(P("grokbot-static"), 1); add(P("katakana"), 1); }
  fw.sprites = list as any; fw.weights = w;
}
void loadPacks().then((p) => { packs = p; refreshSprites(); (window as any).__packs = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v.length])); });
(window as any).__fw = fw.stats;
const _resize = resize;
new ResizeObserver(() => { fitPhone(); _resize(); fw.resize(W, H); }).observe(document.getElementById("stage")!);
mountPlayerWindow();
{ // 📖 Story: start a story edit clean (no look, no always-on static); punch effects in live.
  const b = document.createElement("button"); b.id = "story-btn"; b.className = "ghost"; b.type = "button"; b.textContent = "📖 Story (clean)";
  b.title = "Clean story template: pictures play with no effects baked in. Record (R) and punch looks, Burst and static in live.";
  b.onclick = () => { const i = PRESETS.findIndex((p) => p.id === "clean-story"); if (i >= 0) { setPreset(i); toast("Story mode: clean, no effects. Hit ● REC and punch looks in live.", true); } };
  const pw = document.getElementById("pw-float"); pw?.parentElement?.insertBefore(b, pw.nextSibling);
}

fitPhone();
resize();
fw.resize(W, H);

// ---------- Pictures (preloaded onto the GPU), hold 1–2 ----------
type Pic = { t: WebGLTexture; w: number; h: number; url: string; def?: string; name?: string;
  kind?: "image" | "gif" | "video" | "audio"; dur?: number; vid?: HTMLVideoElement; key?: string; size?: number;
  /** Tiny JPEG for the strip. The full blob stays out of <img> so Chrome doesn't re-decode it all session. */
  thumb?: string;
  /** Sampled once in a 2×2 pass so the first real cut doesn't pay the GPU upload. */
  warmed?: boolean;
  /** v0.16: decoded animated GIF (frames on the clip clock, trims like video). Absent = still (old behavior). */
  gif?: { frames: ImageBitmap[]; starts: number[]; i: number; strip?: string; tex?: (WebGLTexture | null)[] };
  /** v0.17.2: a GIF that looked animated but could not be decoded (shown as a still, badge in the clip list). */
  gifFail?: string };
const pics: Pic[] = [];
/** Pictures whose GPU upload still needs a tiny sample, soonest first when marked urgent. */
const warmQ: Pic[] = [];
let mo: MotionState = { ...MOTION_OFF }, pendingMotion: Partial<MotionState> | null = null, groupIdx = -1, motionDrawn = false;
let cur: Pic | null = null;
let held: Pic[] = [];
function thumbOf(src: CanvasImageSource, w: number, h: number): string {
  const side = 96, k = side / Math.max(w, h, 1);
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  try { return c.toDataURL("image/jpeg", 0.62); } catch { return ""; }
}
async function makePic(src: Blob | HTMLCanvasElement, url: string): Promise<Pic> {
  const bmp = src instanceof Blob ? await createImageBitmap(src) : src;
  const max = 2048, k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  let up: CanvasImageSource = bmp, w = bmp.width, h = bmp.height;
  if (k < 1) { const c = document.createElement("canvas"); w = c.width = Math.round(bmp.width * k); h = c.height = Math.round(bmp.height * k); c.getContext("2d")!.drawImage(bmp, 0, 0, w, h); up = c; }
  const t = tex(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, up);
  const p: Pic = { t, w, h, url, thumb: thumbOf(up, w, h) };
  wantWarm(p);
  return p;
}
function placeholder() {
  const c = document.createElement("canvas"); c.width = 1280; c.height = 720;
  const x = c.getContext("2d")!;
  const g = x.createLinearGradient(0, 0, 1280, 720); g.addColorStop(0, "#0b0d12"); g.addColorStop(1, "#1d2a55");
  x.fillStyle = g; x.fillRect(0, 0, 1280, 720);
  x.fillStyle = "#d8e1ff"; x.font = "800 150px Inter, system-ui, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
  x.fillText("redacted", 640, 300); x.fillStyle = "#ff2bd6"; x.fillText("LIVE", 640, 450);
  return c;
}
let placeholderPic: Pic | null = null;
void makePic(placeholder(), "").then((p) => (placeholderPic = p));

const AUDIO_EXT = /\.(mp3|wav|wave|m4a|mp4|aac|flac|ogg|oga|opus|aif|aiff|caf|webm)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|heic)$/i;
const isAudio = (f: File) => f.type.startsWith("audio/") || AUDIO_EXT.test(f.name);
const isImage = (f: File) => f.type.startsWith("image/") || IMAGE_EXT.test(f.name);
/** Every image ever loaded, by card name — a template loaded later still finds its cards here (any load order). */
const looseCards = new Map<string, File>();
let kitLoading = false;
const remember = (fs: File[]) => { for (const f of fs) if (isImage(f)) looseCards.set(cardKey(f.name), f); };
let toastT = 0;
function toast(msg: string, ok = false) {
  const t = $("toast"); t.textContent = msg; t.className = ok ? "ok" : ""; t.hidden = false;
  clearTimeout(toastT); toastT = window.setTimeout(() => (t.hidden = true), ok ? 4000 : 9000);
}
(window as any).__toast = toast;
async function addFiles(files: FileList | File[]) {
  const list = [...files]; remember(list);
  let imgs = list.filter(isImage);
  // v0.22.1: .mp4/.mov/.webm are video clips (pictures), never the song. Before this, a template's clip
  // slots went through here, the first clip replaced the song, and the 0.5 s clip looped forever.
  const vids = list.filter((f) => isVideo(f) && !isImage(f));
  const songs = list.filter((f) => isAudio(f) && !isImage(f) && !vids.includes(f));
  // Lyric card files (named like the take's cards) go to the lyric lane, never into the pictures.
  const cardNames = lyricCardNames();
  const cards = imgs.filter((f) => cardNames.has(cardKey(f.name)));
  if (cards.length) { imgs = imgs.filter((f) => !cards.includes(f)); await addCards(cards); }
  // No lyric take yet but this looks like a preset's cards folder (001-word.png …): keep them for the template, not as pictures.
  const cardLike = imgs.filter((f) => /^\d{3}-[^/]+?(_9x16)?\.png$/i.test(f.name));
  if (!kitLoading && !take?.lyrics?.length && !pendingTpl && cardLike.length >= 5) {
    imgs = imgs.filter((f) => !cardLike.includes(f));
    const m = `Kept ${cardLike.length} lyric card pictures aside — they go onto the LYRICS lane when you load the template (🎁 Presets or 📥 Import Template).`; status(m); toast(m, true);
  }
  for (const f of imgs) { try { const p = await makePic(f, URL.createObjectURL(f)); p.name = f.name; await animateGif(p, f); pics.push(p); } catch { const m = `⚠ Couldn't read ${f.name}. If it's in Google Drive, right-click it › Make available offline, then add it again.`; status(m); toast(m); } }
  for (const f of vids) { const p = await makeVideoPic(f); if (p) pics.push(p); }
  if (!cur && pics.length) cur = pics[0]!;
  if (songs[0]) await startFile(songs[0]);
  refreshSprites();
  renderThumbs();
}
/** v0.16: turn a GIF picture into an animated clip. Any failure (or a 1-frame GIF) keeps today's still. */
async function animateGif(p: Pic, f: File) {
  // v0.17.2: detect by the file's BYTES, not its name or MIME (Drive/Giphy "GIFs" are often animated WebP/PNG,
  // uppercase .GIF, or have no MIME). JS GIF decoder first, then the browser's ImageDecoder for anything else.
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await f.arrayBuffer()); } catch { return; }
  const kind = sniffImage(bytes), named = /\.gif$/i.test(f.name) || f.type === "image/gif";
  if (kind === "jpeg" || (kind === "png" && !hasAcTL(bytes)) || kind === "other") { if (named) markGifFail(p, f, "not really a GIF file"); return; }
  let reason = "";
  if (kind === "gif") {
    try {
      const head = decodeGif(bytes, 1), cap = gifFrameCap(head.w, head.h);
      const g = decodeGif(bytes, cap);
      if (g.frames.length < 2) return; // single-frame GIF: a real still
      const frames: ImageBitmap[] = []; const starts: number[] = []; let t = 0;
      const k = Math.min(1, 1024 / Math.max(g.w, g.h)), rw = Math.max(1, Math.round(g.w * k)), rh = Math.max(1, Math.round(g.h * k));
      for (const fr of g.frames) { frames.push(await createImageBitmap(new ImageData(fr.rgba, g.w, g.h), { resizeWidth: rw, resizeHeight: rh })); starts.push(t); t += fr.delay; }
      return setGif(p, f, frames, starts, t);
    } catch (e) { reason = (e as Error)?.message || "decode error"; }
  }
  const ID = (window as any).ImageDecoder;
  if (ID && !(window as any).__noImageDecoder) {
    try {
      const type = kind === "gif" ? "image/gif" : kind === "webp" ? "image/webp" : kind === "png" ? "image/png" : f.type || "image/gif";
      const dec = new ID({ data: bytes, type }); await dec.tracks.ready; const tr = dec.tracks.selectedTrack;
      const n = tr?.frameCount ?? 1; if (n < 2) { dec.close(); if (reason) markGifFail(p, f, reason); return; }
      const frames: ImageBitmap[] = []; const starts: number[] = []; let t = 0, cap = 400;
      for (let i = 0; i < Math.min(n, cap); i++) {
        const { image } = await dec.decode({ frameIndex: i });
        if (i === 0) cap = gifFrameCap(image.displayWidth, image.displayHeight);
        const k = Math.min(1, 1024 / Math.max(image.displayWidth, image.displayHeight));
        frames.push(await createImageBitmap(image, { resizeWidth: Math.max(1, Math.round(image.displayWidth * k)), resizeHeight: Math.max(1, Math.round(image.displayHeight * k)) }));
        const d = image.duration ? image.duration / 1e6 : 0.1; starts.push(t); t += d < 0.02 ? 0.1 : d; image.close();
      }
      dec.close(); return setGif(p, f, frames, starts, t);
    } catch (e) { reason ||= (e as Error)?.message || "decode error"; }
  }
  if (kind === "gif" || named) markGifFail(p, f, reason || "this browser can't animate it");
}
const gifFrameCap = (w: number, h: number) => Math.max(2, Math.min(400, Math.floor(60e6 / Math.max(1, w * h))));
function sniffImage(b: Uint8Array): "gif" | "webp" | "png" | "jpeg" | "other" {
  if (isGif(b)) return "gif";
  if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8) return "jpeg";
  return "other";
}
function hasAcTL(b: Uint8Array) { for (let i = 8; i + 8 < b.length && i < 1 << 20;) { const n = (b[i]! << 24 | b[i + 1]! << 16 | b[i + 2]! << 8 | b[i + 3]!) >>> 0; const t = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!); if (t === "acTL") return true; if (t === "IDAT") return false; i += 12 + n; } return false; }
function setGif(p: Pic, f: File, frames: ImageBitmap[], starts: number[], dur: number) {
  // v0.25: keep every decoded frame resident. Frame 0 goes on the GPU now so a beat cut is an
  // index change, not a reload. Remaining frames warm in the background (see warmPoolGifs).
  p.gif = { frames, starts, i: 0, tex: frames.map(() => null) }; p.kind = "gif"; p.dur = dur; p.key = clipKey(f); p.size = f.size; p.w = frames[0]!.width; p.h = frames[0]!.height; delete p.gifFail;
  ensureGifTex(p, 0); p.warmed = true;
}
function markGifFail(p: Pic, f: File, why: string) {
  delete p.gif; p.kind = "gif"; p.gifFail = why; p.key ??= clipKey(f); p.size = f.size;
  const m = `⚠ ${f.name}: couldn't animate this GIF (${why}). It plays as a still.`; status(m); toast(m);
}
/** One GPU texture per decoded frame, uploaded once. The cut frame binds; it does not re-upload. */
function ensureGifTex(p: Pic, i: number): WebGLTexture {
  const g = p.gif!;
  if (!g.tex) g.tex = g.frames.map(() => null);
  const have = g.tex[i]; if (have) return have;
  const t = tex(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, g.frames[i]!);
  g.tex[i] = t; return t;
}
function gifReadyFlags(p: Pic): boolean[] {
  const g = p.gif!; if (!g.tex) g.tex = g.frames.map(() => null);
  return g.tex.map((t) => !!t);
}
/** Upload up to `budget` missing frames for one GIF. Returns remaining budget. */
function warmGifBudget(p: Pic, budget: number): number {
  if (!p.gif || budget < 1) return budget;
  const need = nextFramesToWarm(gifReadyFlags(p), p.gif.i, budget);
  for (const i of need) ensureGifTex(p, i);
  return budget - need.length;
}
/** Point the clip at the frame for song time t. Upload only if that frame isn't on the GPU yet. */
function syncGif(p: Pic, t: number) {
  const g = p.gif!, i = gifFrameAt(g.starts, clipTime(p, t));
  g.i = i; if (!g.tex?.[i]) ensureGifTex(p, i);
}
/** v0.25: never free GIF frame textures. Old code dropped frames >2 ahead, so every loop and
 * every beat cut re-uploaded — swaps lagged the beat (or looked like they never fired). */
function prefetchGif(p: Pic | null) {
  if (!p?.gif || p.gif.frames.length < 2) return;
  warmGifBudget(p, 4);
}
/** Warm current + next cycle GIF first, then the rest of the pool, a few frames per tick. */
function warmPoolGifs() {
  const list = pool().filter((x) => x.gif && x.gif.frames.length > 1);
  if (!list.length) return;
  const curI = Math.max(0, cur && list.includes(cur) ? list.indexOf(cur) : 0);
  const nextI = gifCycleIndex(curI, 1, list.length);
  let budget = 4;
  for (const pi of warmOrder(list.length, curI, nextI)) {
    if (budget < 1) break;
    budget = warmGifBudget(list[pi]!, budget);
  }
}
(window as any).__gifFrame = () => (cur?.gif ? cur.gif.i : -1);
(window as any).__gifReady = (i: number) => { const p = pics[i]; return p?.gif ? gifReadyFlags(p).filter(Boolean).length : 0; };
// ---- Clips (v0.13): video pictures with per-clip trims, audio clips listed for trimming ----
const VIDEO_EXT = /\.(mp4|mov|m4v|webm)$/i;
const isVideo = (f: File) => f.type.startsWith("video/") || VIDEO_EXT.test(f.name);
const audioClips: Pic[] = [];
const clipKey = (f: File) => `${f.name}|${f.size}`;
async function makeVideoPic(f: File): Promise<Pic | null> {
  const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.loop = false; v.src = URL.createObjectURL(f);
  const ok = await new Promise<boolean>((r) => { v.onloadeddata = () => r(true); v.onerror = () => r(false); setTimeout(() => r(false), 15000); });
  if (!ok) { toast(`Couldn't open video ${f.name} in this browser.`); return null; }
  const t = tex(gl); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, v);
  return { t, w: v.videoWidth, h: v.videoHeight, url: v.src, name: f.name, kind: "video", dur: v.duration, vid: v, key: clipKey(f), size: f.size };
}
async function makeAudioClip(f: File): Promise<Pic | null> {
  const a = document.createElement("audio"); a.preload = "metadata"; a.src = URL.createObjectURL(f);
  const ok = await new Promise<boolean>((r) => { a.onloadedmetadata = () => r(true); a.onerror = () => r(false); setTimeout(() => r(false), 10000); });
  return ok ? { t: null as unknown as WebGLTexture, w: 0, h: 0, url: a.src, name: f.name, kind: "audio", dur: a.duration, key: clipKey(f), size: f.size } : null;
}
/** Clip time for song time t: loops inside the clip's trim, so live and export match. */
function clipTime(p: Pic, t: number): number { const tr = getTrim(p.key!, p.dur || 0), len = Math.max(0.05, tr.b - tr.a); return tr.a + (((t % len) + len) % len); }
function syncClip(p: Pic, t: number) {
  const v = p.vid!, want = clipTime(p, t), playing = !!audio.el && !audio.el.paused;
  if (Math.abs(v.currentTime - want) > 0.25) v.currentTime = want;
  if (playing && v.paused) void v.play().catch(() => {}); else if (!playing && !v.paused) v.pause();
}
function seekClip(p: Pic, t: number): Promise<void> {
  const v = p.vid!; if (!v.paused) v.pause();
  if (Math.abs(v.currentTime - t) < 1e-3) return Promise.resolve();
  return new Promise((r) => { const done = () => { v.removeEventListener("seeked", done); r(); }; v.addEventListener("seeked", done); v.currentTime = t; setTimeout(done, 2000); });
}
/** "Add pictures" / "Add clips": videos and audio become clips; everything else goes the usual way. */
async function addClipsThen(files: File[]) {
  const vids = files.filter((f) => isVideo(f)), auds = files.filter((f) => !isVideo(f) && isAudio(f) && !isImage(f) && fromClipBtn);
  const rest = files.filter((f) => !vids.includes(f) && !auds.includes(f));
  for (const f of vids) { const p = await makeVideoPic(f); if (p) { pics.push(p); if (!cur) cur = p; } }
  for (const f of auds) { const p = await makeAudioClip(f); if (p) audioClips.push(p); }
  for (const p of pics) if (!p.kind) { p.kind = /\.gif$/i.test(p.name || p.url) ? "gif" : "image"; p.key ??= p.name || p.def || p.url; }
  if (rest.length) await handleFiles(rest); else { refreshSprites(); renderThumbs(); }
  clipList?.refresh();
}
let fromClipBtn = false;
function clipItems(): ClipItem[] {
  return [...pics, ...audioClips].map((p) => ({ name: p.name || (p.def ? p.def.split("/").pop()! : "picture"), kind: p.kind ?? (/\.gif$/i.test(p.name || p.def || "") ? "gif" : "image"), dur: p.dur, frames: p.gif?.frames.length, bad: p.gifFail, url: p.url, key: p.key ?? (p.name || p.def || p.url) }));
}
/** v0.16: filmstrip image for a GIF row (frames side by side). */
function gifStrip(it: ClipItem): string | undefined {
  const p = pics.find((x) => x.key === it.key); if (!p?.gif) return undefined;
  if (p.gif.strip) return p.gif.strip;
  const n = Math.min(24, p.gif.frames.length), fh = 40, fw = Math.max(8, Math.round((fh * p.w) / p.h)), c = document.createElement("canvas"); c.width = n * fw; c.height = fh;
  const x = c.getContext("2d")!; for (let k = 0; k < n; k++) x.drawImage(p.gif.frames[Math.floor((k * p.gif.frames.length) / n)]!, k * fw, 0, fw, fh);
  return (p.gif.strip = c.toDataURL("image/jpeg", 0.6));
}
async function clipThumb(it: ClipItem): Promise<string | undefined> {
  if (it.kind !== "video") return it.url || undefined;
  const p = pics.find((x) => x.key === it.key); if (!p?.vid) return undefined;
  const v = document.createElement("video"); v.muted = true; v.src = p.url;
  await new Promise<void>((r) => { v.onloadeddata = () => r(); v.onerror = () => r(); setTimeout(r, 5000); });
  await new Promise<void>((r) => { v.onseeked = () => r(); v.currentTime = Math.min(1, (p.dur || 1) / 3); setTimeout(r, 3000); });
  const c = document.createElement("canvas"); c.width = 128; c.height = 72; c.getContext("2d")!.drawImage(v, 0, 0, 128, 72); v.removeAttribute("src"); v.load();
  return c.toDataURL("image/jpeg", 0.7);
}
let clipList: ReturnType<typeof mountClipList> | null = null;
/** Pictures in play: the held ones if any, else all. */
const pool = () => (held.length ? held : pics);
function renderThumbs() {
  $("drop-hint").style.display = pics.length || camOn || fwOn ? "none" : "";
  const box = $("thumbs"); box.innerHTML = "";
  pics.forEach((p, i) => {
    const d = document.createElement("div");
    d.className = "thumb" + (p === cur ? " cur" : "") + (held.includes(p) ? " held" : "");
    d.innerHTML = `<img src="${p.thumb || p.url}" title="Click: hold this one · ⌘/Shift-click: hold two" />${held.includes(p) ? '<span class="pin">📌</span>' : ""}<button class="x" title="Remove">✕</button>`;
    d.querySelector("img")!.addEventListener("click", (e) => holdClick(p, e.metaKey || e.shiftKey || e.ctrlKey));
    d.querySelector(".x")!.addEventListener("click", () => removePic(p));
    d.dataset.i = String(i);
    box.appendChild(d);
  });
  $("clear-pics").style.display = pics.length ? "" : "none";
}
function holdClick(p: Pic, add: boolean) {
  if (held.includes(p) && (held.length === 1 || add)) held = held.filter((x) => x !== p); // release
  else if (add && held.length) held = [held[held.length - 1]!, p];                       // hold two
  else held = [p];                                                                         // hold just this one
  cur = held[0] ?? p;
  renderThumbs();
  rec("hold", held.map((x) => pics.indexOf(x)));
}
function removePic(p: Pic) {
  const i = pics.indexOf(p); if (i < 0) return;
  if (p.def) { removedDefaults.add(p.def); saveRemoved(); }
  pics.splice(i, 1); held = held.filter((x) => x !== p);
  if (cur === p) cur = pics[Math.min(i, pics.length - 1)] ?? null;
  const qi = warmQ.indexOf(p); if (qi >= 0) warmQ.splice(qi, 1);
  if (p.gif?.tex) for (const gt of p.gif.tex) if (gt) gl.deleteTexture(gt);
  gl.deleteTexture(p.t);
  refreshSprites();
  renderThumbs();
}
// ---------- Default pictures (10, high detail) ----------
const DEFAULTS = [
  "grokbot-static/01_icon_1x1.webp", "grokbot-static/19_ascii_rainbow_1x1.webp", "grokbot-static/14_neon_1x1.webp", "grokbot-static/12_code_rain_16x9.webp",
  "grokbot-static/17_cosmic_holo_9x16.webp", "grokbot-static/24_glitch_1x1.webp", "grokbot-static/29_plate_black_white_1x1.webp",
  "grokbot-static/31_plate_neon_magenta_16x9.webp", "grokbot-static/32_plate_neon_lime_1x1.webp", "grokbot-static/33_plate_neon_cyan_9x16.webp",
];
const RM_KEY = "redactedlive.removedDefaults";
const removedDefaults = new Set<string>((() => { try { return JSON.parse(localStorage.getItem(RM_KEY) || "[]"); } catch { return []; } })());
const saveRemoved = () => { localStorage.setItem(RM_KEY, JSON.stringify([...removedDefaults])); updateRestore(); };
function updateRestore() { const l = document.getElementById("restore-defaults"); if (l) l.style.display = removedDefaults.size ? "" : "none"; }
async function loadDefaults() {
  for (const d of DEFAULTS) {
    if (removedDefaults.has(d) || pics.some((p) => p.def === d)) continue;
    try { const blob = await (await fetch("/sprites/" + d)).blob(); const p = await makePic(blob, "/sprites/" + d); p.def = d; pics.push(p); } catch { /* missing file */ }
  }
  if (!cur && pics.length) cur = pics[0]!;
  refreshSprites(); renderThumbs(); updateRestore();
}
function restoreDefaults() { removedDefaults.clear(); saveRemoved(); void loadDefaults(); }
(window as any).__restoreDefaults = restoreDefaults;
function clearPics() { for (const p of [...pics]) removePic(p); held = []; cur = null; renderThumbs(); }
function step(d: number) {
  const list = pool(); if (!list.length) return;
  const i = cur ? list.indexOf(cur) : -1;
  const prev = cur;
  cur = list[((i + d) % list.length + list.length) % list.length]!; markThumbs();
  notePicSwap(prev, cur);
}
/** Cheap highlight update (no DOM rebuild, so clicks never land on a stale strip). */
function markThumbs() {
  document.querySelectorAll<HTMLElement>("#thumbs .thumb").forEach((d) => {
    const p = pics[+d.dataset.i!]; d.classList.toggle("cur", p === cur);
  });
}
function go(i: number) { if (pics[i]) { cur = pics[i]!; renderThumbs(); } }

let camOn = false, camVideo: HTMLVideoElement | null = null, camTex: WebGLTexture | null = null;
async function toggleCam() {
  if (camOn) {
    (camVideo?.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
    camOn = false; camVideo = null; $("pad-cam").classList.remove("on"); renderThumbs(); return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
    camVideo = document.createElement("video"); camVideo.muted = true; camVideo.playsInline = true; camVideo.srcObject = stream;
    await camVideo.play();
    camTex ??= tex(gl);
    camOn = true; $("pad-cam").classList.add("on"); renderThumbs();
  } catch (e) { status("Camera blocked: " + (e as Error).message); }
}

// ---------- Audio + song transport ----------
const audio = new AudioEngine();
const status = (s: string) => ($("audio-status").textContent = s);
const fmt = (s: number) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00");
async function startMic() {
  try { status("🎤 " + (await audio.useMic())); $("mic").classList.add("on"); $("song-name").textContent = "🎤 Live mic"; }
  catch (e) { status("Mic blocked: " + (e as Error).message + ". Load a song instead."); }
}
let songFile: File | null = null;
async function startFile(f: File) {
  songFile = f;
  status("Loading " + f.name + "…");
  try {
    await audio.useFile(f);
    void analyze(f);
    status("🎵 " + f.name); $("mic").classList.remove("on"); $("song-name").textContent = f.name.replace(/\.[^.]+$/, ""); syncTransport();
  } catch (e) {
    status(`Couldn't play ${f.name}: ${(e as Error).message || e}. Try mp3, wav or m4a.`);
  }
}
const seek = $<HTMLInputElement>("seek");
function syncTransport() {
  const el = audio.el; if (!el) { $("play").textContent = "▶"; return; }
  $("play").textContent = el.paused ? "▶" : "⏸";
  if (!seeking && isFinite(el.duration)) seek.value = String((el.currentTime / el.duration) * 1000);
  $("time").textContent = `${fmt(el.currentTime)} / ${fmt(el.duration)}`;
}
let seeking = false;
seek.oninput = () => { seeking = true; const el = audio.el; if (el && isFinite(el.duration)) el.currentTime = (+seek.value / 1000) * el.duration; };
seek.onchange = () => { seeking = false; };
const togglePlay = () => { audio.unlock(); const el = audio.el; if (!el) return; el.paused ? void el.play() : el.pause(); syncTransport(); };
// Any tap/key unlocks audio (Chrome/Safari only allow resume() inside a gesture).
for (const ev of ["pointerdown", "keydown", "touchend"]) window.addEventListener(ev, () => audio.unlock(), { capture: true });
const aspectBtn = $<HTMLButtonElement>("aspect");
const showAspect = () => { aspectBtn.textContent = vertical ? "📱 9:16" : "🖥 16:9"; aspectBtn.title = vertical ? "Vertical (tap for wide)" : "Wide (tap for vertical)"; };
aspectBtn.onclick = () => { vertical = !vertical; localStorage.setItem("redactedlive.aspect", vertical ? "9:16" : "16:9"); showAspect(); fitPhone(); _resize(); fw.resize(W, H); };
showAspect();
(window as any).__setAspect = (v: boolean) => { if (v !== vertical) aspectBtn.click(); };
const vol = $<HTMLInputElement>("volume");
vol.value = localStorage.getItem("redactedlive.volume") ?? "1";
audio.setVolume(+vol.value);
vol.oninput = () => { audio.setVolume(+vol.value); localStorage.setItem("redactedlive.volume", vol.value); };
const banner = $("sound-banner");
banner.onclick = () => { audio.unlock(); void audio.el?.play(); };
setInterval(() => { const st = audio.ctx?.state; banner.hidden = !(audio.el && !audio.el.paused && st && st !== "running"); }, 300);
(window as any).__audioSuspend = () => audio.ctx?.suspend();
(window as any).__audioCheck = () => ({ state: audio.ctx?.state, muted: audio.el?.muted, elVolume: audio.el?.volume, paused: audio.el?.paused, gain: audio.out?.gain.value, outRms: +audio.outputRms().toFixed(4), banner: !banner.hidden });
$("play").onclick = () => { audio.unlock(); if (!audio.el) songInput.click(); else togglePlay(); };
$("stop").onclick = () => { const el = audio.el; if (!el) return; el.pause(); el.currentTime = 0; syncTransport(); };
setInterval(syncTransport, 250);

// ---------- Hits on: which drum triggers Bloom + preset reactions ----------
const HIT_MODES = ["kick", "snare", "cymbal", "guitar", "all", "random"] as const;
type HitMode = (typeof HIT_MODES)[number];
const HIT_LABEL: Record<HitMode, string> = { kick: "🥁 Kick", snare: "🪘 Snare", cymbal: "🔔 Cymbal", guitar: "🎸 Guitar", all: "✳️ All", random: "🎲 Random" };
let hitMode: HitMode = (localStorage.getItem("redactedlive.hits") as HitMode) || "kick";
if (!HIT_MODES.includes(hitMode)) hitMode = "kick";
let seekHooked: HTMLAudioElement | null = null;
let analysis: Analysis | null = null, onAnalysis = (_a: Analysis) => {};
let hitMap: HitMap | null = null, analyzing = -1;
/** Cached gated look-triggers. Key "" forces a rebuild (mode switch / new song). */
let effectKey = "";
let effectList: GatedHit[] = [];
let effectCursor: HitCursor | null = null;
const effectBand = new Map<number, string>();
const hitLog: { t: number; lag: number; band: string }[] = [];
const hitsBtn = $<HTMLButtonElement>("hits-on");
function showHits() {
  hitsBtn.innerHTML = analyzing >= 0 ? `Analyzing… ${Math.round(analyzing * 100)}%` : `Hits on: <b>${HIT_LABEL[hitMode]}</b>`;
  hitsBtn.classList.toggle("busy", analyzing >= 0);
  hitsBtn.title = hitMap ? `Found ${BANDS.map((b) => `${hitMap![b].length} ${b}`).join(", ")}. Click to change.` : "Load a song to separate kick / snare / cymbal / guitar";
}
hitsBtn.onclick = () => { hitMode = HIT_MODES[(HIT_MODES.indexOf(hitMode) + 1) % HIT_MODES.length]!; localStorage.setItem("redactedlive.hits", hitMode); showHits(); effectKey = ""; rec("hits", hitMode); };
showHits();

// ---------- Change picture on: real onsets (kick/snare/hi-hat/any) or grid (beat/bar) ----------
let picTrigger: PicTrigger = (() => {
  const s = localStorage.getItem("redactedlive.picOn") || "";
  if (isPicTrigger(s)) return s;
  return picTriggerFromHits(hitMode);
})();
let picSens = Math.max(0, Math.min(1, +(localStorage.getItem("redactedlive.picSens") ?? 0.85)));
let picMinGap = Math.max(0.02, Math.min(1, +(localStorage.getItem("redactedlive.picMinGap") ?? 0.08)));
function showPicOn() {
  const sel = $<HTMLSelectElement>("pic-on");
  if (sel && sel.value !== picTrigger) sel.value = picTrigger;
  const lab = PIC_TRIGGER_LABEL[picTrigger];
  $("pad-cycle").title = `Cycle pictures on ${lab} (C). GIFs stay preloaded so the cut is instant.`;
  const hint = $("pic-on-hint");
  const effGap = watchableMinGap(picTrigger, picMinGap, analysis?.grid.period);
  if (hint) hint.textContent = picTrigger === "beat" || picTrigger === "bar"
    ? `${lab} (tempo grid)`
    : `${lab} · real hits · gap ${effGap.toFixed(2)}s · sens ${Math.round(picSens * 100)}%`;
  syncSwapHud();
}
/** Apply a Hits-on / take value. Beat and bar clear a stuck all-hit stream. */
function applyHitSelection(hitsValue: string, persist: boolean) {
  const next = hitModeAfterHitsValue(hitMode, hitsValue);
  if (!HIT_MODES.includes(next as HitMode) || next === hitMode) return;
  hitMode = next as HitMode;
  if (persist) localStorage.setItem("redactedlive.hits", hitMode);
  effectKey = "";
  showHits();
}
function setPicTrigger(t: PicTrigger, record = true) {
  picTrigger = t;
  localStorage.setItem("redactedlive.picOn", t);
  // Any hit turns Hits-on to All. Every beat / bar must turn that stream back
  // off, or looks keep retriggering on every hat after the control moves.
  applyHitSelection(hitsFromPicTrigger(t), true);
  stepCache.clear();
  showPicOn();
  if (record) rec("hits", hitsFromPicTrigger(t));
}

async function analyze(f: File) {
  hitMap = null; analysis = null; effectKey = ""; effectList = []; effectCursor = null; effectBand.clear(); analyzing = 0; showHits();
  try {
    const an = await analyzeSong(f, (p) => { analyzing = p; showHits(); });
    analysis = an; hitMap = an.hits; onAnalysis(an); altRecalc();
  } catch (e) { console.warn("analysis failed", e); }
  analyzing = -1; showHits();
}
/** Rebuild gated look-triggers. Cursor parks at `t` so a mode switch does not replay the whole song. */
function syncEffectClock(t: number) {
  if (!analysis) { effectList = []; effectCursor = null; effectKey = ""; effectBand.clear(); return; }
  const h = analysis.hits;
  const key = `${hitMode}|${h.kick.length}:${h.snare.length}:${h.cymbal.length}:${h.guitar.length}|${analysis.grid.offset}|${analysis.grid.period}|${analysis.duration}`;
  if (key === effectKey && effectCursor) return;
  effectKey = key;
  effectList = gateHitStream(h, hitMode, { duration: analysis.duration, grid: analysis.grid });
  effectBand.clear();
  for (const hit of effectList) effectBand.set(hit.t, hit.band);
  effectCursor = new HitCursor(effectList.map((hit) => hit.t));
  effectCursor.reset(t);
}
/** Song-clock hit for the current mode, or null when there's no analysis (mic / still analyzing). */
function songHit(): boolean | null {
  const el = audio.el;
  if (!hitMap || !analysis || !el) return null;
  const t = el.currentTime;
  syncEffectClock(t);
  if (el !== seekHooked) { seekHooked = el; el.addEventListener("seeked", () => { effectCursor?.reset(el.currentTime); }); }
  // While paused, keep the cursor on the playhead so hitting play doesn't dump a backlog of onsets.
  if (el.paused) { effectCursor?.reset(t); return false; }
  const crossed = effectCursor!.step(t);
  if (!crossed.length) return false;
  for (const o of crossed) {
    const band = effectBand.get(o) ?? hitMode;
    // Hi-hat crackle only when this mode actually kept a cymbal. Hats used to
    // force a tick in every mode, so turning All off didn't calm a busy section.
    if (band === "cymbal") trackHi = true;
    hitLog.push({ t: o, lag: +(t - o).toFixed(3), band });
  }
  if (hitLog.length > 4000) hitLog.splice(0, hitLog.length - 4000);
  return true;
}
(window as any).__hits = () => ({ mode: hitMode, analyzing, map: hitMap, log: hitLog, grid: analysis?.grid ?? null, gated: effectList });
(window as any).__picOn = () => ({ trigger: picTrigger, sens: picSens, minGap: picMinGap, times: analysis ? stepsFor(picTrigger) : [], swaps: swapShown });
(window as any).__setPicOn = (t: PicTrigger, o?: { sens?: number; minGap?: number }) => {
  if (o?.sens != null) { picSens = o.sens; localStorage.setItem("redactedlive.picSens", String(picSens)); }
  if (o?.minGap != null) { picMinGap = o.minGap; localStorage.setItem("redactedlive.picMinGap", String(picMinGap)); }
  setPicTrigger(t, false);
};
(window as any).__seekTo = (t: number) => { if (audio.el) { audio.el.currentTime = t; void audio.el.play(); } };
(window as any).__setHits = (m: HitMode) => { hitMode = m; effectKey = ""; showHits(); hitLog.length = 0; };

/** Song mode: levels come from the offline track (same every run). "?feel=live" keeps the old live analyser. */
let liveFeel = new URLSearchParams(location.search).get("feel") === "live" || localStorage.getItem("redactedlive.feel") === "live";
let trackHi = false;
const useTrack = () => !!(analysis && audio.el && !liveFeel && !$("mic").classList.contains("on"));
function readAudio() {
  const f = audio.read(performance.now() / 1000);
  if (useTrack()) {
    const v = featAt(analysis!.feat, audio.el!.currentTime);
    f.bass = v.bass; f.mid = v.mid; f.hi = v.hi; f.energy = v.energy; f.bassRaw = v.bass; f.hiHit = false; f.bpm = Math.round(analysis!.grid.bpm);
  }
  return f;
}
{ const lf = $<HTMLInputElement>("live-feel"); lf.checked = liveFeel; lf.onchange = () => (window as any).__feel(lf.checked ? "live" : "track"); }
(window as any).__feel = (v?: "live" | "track") => { if (v) { liveFeel = v === "live"; localStorage.setItem("redactedlive.feel", v); } return liveFeel ? "live" : "track"; };
let latest = audio.read(0), pendingBeat = false, pendingHi = false, kickPeak = 0, beatAt = -1, hiAt = -1;
setInterval(() => {
  if (offline) return;
  const f = readAudio(); latest = f; trackHi = false; const now = performance.now();
  kickPeak = Math.max(kickPeak * 0.9, f.bassRaw);
  const sh = songHit(); if (sh ?? f.beat) { pendingBeat = true; beatAt = now; } if (f.hiHit || trackHi) { pendingHi = true; hiAt = now; }
  // Picture cuts follow this same audio clock. If the display loop is late, present now
  // so the new photo lands with the hit instead of waiting on the next animation frame.
  clockPictures();
}, 8);

// ---------- Look state ----------
let frozen = false;
let mayhem = 0.45, beatCycle = true, beatsSinceSwap = 0, beatIndex = 0;
/** v0.25: brief stage flash + HUD counter so GIF beat-cuts are obvious. Click #swapn to toggle. */
let swapFlashAt = 0, swapShown = 0, showSwapFlash = localStorage.getItem("redactedlive.showSwaps") !== "0";
let staticAmt = 0.5, staticOn = false, crackle = 0, buzz = 0, sBurst = 0, hiS = 0;
let midS = 0, beatLen = 0.5, lastBeatMs = 0;
let hit = 0, burst = 0, burstFired = false, bassS = 0, energyS = 0, zoom = 1;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const swapEvery = (m: number, hits?: string) => picSwapEvery(picTriggerFromHits(hits ?? hitsFromPicTrigger(picTrigger)), m);

// ---------- Frame loop ----------
const perf = new FrameTimer(240);
(window as any).__perf = perf;
const stats = { frameP95: 0, frameAvg: 0, kickPeak: 0, fireworks: false, mid: 0, frozen: false, held: 0, pics: 0, preset: PRESETS[presetIdx]!.id, crackles: 0, staticHi: 0, fps: 0, frames: 0, beats: 0, bass: 0, energy: 0, hit: 0, swaps: 0, bpm: 0, songTime: 0, songPaused: true };
(window as any).__live = stats;
let last = performance.now(), fpsT = last, fpsN = 0, lastFrameAt = 0;
const t0 = performance.now();
/** Set during export: the frame is driven by song time, not the wall clock or live audio. */
let offline: { t: number; dt: number; a: AudioFrame } | null = null, exporting = false;
function frame(nowMs: number) {
  requestAnimationFrame(frame);
  if (exporting) return;
  // The audio tick may have just presented a late cut. Don't decay envelopes twice.
  if (performance.now() - lastFrameAt < 12) return;
  pump(nowMs);
}
function pump(nowMs: number) {
  if (exporting) return;
  lastFrameAt = performance.now();
  const tStart = lastFrameAt;
  try { renderFrame(nowMs); drawLyric(audio.el ? audio.el.currentTime : -1); } finally { perf.add(performance.now() - tStart); }
}
function renderFrame(nowMs: number) {
  const dt = offline ? offline.dt : Math.min(0.1, (nowMs - last) / 1000); if (!offline) last = nowMs;
  const songT = offline ? offline.t : audio.el && analysis && !liveFeel ? audio.el.currentTime : -1;
  reseed(songT >= 0 ? Math.round(songT * 60) : stats.frames);
  studioFrame();
  tickSwapFlash(nowMs);
  if (!offline) { liveMotionFrame(songT); liveHeartsFrame(songT); }
  fpsN++; if (nowMs - fpsT >= 500) { stats.fps = Math.round((fpsN * 1000) / (nowMs - fpsT)); fpsN = 0; fpsT = nowMs; $("fps").textContent = `${stats.fps} fps · ${perf.p95().toFixed(1)} ms`; stats.frameP95 = +perf.p95().toFixed(2); stats.frameAvg = +perf.avg().toFixed(2); }
  stats.frames++;
  const a = offline ? offline.a : { ...latest, beat: pendingBeat, hiHit: pendingHi }; if (!offline) { pendingBeat = false; pendingHi = false; }
  const preset = PRESETS[presetIdx]!;
  bassS = lerp(bassS, a.bass, 0.35); energyS = lerp(energyS, a.energy, 0.25);
  if (a.beat && pendingLook !== null) { const pl = pendingLook; pendingLook = null; setPreset(pl); }
  // Quantized keypad picture: land on this beat, before the draw, and don't also auto-step.
  let stepped = false;
  if (a.beat && pendingStep) { const d = pendingStep; pendingStep = 0; step(d); recPic(); beatsSinceSwap = 0; stepped = true; }
  if (a.beat) {
    hit = 1; beatIndex++;
    if (songCycle()) stats.swaps++;
    { const g = (nowMs - lastBeatMs) / 1000; if (g > 0.25 && g < 1.5) beatLen = beatLen * 0.7 + g * 0.3; lastBeatMs = nowMs; }
    if (preset.beatZoom) zoom = 1 + 0.015 + 0.04 * mayhem;
    stats.beats++; $("beatdot").classList.add("on"); setTimeout(() => $("beatdot").classList.remove("on"), 80);
    if (!stepped && !songCycle() && beatCycle && !camOn && !fwOn && pool().length > 1 && ++beatsSinceSwap >= swapEvery(mayhem)) { beatsSinceSwap = 0; step(1); stats.swaps++; }
  }
  hiS = lerp(hiS, a.hi, 0.3);
  if (autoGain) { // rolling level (~4 s); "quiet" when the track is soft overall
    const kl = 1 - Math.exp(-dt / 4); lvlMid += (a.mid - lvlMid) * kl; lvlE += (a.energy - lvlE) * kl;
    const quiet = 1 - Math.min(1, Math.max(0, (lvlE - 0.12) / 0.2));
    const nm = Math.min(1, Math.max(0, a.mid / (lvlMid + 0.02) - 0.7)), on = Math.min(1, Math.max(0, (a.energy - prevE) / (lvlE + 0.02) * 2)); prevE = a.energy;
    qMid += (nm * quiet - qMid) * (1 - Math.exp(-dt / (nm * quiet > qMid ? 0.15 : 0.5)));
    qOn += (on * quiet - qOn) * (1 - Math.exp(-dt / (on * quiet > qOn ? 0.08 : 0.35)));
  } else { qMid = 0; qOn = 0; }
  midS = lerp(midS, a.mid, 1 - Math.exp(-dt / 0.25)); // sustained: ~¼ s
  if (a.hiHit) { crackle = 1; stats.crackles++; }
  if (a.beat) buzz = 1;
  crackle *= Math.exp(-dt / 0.09); buzz *= Math.exp(-dt / 0.08);
  sBurst = staticOn ? 1 : sBurst * Math.exp(-dt / 0.3);
  hit *= Math.exp(-dt / 0.16); burst *= Math.exp(-dt / 0.45); zoom = lerp(zoom, 1, 1 - Math.exp(-dt / 0.12));
  const h = Math.min(1, Math.max(hit, burst));
  Object.assign(stats, { kickPeak: +kickPeak.toFixed(3), fireworks: fwOn, mid: +midS.toFixed(3), frozen, held: held.length, pics: pics.length, preset: preset.id, staticHi: +Math.max(crackle, hiS * 0.5).toFixed(3), bass: +bassS.toFixed(3), energy: +energyS.toFixed(3), hit: +h.toFixed(3), bpm: a.bpm,
    songTime: audio.el ? +audio.el.currentTime.toFixed(2) : 0, songPaused: audio.el ? audio.el.paused : true });
  $("m-beat").style.width = h * 100 + "%"; $("m-bass").style.width = bassS * 100 + "%"; $("m-energy").style.width = energyS * 100 + "%";
  if (a.bpm) $("bpm").textContent = "BPM ~" + a.bpm;

  // Source: live cam or the current picture.
  let srcTex: WebGLTexture, sw: number, sh: number;
  (stats as any).alt = null;
  if (altDraw(songT)) {
    altTex ??= tex(gl);
    gl.bindTexture(gl.TEXTURE_2D, altTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, altCanvas!);
    srcTex = altTex; sw = altCanvas!.width; sh = altCanvas!.height;
    (stats as any).alt = altState(alt.hits, songT, alt.pics.length, alt.mode).k;
  } else if (fwOn && !frozen) {
    if (a.beat) fw.beatTime = beatAt; // detector time, so lag is measured from the real beat
    fw.update(dt, { beat: a.beat, beatLen, mayhem, burst: burstFired });
    fw.draw();
    fwTex ??= tex(gl);
    gl.bindTexture(gl.TEXTURE_2D, fwTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, fw.canvas);
    srcTex = fwTex; sw = fw.canvas.width; sh = fw.canvas.height;
  } else if (camOn && camVideo && camVideo.readyState >= 2 && camTex) {
    gl.bindTexture(gl.TEXTURE_2D, camTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, camVideo);
    srcTex = camTex; sw = camVideo.videoWidth; sh = camVideo.videoHeight;
  } else {
    const pic = cur ?? placeholderPic; if (!pic) return;
    if (pic.vid && pic.vid.readyState >= 2) {
      if (!offline) syncClip(pic, songT >= 0 ? songT : (nowMs - t0) / 1000);
      gl.bindTexture(gl.TEXTURE_2D, pic.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, pic.vid);
    }
    if (pic.gif) syncGif(pic, songT >= 0 ? songT : (nowMs - t0) / 1000);
    const gt = pic.gif && pic.gif.i >= 0 ? pic.gif.tex?.[pic.gif.i] : undefined;
    srcTex = gt || pic.t; sw = pic.w; sh = pic.h;
  }
  { const pl = (window as any).__picLog as any[] | undefined; if (pl) pl.push({ t: songT, off: !!offline, pic: cur ? pics.indexOf(cur) : -1, fw: fwOn, cam: camOn, beat: a.beat }); }
  if (frozen) return;
  const time = songT >= 0 ? songT : (nowMs - t0) / 1000;
  gl.viewport(0, 0, W, H);
  pass(gl, progCover, srcTex, base, time);
  gl.uniform2f(progCover.u("u_res"), W, H); gl.uniform2f(progCover.u("u_img"), sw, sh); gl.uniform1f(progCover.u("u_zoom"), zoom);
  draw(gl);
  // Auto-gain adds at most a gentle 0.45 / 0.3 to mids/bass during quiet stretches only.
  const f: FrameIn = { gl, W, H, time, dt, base, mayhem, beat: a.beat, beatIndex, hit, burst, burstFired, bass: Math.max(bassS, 0.3 * qOn), energy: energyS, hi: Math.max(hiS, crackle), mid: Math.max(midS, 0.45 * qMid) };
  (stats as any).quietMid = +qMid.toFixed(3);
  burstFired = false;
  lastFrame = f;
  let out = instances[presetIdx]!.render(f);
  { // nudge regions
    const nt = songT >= 0 ? songT : -1, nz = nt >= 0 ? take?.nudges?.find((n) => n.on && nt >= n.a - 0.3 && nt <= n.b + 0.3) : undefined;
    if (nz) {
      const edge = Math.min(1, Math.max(0, (nt - nz.a + 0.3) / 0.3), Math.max(0, (nz.b + 0.3 - nt) / 0.3));
      if (!nudgeTgt || nudgeW !== W || nudgeH !== H) { if (nudgeTgt) freeTargets(gl, [nudgeTgt]); nudgeTgt = target(gl, W, H); nudgeW = W; nudgeH = H; }
      pass(gl, progNudge, out, nudgeTgt, time);
      gl.uniform1f(progNudge.u("u_amt"), nz.amt * edge * edge * (3 - 2 * edge)); gl.uniform1f(progNudge.u("u_mode"), ["hum", "vibrate", "pulse", "breathe", "shimmer"].indexOf(nz.fx));
      gl.uniform1f(progNudge.u("u_drive"), Math.min(1, Math.max(qMid, midS, bassS))); draw(gl); out = nudgeTgt.t;
      (stats as any).nudge = nz.fx;
    } else (stats as any).nudge = null;
  }
  // REDACTED Glitch (v0.24): Edge Spark + bar slices + hidden word, before the static
  {
    const egSel = $<HTMLSelectElement>("eg-picOn");
    const egTrig = (egSel && isPicTrigger(egSel.value) ? egSel.value : "kick") as PicTrigger;
    if (eg.st.beatSync && analysis && songT >= 0) {
      const times = stepsFor(egTrig);
      const prevT = offline ? offPrev : songT - Math.max(dt, 1 / 120);
      if (countIn(times, prevT, songT) > 0) eg.beat(time);
    } else if (a.beat) {
      eg.beat(time);
    }
  }
  out = eg.apply(out, W, H, time, base.t); (stats as any).edgeGlitch = eg.st.on ? eg.maskSource : null;
  if (eg.st.on && stats.frames % 30 === 0) $("eg-mask").textContent = "subject: " + (eg.maskSource === "segmenter" ? "found (on-device model)" : "quick guess (model loading or offline)");
  // Buzzy static → screen
  const S = progStatic; pass(gl, S, out, null, time);
  gl.uniform1f(S.u("u_amt"), PRESETS[presetIdx]!.clean && !staticOn ? 0 : staticAmt * lerp(0.45, 1.25, mayhem));
  gl.uniform1f(S.u("u_hi"), Math.min(1, Math.max(crackle, hiS * 0.5)));
  gl.uniform1f(S.u("u_beat"), buzz); gl.uniform1f(S.u("u_bass"), bassS * bassS); gl.uniform1f(S.u("u_burst"), sBurst);
  draw(gl);
  const pxLog = (window as any).__pxLog as { t: number; pic: number; r: number; g: number; b: number }[] | undefined;
  if (pxLog && !offline) {
    const picI = cur ? pics.indexOf(cur) : -1;
    const prev = pxLog[pxLog.length - 1];
    if (!prev || prev.pic !== picI) {
      const buf = new Uint8Array(16 * 4);
      gl.readPixels((W / 2) | 0, (H / 2) | 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let r = 0, g = 0, b = 0; for (let i = 0; i < buf.length; i += 4) { r += buf[i]!; g += buf[i + 1]!; b += buf[i + 2]!; }
      pxLog.push({ t: songT, pic: picI, r, g, b });
    }
  }
}
requestAnimationFrame(frame);

// ---------- Preset board (👍 keep / 👎 hide in localStorage) ----------
const VOTES_KEY = "redactedlive.votes";
let votes: Record<string, "keep" | "hide"> = {};
try { votes = JSON.parse(localStorage.getItem(VOTES_KEY) || "{}"); } catch { votes = {}; }
let showHidden = false;
function vote(id: string, v: "keep" | "hide") {
  if (votes[id] === v) delete votes[id]; else votes[id] = v;
  localStorage.setItem(VOTES_KEY, JSON.stringify(votes));
  if (v === "hide") { const p = PRESETS.find((x) => x.id === id); if (p) toast(votes[id] === "hide" ? `Hid "${p.name}". To bring it back: "Show hidden" under the looks, then ↩ on it (or "Reset ratings").` : `"${p.name}" is back.`, true); }
  if (v === "hide" && votes[id] === "hide" && PRESETS[presetIdx]!.id === id) {
    const next = PRESETS.findIndex((p) => votes[p.id] !== "hide"); if (next >= 0) setPreset(next);
  }
  renderBoard();
}
// Right-side control surface: compact labelled keys in groups, LED on when active. Each group shows one row of
// keys; a small "▸ more" expander opens the rest, and the group header folds the whole group. State is remembered.
const BOARD_GROUPS: { id: string; name: string; test: (id: string) => boolean }[] = [
  { id: "sig", name: "Signature", test: (id) => ["ghost-peel", "prism-radial-static", "electric-edge", "holo-drift", "static-phantom", "static-comb", "neon-echo", "hard-contrast-ghost", "color-peel", "radial-shake-wild", "static-meltdown", "soft-flash"].includes(id) },
  { id: "combo", name: "Combos", test: (id) => id.startsWith("combo-") },
  { id: "gentle", name: "Gentle", test: (id) => ["micro-chroma", "scan-breathe", "grain-shimmer", "edge-peel-drift", "vocal-swell"].includes(id) },
  { id: "single", name: "Single FX", test: (id) => id.startsWith("fx-") },
  { id: "stack", name: "Stacks & Chains", test: (id) => id.startsWith("nest-") },
  { id: "clean", name: "Clean", test: (id) => id === "clean-story" },
];
const BOARD_UI_KEY = "redactedlive.board.v2";
const boardUi: Record<string, "fold" | "open"> = (() => { try { return JSON.parse(localStorage.getItem(BOARD_UI_KEY) || "{}"); } catch { return {}; } })();
const saveBoardUi = () => localStorage.setItem(BOARD_UI_KEY, JSON.stringify(boardUi));
const ROW_KEYS = 2;
function renderBoard() {
  const board = $("board"); board.innerHTML = ""; board.classList.add("console");
  const keyFor = (p: (typeof PRESETS)[number], i: number) => {
    const hidden = votes[p.id] === "hide";
    const ic = ICONS[p.id] ?? { emoji: "✨", a: "#2b5cff", b: "#ff2bd6" };
    const t = document.createElement("div");
    t.className = "tile key" + (STARRED.has(p.id) ? " starred" : "") + (i === presetIdx ? " on" : "") + (votes[p.id] === "keep" ? " kept" : "") + (hidden ? " hidden-tile" : "");
    t.id = "preset-" + p.id; t.setAttribute("role", "button"); t.tabIndex = 0;
    t.title = `${p.name} — ${p.blurb}`;
    t.innerHTML = `<i class="led"></i><span class="glyph">${ic.emoji}</span><span class="name">${p.name.replace(/ ⭐$/, "")}</span>
      <span class="votes"><button class="keep" title="Keep (pin to Favorites)">▲</button><button class="hide" title="${hidden ? "Unhide" : "Hide"}">${hidden ? "↩" : "✕"}</button></span>`;
    t.addEventListener("click", () => { clClosedFor = false; setPreset(i); });
    t.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); setPreset(i); } });
    t.querySelector(".keep")!.addEventListener("click", (e) => { e.stopPropagation(); vote(p.id, "keep"); });
    t.querySelector(".hide")!.addEventListener("click", (e) => { e.stopPropagation(); vote(p.id, "hide"); });
    return t;
  };
  const group = (id: string, name: string, keys: HTMLElement[], extra?: HTMLElement) => {
    if (!keys.length && !extra) return;
    const g = document.createElement("section"); g.className = "grp"; g.dataset.g = id;
    const folded = boardUi[id] === "fold", open = boardUi[id + ":more"] === "open";
    const active = keys.some((k) => k.classList.contains("on"));
    g.innerHTML = `<header><button class="fold" title="Fold or unfold this group" aria-expanded="${!folded}">${folded ? "▸" : "▾"}</button><span class="gname">${name}</span><i class="led${active ? " lit" : ""}"></i><span class="gcount">${keys.length}</span></header>`;
    g.querySelector(".fold")!.addEventListener("click", () => { boardUi[id] = folded ? "open" : "fold"; saveBoardUi(); renderBoard(); });
    if (!folded) {
      const grid = document.createElement("div"); grid.className = "keys";
      if (extra) grid.appendChild(extra);
      // The active key always stays visible, even inside a closed "more" section.
      const limit = ROW_KEYS * 3 - (extra ? 1 : 0);
      keys.forEach((k, n) => { if (open || n < limit || k.classList.contains("on")) grid.appendChild(k); });
      g.appendChild(grid);
      if (keys.length > limit) {
        const m = document.createElement("button"); m.className = "more-keys";
        m.textContent = open ? "▴ less" : `▸ ${keys.length - limit} more`;
        m.addEventListener("click", () => { boardUi[id + ":more"] = open ? "fold" : "open"; saveBoardUi(); renderBoard(); });
        g.appendChild(m);
      }
    }
    board.appendChild(g);
  };
  let hiddenCount = 0;
  const visible = PRESETS.map((p, i) => ({ p, i })).filter(({ p }) => { const h = votes[p.id] === "hide"; if (h) hiddenCount++; return !h || showHidden; });
  const fav = visible.filter(({ p }) => STARRED.has(p.id) || votes[p.id] === "keep");
  const fwKey = document.createElement("div");
  fwKey.className = "tile key template" + (fwOn ? " on" : ""); fwKey.id = "tpl-fireworks";
  fwKey.title = "Bloom template: pictures bloom toward you, place to place on the beat (with Electric Edge)";
  fwKey.innerHTML = `<i class="led"></i><span class="glyph">🌸</span><span class="name">Bloom<small>tmpl</small></span>`;
  fwKey.addEventListener("click", () => setFireworks(!fwOn));
  group("fav", "Favorites", fav.map(({ p, i }) => keyFor(p, i)), fwKey);
  for (const G of BOARD_GROUPS) group(G.id, G.name, visible.filter(({ p }) => G.test(p.id) && !fav.some((f) => f.p === p)).map(({ p, i }) => keyFor(p, i)));
  const rest = visible.filter(({ p }) => !fav.some((f) => f.p === p) && !BOARD_GROUPS.some((G) => G.test(p.id)));
  group("other", "Other", rest.map(({ p, i }) => keyFor(p, i)));
  const link = $("show-hidden");
  $("reset-ratings").style.display = Object.keys(votes).length ? "" : "none";
  link.textContent = hiddenCount ? (showHidden ? "Hide the hidden ones" : `Show hidden (${hiddenCount})`) : "";
}
function resetRatings() {
  const n = Object.keys(votes).length; if (!n) { toast("No ratings to reset.", true); return; }
  if (!confirm(`Reset all ${n} look rating(s)? Every hidden look comes back and 👍 marks are cleared.`)) return;
  votes = {}; localStorage.removeItem(VOTES_KEY); showHidden = false; renderBoard(); toast("Ratings reset — all looks are back.", true);
}
$("reset-ratings").addEventListener("click", (e) => { e.preventDefault(); resetRatings(); });
(window as any).__resetRatings = () => { votes = {}; localStorage.removeItem(VOTES_KEY); renderBoard(); };
$("show-hidden").addEventListener("click", (e) => { e.preventDefault(); showHidden = !showHidden; renderBoard(); });
function setFireworks(on: boolean) {
  if (fwOn !== on) rec("bloom", on);
  fwOn = on;
  if (on) { setPreset(PRESETS.findIndex((p) => p.id === "electric-edge")); refreshSprites(); }
  $("drop-hint").style.display = pics.length || camOn || fwOn ? "none" : "";
  const u = new URL(location.href); on ? u.searchParams.set("mode", "bloom") : u.searchParams.delete("mode"); history.replaceState(null, "", u);
  renderBoard();
}
(window as any).__setFireworks = setFireworks;
function setPreset(i: number) {
  const before = presetIdx;
  presetIdx = ((i % PRESETS.length) + PRESETS.length) % PRESETS.length;
  if (before !== presetIdx) rec("preset", PRESETS[presetIdx]!.id);
  $("brand-preset").textContent = PRESETS[presetIdx]!.name;
  const u = new URL(location.href); u.searchParams.set("preset", PRESETS[presetIdx]!.id); history.replaceState(null, "", u);
  renderBoard();
  if (PRESETS[presetIdx]!.id !== "static-comb") $("cl-tune").hidden = true;
  else if (before !== presetIdx || !clClosedFor) { $("cl-tune").hidden = false; clClosedFor = false; placeCombPanel(); }
  // Signature board tile turns on REDACTED Glitch with the approved dials.
  if (PRESETS[presetIdx]!.id === "redacted-glitch") setEg({ ...REDACTED_GLITCH_SIGNATURE });
}
// v0.17.3: Static Comb look panel: ✕ / Esc close, – collapse, drag to move (position saved), kept clear of the
// bottom-right controls (clamped to the window; default top-left of the stage).
let clClosedFor = false;
const CL_POS = "redactedlive.combPanel";
function placeCombPanel() {
  const el = $("cl-tune"); let pos: { x: number; y: number; min?: boolean } | null = null;
  try { pos = JSON.parse(localStorage.getItem(CL_POS) || "null"); } catch { /* ignore */ }
  el.classList.toggle("min", !!pos?.min);
  const r = el.getBoundingClientRect(), W = innerWidth, H = innerHeight;
  let x = pos?.x ?? 12, y = pos?.y ?? 120;
  x = Math.max(0, Math.min(x, W - r.width)); y = Math.max(0, Math.min(y, H - r.height));
  // never sit over the bottom-right corner controls
  if (x + r.width > W - 320 && y + r.height > H - 180) y = Math.max(0, H - 180 - r.height);
  el.style.left = x + "px"; el.style.top = y + "px";
}
function saveCombPanel() { const el = $("cl-tune"); localStorage.setItem(CL_POS, JSON.stringify({ x: parseFloat(el.style.left) || 12, y: parseFloat(el.style.top) || 120, min: el.classList.contains("min") })); }
function closeCombPanel() { $("cl-tune").hidden = true; clClosedFor = true; }
$("cl-close").onclick = closeCombPanel;
$("cl-min").onclick = () => { const el = $("cl-tune"); el.classList.toggle("min"); $("cl-min").textContent = el.classList.contains("min") ? "+" : "–"; saveCombPanel(); placeCombPanel(); };
$("cl-head").addEventListener("pointerdown", (e) => {
  if ((e.target as HTMLElement).closest("button")) return;
  const el = $("cl-tune"), sx = e.clientX - el.offsetLeft, sy = e.clientY - el.offsetTop;
  const mv = (ev: PointerEvent) => { el.style.left = ev.clientX - sx + "px"; el.style.top = ev.clientY - sy + "px"; };
  const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); saveCombPanel(); placeCombPanel(); saveCombPanel(); };
  addEventListener("pointermove", mv); addEventListener("pointerup", up);
});
addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("cl-tune").hidden) { closeCombPanel(); e.stopPropagation(); } }, true);
addEventListener("resize", () => { if (!$("cl-tune").hidden) placeCombPanel(); });
function syncCombLookUi() { $<HTMLInputElement>("cl-str").value = String(combLook.strength); $<HTMLInputElement>("cl-tooth").value = String(combLook.tooth); $<HTMLSelectElement>("cl-dir").value = combLook.dir; $<HTMLSelectElement>("cl-mask").value = combLook.mask; $<HTMLSelectElement>("cl-follow").value = combLook.follow; }
syncCombLookUi();
$("cl-str").oninput = (e) => setCombLook({ strength: +(e.target as HTMLInputElement).value });
$("cl-tooth").oninput = (e) => setCombLook({ tooth: +(e.target as HTMLInputElement).value });
$("cl-dir").onchange = (e) => setCombLook({ dir: (e.target as HTMLSelectElement).value as any });
$("cl-mask").onchange = (e) => setCombLook({ mask: (e.target as HTMLSelectElement).value as any });
$("cl-follow").onchange = (e) => setCombLook({ follow: (e.target as HTMLSelectElement).value as any });
(window as any).__combLook = { set: (p: any) => { setCombLook(p); syncCombLookUi(); }, get: () => ({ ...combLook }) };
setPreset(presetIdx);
(window as any).__setPreset = (id: string) => setPreset(PRESETS.findIndex((p) => p.id === id));
(window as any).__presetIds = PRESETS.map((p) => p.id);

// ---------- Controls ----------
const flash = (id: string) => { const b = $(id); b.classList.add("flash"); setTimeout(() => b.classList.remove("flash"), 120); };
function queueStep(d: number) {
  flash(d > 0 ? "pad-next" : "pad-prev");
  // Same rule as looks: while the song is playing and Quantize is on, wait for the beat.
  if (quantize && audio.el && !audio.el.paused) { pendingStep += d; toast(`Picture ${d > 0 ? "next" : "previous"} — on the next beat`, true); return; }
  step(d); recPic();
}
const actions: Record<string, () => void> = {
  prev: () => queueStep(-1),
  next: () => queueStep(1),
  shuffle: () => { const l = pool(); if (l.length > 1) { let p = cur; while (p === cur) p = l[Math.floor(rand() * l.length)]!; cur = p; renderThumbs(); recPic(); } flash("pad-shuffle"); },
  burst: () => { rec("burst", 1); burst = 1; burstFired = true; if (PRESETS[presetIdx]!.beatZoom) zoom = 1.06; flash("pad-burst"); },
  cycle: () => { beatCycle = !beatCycle; $("pad-cycle").classList.toggle("on", beatCycle); syncSwapHud(); rec("cycle", beatCycle); },
  static: () => { staticOn = !staticOn; $("pad-static").classList.toggle("on", staticOn); rec("static", staticOn); },
  cam: () => void toggleCam(),
  full: () => { const s = $("stage"); document.fullscreenElement ? document.exitFullscreen() : s.requestFullscreen(); },
};
(window as any).__actions = actions;
// ---- Live Keypad (v0.13): numpad / number keys + a pop-out or floating keypad over BroadcastChannel ----
let pendingLook: number | null = null;
let pendingStep = 0;
let quantize = localStorage.getItem("redactedlive.quantize") !== "0";
/** Keypad slots 1–9: the first nine looks that aren't hidden, in board order. */
function slotLooks(): number[] { return PRESETS.map((p, i) => ({ p, i })).filter(({ p }) => votes[p.id] !== "hide").slice(0, 9).map(({ i }) => i); }
function triggerSlot(n: number) {
  if (mo.on) { placeSpots([n]); return; }
  const i = slotLooks()[n - 1]; if (i === undefined) return;
  if (quantize && audio.el && !audio.el.paused) { pendingLook = i; toast(`Look ${n}: ${PRESETS[i]!.name} — on the next beat`, true); }
  else setPreset(i);
  kpState();
}
const kpCmd: Record<string, () => void> = {
  heart: () => triggerHeart(), moment: () => void saveMoment(),
  motion: () => setMotion({ on: !mo.on }), group: () => nextGroup(), path: () => resumePath(), free: () => setMotion({ free: !mo.free, spots: null }),
  burst: () => actions.burst!(), nextLook: () => setPreset(presetIdx + 1), prevLook: () => setPreset(presetIdx - 1),
  nextPic: () => actions.next!(), prevPic: () => actions.prev!(), rec: () => toggleRec(), play: () => togglePlay(),
  stop: () => { const el = audio.el; if (el) { el.pause(); seekTo(0); syncTransport(); } }, full: () => actions.full!(),
  quantize: () => { quantize = !quantize; localStorage.setItem("redactedlive.quantize", quantize ? "1" : "0"); toast(`Quantize ${quantize ? "ON — looks and pictures change on the next beat" : "OFF — looks and pictures change instantly"}`, true); },
};
function keypadKey(code: string): boolean {
  const m = code.match(/^(?:Numpad|Digit)([1-9])$/); if (m) { triggerSlot(+m[1]!); return true; }
  const map: Record<string, string> = { KeyU: "motion", KeyG: "group", KeyJ: "path", KeyT: "free", KeyH: "heart", KeyN: "moment", Numpad0: "burst", Digit0: "burst", NumpadAdd: "nextLook", NumpadSubtract: "prevLook", NumpadMultiply: "nextPic", NumpadDivide: "quantize", NumpadDecimal: "rec", NumpadEnter: "play" };
  const c = map[code]; if (!c) return false; kpCmd[c]!(); kpState(); return true;
}
const kpChan = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("redactedlive-keypad") : null;
function kpState() {
  kpChan?.postMessage({ type: "state", look: PRESETS[presetIdx]!.name, pending: pendingLook !== null ? PRESETS[pendingLook]!.name : pendingStep ? "picture" : null, quantize, rec: !!recording,
    playing: !!audio.el && !audio.el.paused, slots: slotLooks().map((i) => PRESETS[i]!.name) });
}
if (kpChan) kpChan.onmessage = (ev) => {
  const d = ev.data || {}; (window as any).__kpLast = d;
  if (d.type === "hello") kpState();
  else if (d.type === "slot") triggerSlot(+d.n);
  else if (d.type === "cmd" && kpCmd[d.cmd]) { kpCmd[d.cmd]!(); kpState(); }
};
setInterval(kpState, 1000);
function openKeypadWindow() {
  const w = window.open("/keypad.html", "redactedlive-keypad", "popup,width=360,height=520");
  if (!w) { toast("The browser blocked the pop-out — using the floating keypad instead."); toggleFloatingKeypad(true); }
}
function toggleFloatingKeypad(force?: boolean) {
  let p = document.getElementById("kp-float");
  if (p && force !== true) { p.remove(); return; }
  if (p) return;
  p = document.createElement("div"); p.id = "kp-float";
  p.innerHTML = `<div class="kp-bar">⌨ Live Keypad <button class="ghost" id="kp-close">✕</button></div><iframe src="/keypad.html?embed=1" title="Live Keypad"></iframe>`;
  document.body.appendChild(p);
  $("kp-close").onclick = () => p!.remove();
  const bar = p.querySelector(".kp-bar") as HTMLElement; let sx = 0, sy = 0, ox = 0, oy = 0;
  bar.onpointerdown = (e) => { if ((e.target as HTMLElement).closest("button")) return; sx = e.clientX; sy = e.clientY; const r = p!.getBoundingClientRect(); ox = r.left; oy = r.top; bar.setPointerCapture(e.pointerId); };
  bar.onpointermove = (e) => { if (!bar.hasPointerCapture(e.pointerId)) return; p!.style.left = Math.max(0, ox + e.clientX - sx) + "px"; p!.style.top = Math.max(0, oy + e.clientY - sy) + "px"; p!.style.right = "auto"; p!.style.bottom = "auto"; };
}
$("kp-pop").onclick = openKeypadWindow;
// ---- v0.14: REDACTED heart burst (live overlay + poofs) and Save that moment ----
const heartOv = $<HTMLCanvasElement>("heart-ov"), heartCx = heartOv.getContext("2d")!;
let liveHearts: number[] = [], heartDrawn = false, heartPrevT = -1;
preloadHearts();
const heartClock = () => (audio.el && analysis && !liveFeel ? audio.el.currentTime : performance.now() / 1000);
function triggerHeart() {
  rec("heart", 1); liveHearts.push(heartClock()); playPoofs(audio.ctx, audio.out); kpState();
  (window as any).__heartCount = ((window as any).__heartCount ?? 0) + 1;
}
function liveHeartsFrame(songT: number) {
  const t = heartClock();
  // Take playback: heart events in the take fire too (with their poofs) when the playhead crosses them.
  if (take && !recording && songT >= 0 && audio.el && !audio.el.paused) {
    for (const e of take.events) if (e.type === "heart" && e.t > heartPrevT && e.t <= songT && songT - e.t < 0.25) { if (!liveHearts.includes(e.t)) { liveHearts.push(e.t); playPoofs(audio.ctx, audio.out); } }
  }
  heartPrevT = songT;
  liveHearts = liveHearts.filter((s) => t - s < HEART_LEN && t - s > -1);
  if (!liveHearts.length) { if (heartDrawn) { heartCx.clearRect(0, 0, heartOv.width, heartOv.height); heartDrawn = false; } return; }
  if (heartOv.width !== canvas.width || heartOv.height !== canvas.height) { heartOv.width = canvas.width; heartOv.height = canvas.height; }
  heartCx.clearRect(0, 0, heartOv.width, heartOv.height);
  heartDrawn = drawHearts(heartCx, heartOv.width, heartOv.height, t, liveHearts);
}
// Save that moment: a rolling log of every move + a look snapshot each second; no video is buffered.
const momentLog: Ev[] = []; const momentSnaps: { t: number; st: LookState }[] = [];
setInterval(() => { if (!audio.el || !analysis || audio.el.paused) return; momentSnaps.push({ t: songNow(), st: lookNow() }); if (momentSnaps.length > 120) momentSnaps.shift(); }, 1000);
const momentLenSel = $<HTMLSelectElement>("moment-len");
momentLenSel.value = localStorage.getItem("redactedlive.momentLen") ?? "15";
momentLenSel.onchange = () => localStorage.setItem("redactedlive.momentLen", momentLenSel.value);
/** The last N seconds as a temporary take: start look from the snapshot at t0, then every logged move (and playing-take moves) up to now. */
function momentTake(n: number): { tk: Take; a: number; b: number } | null {
  if (!analysis || !audio.el) return null;
  const b = songNow(), a = Math.max(0, b - n);
  const snap = [...momentSnaps].reverse().find((s) => s.t <= a + 0.5 && s.t <= b) ?? null;
  const start: LookState = snap ? snap.st : take ? stateAt(take, a) : lookNow();
  const evs: Ev[] = momentLog.filter((e) => e.t >= (snap ? snap.t : a) && e.t <= b).map((e) => ({ ...e, id: newId() }));
  if (take && !recording) for (const e of take.events) if (e.t >= a && e.t <= b && !evs.some((x) => x.type === e.type && Math.abs(x.t - e.t) < 0.02)) evs.push({ ...e, id: newId() });
  sortEvents(evs);
  return { tk: { version: 1, name: "Moment", song: songKey, seed: take?.seed ?? getSeed(), start, events: evs, nudges: take?.nudges }, a, b };
}
async function saveMoment(n = +momentLenSel.value || 15) {
  if (exporting) return;
  const m = momentTake(n); if (!m) { status("Load a song and play to save a moment."); return; }
  if (m.b - m.a < 0.5) { status("Play a little first — nothing to save yet."); return; }
  const keep = take; take = m.tk; toast(`Saving the last ${Math.round(m.b - m.a)} s…`, true);
  try { await runExport({ a: m.a, b: m.b, label: "moment" } as any, [vertical], exportFps); } finally { take = keep; lastApplied = -1; tl.invalidate(); }
  (window as any).__lastMoment = { a: m.a, b: m.b, events: m.tk.events.length };
}
$("heart-btn").onclick = () => triggerHeart();
// ---- v0.15: Motion Path mode ----

const motionOv = $<HTMLCanvasElement>("motion-ov"), motionCx = motionOv.getContext("2d")!;
void loadMotion().then(fillMotionSets);
const imgCache = new Map<string, HTMLImageElement>();
function picSource(p: Pic | null): [CanvasImageSource | null, number, number] {
  if (!p) return [null, 0, 0];
  if (p.vid) return [p.vid, p.vid.videoWidth, p.vid.videoHeight];
  if (p.gif) { const f = p.gif.frames[Math.max(0, p.gif.i)]!; return [f, f.width, f.height]; }
  let i = imgCache.get(p.url); if (!i) { i = new Image(); i.src = p.url; imgCache.set(p.url, i); if (imgCache.size > 300) imgCache.delete(imgCache.keys().next().value!); }
  return i.complete && i.naturalWidth ? [i, i.naturalWidth, i.naturalHeight] : [null, 0, 0];
}
/** Motion state at song time t: the take's last motion event when a take is playing back, else the live state. */
function motionAt(t: number): MotionState {
  if (take && !recording) { let v: MotionState | null = null; for (const e of take.events) { if (e.t > t + 1e-9) break; if (e.type === "motion") v = e.v; } if (v) return v; }
  return mo;
}
// ---- Static Comb (v0.17): jagged per-line displacement on the shape layer only ----
let comb: CombState = { ...COMB_OFF, ...JSON.parse(localStorage.getItem("redactedlive.comb") || "{}"), on: false };
let beatCache: number[] = []; let combTurnedMotionOn = false;
function beatTimes() { if (!analysis) return []; const g = analysis.grid; if (!beatCache.length || beatCache[0] !== g.offset) { beatCache = []; for (let t = g.offset; t < analysis.duration; t += g.period) beatCache.push(t); } return beatCache; }
function setComb(p: Partial<CombState>) {
  const was = comb.on;
  comb = { ...comb, ...p }; localStorage.setItem("redactedlive.comb", JSON.stringify(comb));
  // v0.17.1: Comb needs Motion Path shapes. Motion Path covers the full-screen picture cut, so if the comb switched
  // it on, switching the comb off switches it back off (no more "stuck" Motion Path hiding the beat cuts).
  if (comb.on && !was && !mo.on) { combTurnedMotionOn = true; setMotion({ on: true }); toast("〽 Motion Path is on for Static Comb: pictures now show inside the shapes. Untick Static Comb (or press U) to get the full-screen beat cuts back.", true); }
  if (!comb.on && was && combTurnedMotionOn) { combTurnedMotionOn = false; if (mo.on) setMotion({ on: false }); }
  $<HTMLInputElement>("cb-on").checked = comb.on; $<HTMLSelectElement>("cb-dir").value = comb.dir; $<HTMLSelectElement>("cb-mask").value = comb.mask;
  $<HTMLInputElement>("cb-band").value = String(comb.band); $<HTMLSelectElement>("cb-follow").value = comb.follow; $<HTMLInputElement>("cb-amt").value = String(comb.amount);
  ($("cb-band-row") as HTMLElement).style.opacity = comb.mask === "outline" || comb.mask === "peel-line" ? "1" : "0.4";
}
$("cb-on").onchange = (e) => setComb({ on: (e.target as HTMLInputElement).checked });
$("cb-dir").onchange = (e) => setComb({ dir: (e.target as HTMLSelectElement).value as CombState["dir"] });
$("cb-mask").onchange = (e) => setComb({ mask: (e.target as HTMLSelectElement).value as CombState["mask"] });
$("cb-band").oninput = (e) => setComb({ band: +(e.target as HTMLInputElement).value });
$("cb-follow").onchange = (e) => setComb({ follow: (e.target as HTMLSelectElement).value as CombState["follow"] });
$("cb-amt").oninput = (e) => setComb({ amount: +(e.target as HTMLInputElement).value });
setComb({});
(window as any).__comb = { set: setComb, get: () => ({ ...comb }) };
const motionUsed = () => mo.on || !!take?.events.some((e) => e.type === "motion" && e.v.on);
function drawMotionAt(c: CanvasRenderingContext2D, W: number, H: number, t: number): boolean {
  const st = motionAt(t); if (!st.on || !analysis) return false;
  const g = analysis.grid, f = motionFrame(st, gridBeat(g, t), g.perBar, take?.seed ?? getSeed());
  const [img, iw, ih] = picSource(cur);
  const post = comb.on ? (px: Uint8ClampedArray, w: number, h: number) => {
    const kicks = comb.follow === "beat" ? beatTimes() : analysis!.hits.kick, bass = Math.min(1, featAt(analysis!.feat, t).bass * 1.6);
    const d = combDrive(t, kicks, bass, comb.follow); applyComb(px, w, h, comb, d.strength, d.seed, t * 0.5);
    (window as any).__combNow = d;
  } : undefined;
  drawMotion(c, W, H, f.bots, img, iw, ih, st.src, post);
  (window as any).__motionNow = { set: f.set, n: f.bots.length, x: f.bots[0]?.[0], y: f.bots[0]?.[1] };
  return true;
}
let lastGridBeat = -1e9;
function liveMotionFrame(songT: number) {
  const t = songT >= 0 ? songT : 0;
  // Manual spots / call-ups land on the next grid beat (same clock the path steps on).
  if (analysis) { const gb = Math.floor(gridBeat(analysis.grid, t) * (mo.rate || 1)); if (pendingMotion && gb !== lastGridBeat && lastGridBeat > -1e9) { const pm = pendingMotion; pendingMotion = null; setMotion(pm); } lastGridBeat = gb; }
  if (!(motionAt(t).on && analysis)) { if (motionDrawn) { motionCx.clearRect(0, 0, motionOv.width, motionOv.height); motionDrawn = false; } motionOv.hidden = true; return; }
  motionOv.hidden = false;
  if (motionOv.width !== canvas.width || motionOv.height !== canvas.height) { motionOv.width = canvas.width; motionOv.height = canvas.height; }
  motionDrawn = drawMotionAt(motionCx, motionOv.width, motionOv.height, t);
}
function setMotion(p: Partial<MotionState>) {
  mo = { ...mo, ...p }; if (mo.on && !analysis) status("Motion Path needs a song (it steps on the beats).");
  rec("motion", { ...mo }); showMotion(); kpState();
}
const playingNow = () => !!audio.el && !audio.el.paused;
/** Manual placement on the next beat (instantly when paused). */
function placeSpots(spots: number[]) { const p = { on: true, spots }; if (playingNow()) pendingMotion = p; else setMotion(p); }
function nextGroup() { groupIdx = (groupIdx + 1) % GROUPS.length; placeSpots(GROUPS[groupIdx]!.spots); toast(`Call-up: ${GROUPS[groupIdx]!.name}`, true); }
function resumePath() {
  if (mo.spots) { const p = { spots: null }; if (playingNow()) pendingMotion = p; else setMotion(p); return; }
  const l = motionSets(); if (l.length) setMotion({ free: false, set: l[(l.indexOf(mo.set) + 1) % l.length]! });
}
function fillMotionSets() { const s = $<HTMLSelectElement>("mo-set"); s.innerHTML = motionSets().map((n) => `<option>${n}</option>`).join(""); s.value = mo.set; }
function showMotion() {
  $("motion-btn").classList.toggle("on", mo.on);
  $<HTMLInputElement>("mo-on").checked = mo.on; $<HTMLSelectElement>("mo-set").value = mo.set; $<HTMLSelectElement>("mo-rate").value = String(mo.rate);
  $<HTMLInputElement>("mo-free").checked = mo.free; $<HTMLSelectElement>("mo-bars").value = String(mo.bars); $<HTMLSelectElement>("mo-src").value = mo.src;
  $("mo-mode").textContent = mo.spots ? `Manual spots: ${mo.spots.join(" ")}` : mo.free ? `Free play (new set every ${mo.bars} bars)` : `Path: ${mo.set}`;
}
$("motion-btn").onclick = () => { const p = $("motion-pop"); p.hidden = !p.hidden; };
$("mo-close").onclick = () => { $("motion-pop").hidden = true; };
$<HTMLInputElement>("mo-on").onchange = (e) => setMotion({ on: (e.target as HTMLInputElement).checked });
$<HTMLSelectElement>("mo-set").onchange = (e) => setMotion({ set: (e.target as HTMLSelectElement).value, free: false, spots: null });
$<HTMLSelectElement>("mo-rate").onchange = (e) => setMotion({ rate: +(e.target as HTMLSelectElement).value as 1 | 2 });
$<HTMLInputElement>("mo-free").onchange = (e) => setMotion({ free: (e.target as HTMLInputElement).checked, spots: null });
$<HTMLSelectElement>("mo-bars").onchange = (e) => setMotion({ bars: +(e.target as HTMLSelectElement).value });
$<HTMLSelectElement>("mo-src").onchange = (e) => setMotion({ src: (e.target as HTMLSelectElement).value as "bot" | "pics" });
(window as any).__motion = { set: setMotion, get: () => ({ ...mo }), place: placeSpots, group: nextGroup, path: resumePath, pending: () => pendingMotion };
$("moment-btn").onclick = () => void saveMoment();
(window as any).__moment = { save: saveMoment, take: momentTake, log: () => momentLog.length };
// ---- Nudge regions UI: select (WORK strip / In-Out / playhead), pick an effect, done ----
let nudgeSeq = Date.now() % 100000;
function addNudge(fx: NudgeFx, amt: number) {
  if (!analysis) { toast("Load a song first."); return; }
  if (!take) { newTake(); selectTake(takes.length - 1); renderTakes(); }
  const r = tl.work ?? (tl.marks.in !== null && tl.marks.out !== null && tl.marks.out > tl.marks.in ? { a: tl.marks.in, b: tl.marks.out } : { a: songNow(), b: Math.min(songDur(), songNow() + 4) });
  editTake(() => { (take!.nudges ??= []).push({ id: ++nudgeSeq, a: r.a, b: r.b, fx, amt, on: true }); take!.nudges.sort((x, y) => x.a - y.a); });
  tl.invalidate(); renderNudges(); toast(`Nudge "${fx}" ${Math.round(amt * 100)}% added ${r.a.toFixed(1)}–${r.b.toFixed(1)} s`, true);
}
function renderNudges() {
  const box = $("ng-list"); const ns = take?.nudges ?? [];
  box.innerHTML = ns.length ? "" : `<div class="dim small">No nudges yet. Drag on the WORK strip (or set I/O marks, or just park the playhead), pick an effect, press ＋ Add.</div>`;
  for (const n of ns) {
    const row = document.createElement("div"); row.className = "ng-row";
    row.innerHTML = `<input type="checkbox" ${n.on ? "checked" : ""} title="On/off"><span class="small">${n.a.toFixed(1)}–${n.b.toFixed(1)} s</span>
      <select>${NUDGE_FX.map((f) => `<option ${f === n.fx ? "selected" : ""}>${f}</option>`).join("")}</select>
      <input type="range" min="0.1" max="1" step="0.05" value="${n.amt}" title="Intensity"><button class="ghost go" title="Go there">▶</button><button class="ghost del" title="Delete">✕</button>`;
    const [chk, , sel, rng] = [...row.children] as HTMLInputElement[];
    chk!.onchange = () => { editTake(() => { n.on = chk!.checked; }); tl.invalidate(); };
    (sel as unknown as HTMLSelectElement).onchange = () => { editTake(() => { n.fx = (sel as unknown as HTMLSelectElement).value as NudgeFx; }); tl.invalidate(); };
    rng!.onchange = () => { editTake(() => { n.amt = +rng!.value; }); tl.invalidate(); };
    (row.querySelector(".go") as HTMLElement).onclick = () => seekTo(n.a);
    (row.querySelector(".del") as HTMLElement).onclick = () => { editTake(() => { take!.nudges = take!.nudges!.filter((x) => x !== n); }); tl.invalidate(); renderNudges(); };
    box.appendChild(row);
  }
}
const NUDGE_FX: NudgeFx[] = ["hum", "vibrate", "pulse", "breathe", "shimmer"];
$("nudge-btn").onclick = () => { const p = $("nudge-pop"); p.hidden = !p.hidden; if (!p.hidden) renderNudges(); };
$("ng-add").onclick = () => addNudge($<HTMLSelectElement>("ng-fx").value as NudgeFx, +$<HTMLInputElement>("ng-amt").value);
$("ng-close").onclick = () => ($("nudge-pop").hidden = true);

// ⇄ Alternate: photos trade places on guitar strum / riff hits (src/alternate.ts).
const alt = { on: false, pics: [] as { img: HTMLImageElement; name: string }[], mode: "split" as AltMode, half: false, where: "auto" as "auto" | "marked", marked: null as AltRange | null, ranges: [] as AltRange[], hits: [] as number[] };
let altCanvas: HTMLCanvasElement | null = null, altTex: WebGLTexture | null = null;
function altRecalc() {
  const g = [...new Set([...(analysis?.strum ?? []), ...(analysis?.hits.guitar ?? [])])].sort((x, y) => x - y), dur = songDur();
  alt.ranges = alt.where === "marked" ? (alt.marked ? [alt.marked] : []) : riffSections(g, dur, analysis ? { rate: 3, level: { hop: analysis.feat.hop, e: analysis.feat.energy, pct: 0.7 } } : {});
  alt.hits = altHits(g, alt.ranges, { halfTime: alt.half });
  const want = Math.max(2, +$<HTMLInputElement>("alt-want").value || 4), n = alt.pics.length;
  $("alt-add-label").textContent = n >= want ? `Add more photos (${n})` : `Add ${want - n} photo${want - n === 1 ? "" : "s"}` + (n ? ` (${n} of ${want})` : "");
  const L = Math.ceil(n / 2);
  $("alt-thumbs").replaceChildren(...alt.pics.map((p, i) => { const im = document.createElement("img"); im.src = p.img.src; im.title = p.name; if (alt.mode === "split") im.className = i < L ? "l" : "r"; return im; }));
  $<HTMLSelectElement>("alt-where").value = alt.where; $<HTMLSelectElement>("alt-mode").value = alt.mode; $<HTMLInputElement>("alt-half").checked = alt.half;
  const rs = alt.ranges.map((r) => `${r.a.toFixed(1)}–${r.b.toFixed(1)} s`).join(", ");
  $("alt-info").textContent = !analysis ? "Load a song first." : !alt.ranges.length ? (alt.where === "auto" ? "No riff sections found. Mark a section and pick Marked section." : "No marked section yet.")
    : `${alt.where === "auto" ? "Riffs" : "Section"}: ${rs} · ${alt.hits.length} hits · at most ${maxPerSecond(alt.hits)} change${maxPerSecond(alt.hits) === 1 ? "" : "s"} a second` + (alt.mode === "split" && n ? ` · left ${L}, right ${n - L}` : "");
  $("alt-on").textContent = alt.on ? "Alternate: On" : "Alternate: Off"; $("alt-on").classList.toggle("on", alt.on); $("alt-btn").classList.toggle("on", alt.on);
}
async function altAdd(files: File[]) {
  for (const f of files.filter((x) => /^image\//.test(x.type) || /\.(png|jpe?g|webp|gif)$/i.test(x.name))) {
    const img = new Image(); img.src = URL.createObjectURL(f); try { await img.decode(); alt.pics.push({ img, name: f.name }); } catch { toast(`Couldn't read ${f.name}`); }
  }
  if (alt.pics.length >= 2 && !alt.on && analysis) alt.on = true;
  altRecalc();
}
function altDraw(t: number): boolean {
  if (!alt.on || alt.pics.length < 2 || t < 0 || !alt.ranges.some((r) => t >= r.a && t < r.b)) return false;
  altCanvas ??= document.createElement("canvas");
  const cw = Math.max(2, W), ch = Math.max(2, H); if (altCanvas.width !== cw || altCanvas.height !== ch) { altCanvas.width = cw; altCanvas.height = ch; }
  const c = altCanvas.getContext("2d")!, v = altState(alt.hits, t, alt.pics.length, alt.mode), e = ease(v.since);
  const cover = (img: HTMLImageElement, x: number, w: number) => { const s = Math.max(w / img.naturalWidth, ch / img.naturalHeight), dw = img.naturalWidth * s, dh = img.naturalHeight * s; c.save(); c.beginPath(); c.rect(x, 0, w, ch); c.clip(); c.drawImage(img, x + (w - dw) / 2, (ch - dh) / 2, dw, dh); c.restore(); };
  c.globalAlpha = 1; c.fillStyle = "#000"; c.fillRect(0, 0, cw, ch);
  if (v.mode === "order") { cover(alt.pics[v.pic]!.img, 0, cw); return true; }
  const half = cw / 2; cover(alt.pics[v.left]!.img, 0, half); cover(alt.pics[v.right]!.img, half, cw - half);
  // Spotlight: the side that just got the hit glides up to full, the other settles to 62 % (no flash, no black).
  const dimL = v.active === "L" ? 0.38 * (1 - e) : v.active === "R" ? 0.38 * e : 0, dimR = v.active === "R" ? 0.38 * (1 - e) : v.active === "L" ? 0.38 * e : 0;
  c.fillStyle = "#000"; c.globalAlpha = dimL; c.fillRect(0, 0, half, ch); c.globalAlpha = dimR; c.fillRect(half, 0, cw - half, ch); c.globalAlpha = 1;
  c.fillRect(half - 1, 0, 2, ch);
  return true;
}
$("alt-btn").onclick = () => { const p = $("alt-pop"); p.hidden = !p.hidden; if (!p.hidden) altRecalc(); };
$("alt-close").onclick = () => ($("alt-pop").hidden = true);
$("alt-add").onclick = () => { const i = $<HTMLInputElement>("altfile"); i.value = ""; i.click(); };
$<HTMLInputElement>("altfile").onchange = (e) => { const fl = (e.target as HTMLInputElement).files; if (fl?.length) void altAdd([...fl]); };
$("alt-clear").onclick = () => { for (const p of alt.pics) URL.revokeObjectURL(p.img.src); alt.pics = []; alt.on = false; altRecalc(); };
$("alt-want").oninput = () => altRecalc();
$<HTMLSelectElement>("alt-mode").onchange = (e) => { alt.mode = (e.target as HTMLSelectElement).value as AltMode; altRecalc(); };
$<HTMLInputElement>("alt-half").onchange = (e) => { alt.half = (e.target as HTMLInputElement).checked; altRecalc(); };
$<HTMLSelectElement>("alt-where").onchange = (e) => { alt.where = (e.target as HTMLSelectElement).value as "auto" | "marked"; altRecalc(); };
$("alt-mark").onclick = () => {
  if (!analysis) { toast("Load a song first."); return; }
  alt.marked = tl.work ?? (tl.marks.in !== null && tl.marks.out !== null && tl.marks.out > tl.marks.in ? { a: tl.marks.in, b: tl.marks.out } : { a: songNow(), b: Math.min(songDur(), songNow() + 8) });
  alt.where = "marked"; $<HTMLSelectElement>("alt-where").value = "marked"; altRecalc();
};
$("alt-on").onclick = () => { if (alt.pics.length < 2) { toast("Add at least 2 photos first."); return; } alt.on = !alt.on; altRecalc(); };
(window as any).__alt = { state: () => ({ strums: analysis?.strum?.length ?? 0, on: alt.on, pics: alt.pics.length, mode: alt.mode, half: alt.half, where: alt.where, ranges: alt.ranges, hits: alt.hits, max: maxPerSecond(alt.hits) }),
  add: altAdd, set: (o: Partial<{ on: boolean; mode: AltMode; half: boolean; where: "auto" | "marked"; marked: AltRange }>) => { Object.assign(alt, o); altRecalc(); }, view: (t: number) => altState(alt.hits, t, alt.pics.length, alt.mode) };
$<HTMLInputElement>("ng-auto").checked = autoGain;
$<HTMLInputElement>("ng-auto").onchange = (e) => { autoGain = (e.target as HTMLInputElement).checked; localStorage.setItem("redactedlive.autogain", autoGain ? "1" : "0"); };
(window as any).__nudge = { add: addNudge, list: () => take?.nudges ?? [], setAutoGain: (v: boolean) => { autoGain = v; } };
$("clip-list-btn").onclick = () => { const p = $("clip-panel"); p.hidden = !p.hidden; if (!p.hidden) { clipList ??= mountClipList({ items: clipItems, thumb: clipThumb, strip: gifStrip, onTrim: (it, t) => toast(`Trimmed ${it.name}: ${t.a.toFixed(1)}–${t.b.toFixed(1)} s`, true) }); clipList.refresh(); } };
$("cp-close").onclick = () => ($("clip-panel").hidden = true);
const clipInput = $<HTMLInputElement>("clipfile");
$("cp-add").onclick = () => { clipInput.value = ""; clipInput.click(); };
clipInput.onchange = () => { if (clipInput.files?.length) { fromClipBtn = true; addClipsThen([...clipInput.files]).finally(() => (fromClipBtn = false)); } };
(window as any).__clips = { setTrim, getTrim, holdKey: (k: string) => { const p = pics.find((x) => x.key === k); if (p) { held = [p]; cur = p; renderThumbs(); } }, items: clipItems, addClips: (f: File[]) => { fromClipBtn = true; return addClipsThen(f).finally(() => (fromClipBtn = false)); }, rows: () => clipList?.rows() ?? 0, refresh: () => clipList?.refresh() };
$("kp-float-btn").onclick = () => toggleFloatingKeypad();
(window as any).__keypad = { triggerSlot, kpCmd, slotLooks, get quantize() { return quantize; }, get pending() { return pendingLook; }, get step() { return pendingStep; } };
$("pad-cycle").classList.toggle("on", beatCycle);
{
  const sel = $<HTMLSelectElement>("pic-on");
  if (sel) {
    sel.innerHTML = PIC_TRIGGERS.map((t) => `<option value="${t}">${PIC_TRIGGER_LABEL[t]}</option>`).join("");
    sel.value = picTrigger;
    sel.onchange = () => setPicTrigger(sel.value as PicTrigger);
  }
  const sens = $<HTMLInputElement>("pic-sens");
  if (sens) {
    sens.value = String(picSens);
    sens.oninput = () => { picSens = +sens.value; localStorage.setItem("redactedlive.picSens", String(picSens)); stepCache.clear(); showPicOn(); };
  }
  const gap = $<HTMLInputElement>("pic-gap");
  if (gap) {
    gap.value = String(picMinGap);
    gap.oninput = () => { picMinGap = +gap.value; localStorage.setItem("redactedlive.picMinGap", String(picMinGap)); stepCache.clear(); showPicOn(); };
  }
  showPicOn();
}
{ const el = $("swapn");
  el.onclick = () => {
    showSwapFlash = !showSwapFlash; localStorage.setItem("redactedlive.showSwaps", showSwapFlash ? "1" : "0");
    $("phone").classList.remove("swapflash");
    syncSwapHud();
    toast(showSwapFlash ? "Swap flash ON — stage edge + counter light on each picture cut" : "Swap flash OFF", true);
  };
  syncSwapHud();
}
for (const k of Object.keys(actions)) $("pad-" + k).addEventListener("click", actions[k]!);
$("mic").onclick = startMic;
const songInput = $<HTMLInputElement>("audiofile");
$("load-song").onclick = () => { audio.unlock(); songInput.click(); };
songInput.onchange = () => { const f = songInput.files?.[0]; if (f) void startFile(f); songInput.value = ""; };
const imgInput = $<HTMLInputElement>("imgfile");
$("add-pics").onclick = () => { imgInput.value = ""; imgInput.click(); };
$("clear-pics").onclick = clearPics;
$("restore-defaults").addEventListener("click", (e) => { e.preventDefault(); restoreDefaults(); });
void loadDefaults();
const showFreeze = () => { $("freeze").classList.toggle("on", frozen); $("frozen").hidden = !frozen; };
const toggleFreeze = () => { frozen = !frozen; showFreeze(); rec("freeze", frozen); };
$("freeze").onclick = toggleFreeze;
imgInput.onchange = () => { if (imgInput.files?.length) addClipsThen([...imgInput.files]).catch((e) => toast("Couldn't add those: " + ((e as Error)?.message || e))); };
const sm = $<HTMLInputElement>("sizemix");
sm.oninput = () => { fw.sizeMix = +sm.value / 100; };
const wordsIn = $<HTMLInputElement>("words");
wordsIn.value = localStorage.getItem("redactedlive.words") || "";
const setWords = () => { words = wordShapes(wordsIn.value); localStorage.setItem("redactedlive.words", wordsIn.value); refreshSprites(); };
wordsIn.oninput = () => { wordsIn.value = wordsIn.value.split(/\s+/).slice(0, 3).join(" ").slice(0, 40); setWords(); };
if (wordsIn.value) setWords();
(window as any).__setWords = (t: string) => { wordsIn.value = t; setWords(); return words.length; };
$("fw-alt").onclick = () => { fw.alternate = !fw.alternate; $("fw-alt").classList.toggle("on", fw.alternate); };
$<HTMLSelectElement>("fw-src").onchange = (e) => {
  spriteSource = (e.target as HTMLSelectElement).value; refreshSprites();
  if (spriteSource === "black" && fw.tone === "dark") { fw.tone = "mid"; $<HTMLSelectElement>("fw-tone").value = "mid"; } // so black reads
};
$<HTMLSelectElement>("fw-tone").onchange = (e) => { fw.tone = (e.target as HTMLSelectElement).value as Tone; };
(window as any).__bloomSet = (src: string, tone: Tone) => { spriteSource = src; fw.tone = tone; refreshSprites(); };
const st = $<HTMLInputElement>("static");
st.oninput = () => { staticAmt = +st.value / 100; $("static-val").textContent = st.value; };
const mh = $<HTMLInputElement>("mayhem");
mh.oninput = () => { mayhem = +mh.value / 100; $("mayhem-val").textContent = mh.value; rec("mayhem", mayhem); };
addEventListener("keydown", (e) => {
  const tg = e.target as HTMLInputElement;
  if (tg.tagName === "INPUT" && tg.type !== "range") return;
  if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) { e.preventDefault(); (e.shiftKey || e.key.toLowerCase() === "y") ? redo() : undo(); return; }
  if ((e.key === "Delete" || e.key === "Backspace") && tl.selLyric) { e.preventDefault(); deleteLyric(); return; }
  if ((e.key === "Delete" || e.key === "Backspace") && tl.selected) { e.preventDefault(); deleteSelected(); return; }
  if (e.key === "Escape" && tl.selected) { tl.selected = null; showSel(); tl.invalidate(); return; }
  const k = e.key.toLowerCase();
  if (e.shiftKey && /^Digit[1-9]$/.test(e.code)) { setPreset(+e.code.slice(5) - 1); return; }
  if (!e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && keypadKey(e.code)) { e.preventDefault(); return; }
  if (k === " ") { e.preventDefault(); actions.burst!(); }
  else if (k === "arrowright" || k === "arrowleft") { e.preventDefault(); nudge(k === "arrowright" ? 1 : -1, e.shiftKey, e.altKey); }
  else if (k === "." || k === ">") actions.next!(); else if (k === "," || k === "<") actions.prev!();
  else if (k === "r" && !e.metaKey && !e.ctrlKey) toggleRec();
  else if (k === "i" || k === "o") { const m = k === "i" ? "in" : "out"; tl.marks[m] = e.altKey ? null : tl.snap(songNow(), true).t; saveWork(); tl.invalidate(); }
  else if (k === "e" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); openExport(); } // Shift+E: browsers never grab it
  else if (k === "e" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); openExport(); }
  else if (k === "home") seekTo(0); else if (k === "end") seekTo(songDur());
  else if (k === "=" || k === "+") tl.zoom(0.5); else if (k === "-" || k === "_") tl.zoom(2);
  else if (k === "s") actions.shuffle!(); else if (k === "c") actions.cycle!(); else if (k === "f") actions.full!();
  else if (k === "z") actions.static!(); else if (k === "v") actions.cam!(); else if (k === "p") setPreset(presetIdx + 1);
  else if (k === "k" || (k === "enter" && tg.tagName !== "BUTTON")) togglePlay(); else if (k === "x") toggleFreeze(); else if (k === "l") songInput.click();
  else if (k === "m") startMic();
  else if (k === "h") triggerHeart(); else if (k === "n") void saveMoment();
  else if (/^[1-9]$/.test(k)) { const p = pics[+k - 1]; if (p) holdClick(p, false); }
  else if (k === "arrowup" || k === "arrowdown") { mh.value = String(+mh.value + (k === "arrowup" ? 5 : -5)); mh.oninput!(new Event("input")); }
});
const stage = $("stage");
document.body.addEventListener("dragover", (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; stage.classList.add("drag"); });
document.body.addEventListener("dragleave", () => stage.classList.remove("drag"));
document.body.addEventListener("drop", (e) => { e.preventDefault(); stage.classList.remove("drag"); if (e.dataTransfer) onDrop(e.dataTransfer).catch((er) => toast("Drop failed: " + ((er as Error)?.message || er))); });
(window as any).__addFiles = addFiles;
/** Speed check: seek and resolve when the next frame has been drawn (ms). */
(window as any).__scrubTest = (t: number) => new Promise<number>((ok) => {
  const el = audio.el; if (!el) return ok(-1);
  const t0 = performance.now();
  el.addEventListener("seeked", () => ok(performance.now() - t0), { once: true });
  el.currentTime = t;
});
renderThumbs();
(window as any).__cards = () => pics.map((p) => { const c = cardCache.get(p.url); return c ? { def: p.def ?? "mine", w: c.width, h: c.height, refit: c instanceof HTMLCanvasElement } : null; });
(window as any).__words = () => words.length;
(window as any).__cardsRaw = () => Object.fromEntries([...cardCache].filter(([, c]) => c instanceof HTMLCanvasElement));

// =====================================================================
// Studio: takes (event log), timeline, record, snap, work area
// =====================================================================
let songKey = "";
let takes: Take[] = [];
let take: Take | null = null;
let recording: { from: number; buf: Ev[]; lastT: number } | null = null;
let loopOn = localStorage.getItem("redactedlive.loop") === "1";
let exportFps = +(localStorage.getItem("redactedlive.fps") || 30);
const songDur = () => (audio.el && isFinite(audio.el.duration) ? audio.el.duration : analysis?.duration ?? 0);
const songNow = () => audio.el?.currentTime ?? 0;
const songMode = () => useTrack();
function presetColor(id: string) { const ic = ICONS[id]; return ic ? ic.a : "#2b2f3a"; }
const tl = new Timeline({
  duration: songDur, time: songNow, seek: (t) => seekTo(t), playing: () => !!audio.el && !audio.el.paused,
  analysis: () => analysis, take: () => take, fps: () => exportFps,
  presetName: (id) => PRESETS.find((p) => p.id === id)?.name ?? id, presetColor,
  changed: () => { saveWork(); showTransport(); },
}, $("timeline"));
(window as any).__tl = tl;

/** Current look as a state snapshot. */
function lookNow(): LookState {
  return { preset: PRESETS[presetIdx]!.id, pic: cur ? pics.indexOf(cur) : 0, held: held.map((x) => pics.indexOf(x)), freeze: frozen, static: staticOn,
    mayhem, cycle: beatCycle, bloom: fwOn, hits: hitsFromPicTrigger(picTrigger) };
}
/** Put the look into a state without recording anything. */
function applyLook(st: LookState) {
  applying = true;
  try {
    const pi = PRESETS.findIndex((p) => p.id === st.preset); if (pi >= 0 && pi !== presetIdx) setPreset(pi);
    if (st.bloom !== fwOn) setFireworks(st.bloom);
    const h = st.held.map((i) => pics[i]).filter(Boolean) as Pic[];
    if (h.length !== held.length || h.some((x, i) => x !== held[i])) { held = h; renderThumbs(); }
    if (!songCycle() || !st.cycle) { const p = held[0] ?? pics[st.pic]; if (p && p !== cur) { cur = p; markThumbs(); } }
    if (st.freeze !== frozen) { frozen = st.freeze; showFreeze(); }
    if (st.static !== staticOn) { staticOn = st.static; $("pad-static").classList.toggle("on", staticOn); }
    if (Math.abs(st.mayhem - mayhem) > 1e-4) { mayhem = st.mayhem; mh.value = String(Math.round(mayhem * 100)); $("mayhem-val").textContent = mh.value; }
    if (st.cycle !== beatCycle) { beatCycle = st.cycle; $("pad-cycle").classList.toggle("on", beatCycle); }
    applyHitSelection(st.hits, false);
    {
      const pt = picTriggerFromHits(st.hits);
      if (pt !== picTrigger) { picTrigger = pt; localStorage.setItem("redactedlive.picOn", pt); stepCache.clear(); showPicOn(); }
    }
  } finally { applying = false; }
}

// ---- Beat cycle on the song clock (same picture at the same moment, every time) ----
let anchor = { t: 0, pic: 0 };
const songCycle = () => songMode() && beatCycle && !camOn && !fwOn && pool().length > 1;
const stepCache = new Map<string, number[]>(); let stepFor: Analysis | null = null;
/** Picture-cut times for a trigger mode. Hit modes = real onsets (no metronome fill). */
function stepsFor(m: string): number[] {
  const an = analysis!; if (stepFor !== an) { stepCache.clear(); stepFor = an; }
  const trig = isPicTrigger(m) ? m : picTriggerFromHits(m);
  const gap = watchableMinGap(trig, picMinGap, an.grid.period);
  const key = `${trig}|${picSens.toFixed(3)}|${gap.toFixed(3)}`;
  let l = stepCache.get(key);
  if (!l) {
    l = buildPicTimes(an, trig, { sensitivity: picSens, minGap: gap });
    stepCache.set(key, l);
  }
  return l;
}
function cycleBeats(): number[] {
  // Beat cycle off: no automatic cuts, even if the onset list is dense.
  if (!beatCycle || !analysis) return [];
  return autoPictureCuts(true, stepsFor(picTrigger));
}
function countIn(l: number[], a: number, b: number) { const lb = (x: number) => { let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (l[m]! <= x) lo = m + 1; else hi = m; } return lo; }; return lb(b) - lb(a); }
function cyclePic(t: number): Pic | null {
  const list = pool(); if (list.length < 2) return null;
  let a = anchor;
  if (take && !recording) { const lt = lastEventT(take, t, ["pic", "hold"]); a = { t: Math.max(0, lt), pic: stateAt(take, Math.max(0, lt)).pic }; }
  const every = picSwapEvery(picTrigger, mayhem);
  const n = Math.floor(countIn(cycleBeats(), a.t, t) / every);
  const start = pics[a.pic], i0 = Math.max(0, start ? list.indexOf(start) : 0);
  return list[((i0 + n) % list.length + list.length) % list.length]!;
}
function recPic() { if (cur) { anchor = { t: songNow(), pic: pics.indexOf(cur) }; rec("pic", pics.indexOf(cur)); } }

/** Picture the song clock wants at time t. Same choice studioFrame draws, so a catch-up present can't disagree. */
function desiredPic(t: number): Pic | null {
  if (camOn || fwOn || recording || pendingStep) return null;
  if (!songMode()) return null;
  if (take) {
    const st = stateAt(take, t);
    if (!st.cycle) {
      const h = st.held.map((i) => pics[i]).filter(Boolean) as Pic[];
      return h[0] ?? pics[st.pic] ?? null;
    }
  }
  if (beatCycle && pool().length > 1) return cyclePic(t);
  return null;
}
function wantWarm(p: Pic | null, urgent = false) {
  if (!p || p.vid || p.warmed) return;
  const i = warmQ.indexOf(p);
  if (i >= 0) { if (urgent && i > 0) { warmQ.splice(i, 1); warmQ.unshift(p); } return; }
  if (urgent) warmQ.unshift(p); else warmQ.push(p);
}
let warmTgt: Target | null = null;
/** Sample one still (or the current GIF frame) through a 2×2 pass so the upload is finished before the cut. */
function warmOne() {
  const p = warmQ.shift(); if (!p || p.warmed) return;
  let src = p.t;
  if (p.gif) { const i = p.gif.i < 0 ? 0 : p.gif.i; src = ensureGifTex(p, i); if (p.gif.i < 0) p.gif.i = 0; }
  warmTgt ??= target(gl, 2, 2);
  gl.viewport(0, 0, 2, 2);
  pass(gl, progCover, src, warmTgt, 0);
  gl.uniform2f(progCover.u("u_res"), 2, 2);
  gl.uniform2f(progCover.u("u_img"), Math.max(1, p.w), Math.max(1, p.h));
  gl.uniform1f(progCover.u("u_zoom"), 1);
  draw(gl);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, W, H);
  p.warmed = true;
}
function syncSwapHud() {
  const el = $("swapn");
  // Counter stays visible whenever Beat cycle is on (flash is optional via click).
  const show = !!beatCycle;
  el.hidden = !show;
  el.classList.toggle("on", show);
  el.classList.toggle("flash-off", show && !showSwapFlash);
  const n = cur ? pics.indexOf(cur) + 1 : 0;
  const lab = PIC_TRIGGER_LABEL[picTrigger];
  el.textContent = show ? `${lab} · pic ${n || "—"} · ×${swapShown}` : "";
  el.title = show
    ? (showSwapFlash ? "Picture cuts — click to turn stage flash off" : "Picture cuts — click to turn stage flash on")
    : "Turn on Beat cycle to cut pictures on hits";
  const side = $("pic-cuts");
  if (side) side.textContent = beatCycle ? `Cuts on ${lab}: ×${swapShown}` : "Beat cycle off — turn on Beat cycle pad";
}
function notePicSwap(from: Pic | null, to: Pic | null) {
  if (!to || from === to) return;
  swapShown++; swapFlashAt = performance.now();
  syncSwapHud();
  if (showSwapFlash) $("phone").classList.add("swapflash");
}
function tickSwapFlash(now: number) {
  if (!showSwapFlash) { $("phone").classList.remove("swapflash"); return; }
  if (swapFlashLeft(now, swapFlashAt) <= 0) $("phone").classList.remove("swapflash");
}
/** v0.17.4: keep the next picture warm, and if the display loop stalled, present the cut from the audio tick. */
function clockPictures() {
  if (offline || exporting) return;
  const el = audio.el;
  if (!el || !analysis || liveFeel) { if (warmQ.length) warmOne(); return; }
  const t = el.currentTime;
  // Keypad picture is waiting for a beat and the display loop hasn't drawn it yet.
  if (!el.paused && pendingStep && pendingBeat && performance.now() - lastFrameAt > 24) { pump(performance.now()); return; }
  const soon = desiredPic(t + (el.paused ? 0 : 0.55));
  const want = el.paused ? null : desiredPic(t);
  if (want && want !== cur && performance.now() - lastFrameAt > 24) {
    lastApplied = -1; // studioFrame skips a repeat timestamp; this cut still has to draw
    pump(performance.now());
    return;
  }
  if (want && want !== cur) wantWarm(want, true);
  if (soon && soon !== want) wantWarm(soon, true);
  if (warmQ.length) warmOne();
  // Preload ALL GIFs in the pool (current + next first). Swap becomes an index change.
  if (beatCycle) warmPoolGifs();
  else prefetchGif(soon?.gif ? soon : cur);
}

// ---- Recording / editing hook ----
let lastMayhemRec = 0;
rec = (type, v) => {
  if (applying || !songMode()) return;
  const t = Math.round(songNow() * exportFps) / exportFps;
  momentLog.push({ id: newId(), t: songNow(), type, v }); if (momentLog.length > 4000) momentLog.splice(0, 1000);
  if (type === "hold" && v.length) anchor = { t: songNow(), pic: v[0] };
  if (recording) {
    if (type === "mayhem") { const last = recording.buf[recording.buf.length - 1]; if (last?.type === "mayhem" && performance.now() - lastMayhemRec < 120) { last.v = v; return; } lastMayhemRec = performance.now(); }
    recording.buf.push({ id: newId(), t: songNow(), type, v }); return;
  }
  if (!take) return;
  // Not recording: the move edits the take at the playhead.
  editTake(() => {
    take!.events = take!.events.filter((e) => !(e.type === type && Math.abs(e.t - t) < 0.5 / exportFps));
    take!.events.push({ id: newId(), t, type, v }); sortEvents(take!.events);
  });
};
/** Every take change goes through here (undo hooks in phase 3). */
function editTake(fn: () => void, snap: string | null = snapTake()) {
  if (!take) return;
  if (snap !== null) { undoStack.push(snap); if (undoStack.length > 200) undoStack.shift(); redoStack.length = 0; }
  fn(); afterEdit();
}
function afterEdit() { if (!take) return; saveTakes(songKey, takes); tl.invalidate(); lastApplied = -1; renderTakes(); showSel(); showUndo(); showLyricLock(); }
// ---- Undo / redo: snapshots of the take (tiny JSON, so this is cheap) ----
const undoStack: string[] = [], redoStack: string[] = [];
const snapTake = () => (take ? JSON.stringify({ start: take.start, events: take.events, seed: take.seed, lyrics: take.lyrics ?? [], lyricsLocked: take.lyricsLocked, lyricShift: take.lyricShift ?? 0, nudges: take.nudges ?? [] }) : null);
function restoreTake(js: string) { const o = JSON.parse(js); take!.start = o.start; take!.events = o.events; take!.seed = o.seed; take!.lyrics = o.lyrics; take!.lyricsLocked = o.lyricsLocked; take!.lyricShift = o.lyricShift ?? 0; take!.nudges = o.nudges ?? []; setSeed(o.seed); if (tl.selLyric) tl.selLyric = take!.lyrics?.find((l) => l.id === tl.selLyric!.id) ?? null; if (tl.selected && !take!.events.some((e) => e.id === tl.selected!.id)) tl.selected = null; else if (tl.selected) tl.selected = take!.events.find((e) => e.id === tl.selected!.id)!; }
function undo() { if (!take || !undoStack.length) return; redoStack.push(snapTake()!); restoreTake(undoStack.pop()!); afterEdit(); status("Undo"); }
function redo() { if (!take || !redoStack.length) return; undoStack.push(snapTake()!); restoreTake(redoStack.pop()!); afterEdit(); status("Redo"); }
function showUndo() { $<HTMLButtonElement>("undo").disabled = !undoStack.length; $<HTMLButtonElement>("redo").disabled = !redoStack.length; }
$("undo").onclick = undo; $("redo").onclick = redo;
// ---- Selection + event editing ----
const EV_LABEL: Record<string, string> = { preset: "Look", pic: "Picture", hold: "Hold", burst: "Burst", freeze: "Freeze", static: "Static", mayhem: "Mayhem", cycle: "Beat cycle", bloom: "Bloom", hits: "Hits on", heart: "♥ Heart burst", motion: "〽 Motion" };
function evText(e: Ev) {
  const v = e.type === "preset" ? PRESETS.find((p) => p.id === e.v)?.name ?? e.v : e.type === "freeze" || e.type === "static" || e.type === "cycle" || e.type === "bloom" ? (e.v ? "on" : "off") : e.type === "mayhem" ? Math.round(e.v * 100) : e.type === "burst" ? "" : e.type === "hold" ? (e.v as number[]).map((i) => i + 1).join("+") || "release" : e.type === "pic" ? "#" + (e.v + 1) : e.v;
  return `${EV_LABEL[e.type]} ${v}`.trim();
}
function showSel() {
  const e = tl.selected, box = $("sel-info");
  if (!e) { box.hidden = true; $("keys-hint").hidden = false; return; }
  box.hidden = false; $("keys-hint").hidden = true;
  box.innerHTML = `<b>${evText(e)}</b> at ${analysis ? barBeat(analysis.grid, e.t) + " · " : ""}${timecode(e.t, exportFps)} <span class="dim">← → nudge · Alt beat · Del remove</span> <button id="sel-del" class="ghost">Delete</button>`;
  $("sel-del").onclick = deleteSelected;
}
function deleteSelected() { const e = tl.selected; if (!e || !take) return; editTake(() => { take!.events = take!.events.filter((x) => x.id !== e.id); }); tl.selected = null; showSel(); tl.invalidate(); }
let dragSnap: string | null = null;
tl.onSelect = () => showSel();
tl.onEventDrag = (ev, t, done) => {
  if (!take) return;
  if (dragSnap === null) dragSnap = snapTake();
  ev.t = Math.max(0, t); sortEvents(take.events);
  if (done) { const sn = dragSnap; dragSnap = null; if (sn !== snapTake()) editTake(() => {}, sn); }
  else { tl.invalidate(); lastApplied = -1; showSel(); }
  if (audio.el?.paused) seekTo(ev.t);
};

function toggleRec() {
  if (recording) return stopRec();
  if (!audio.el || !analysis) { status("Load a song (and let it finish analyzing) to record."); return; }
  if (!take) newTake();
  recording = { from: songNow(), buf: [], lastT: songNow() };
  anchor = { t: songNow(), pic: cur ? pics.indexOf(cur) : 0 };
  if (take!.events.length === 0 && recording.from < 0.05) take!.start = lookNow();
  else if (take!.events.length === 0) take!.start = lookNow();
  if (audio.el.paused) void audio.el.play();
  showTransport();
}
function stopRec() {
  if (!recording || !take) return;
  const to = Math.max(songNow(), recording.lastT);
  const r = recording; recording = null;
  editTake(() => { take!.events = punch(take!, r.from, to + 1e-6, r.buf); });
  status(`Recorded ${r.buf.length} moves (${timecode(r.from, exportFps)} → ${timecode(to, exportFps)})`);
  showTransport();
}
function newTake() {
  take = { version: 1, name: "Take " + (takes.length + 1), song: songKey, seed: getSeed(), start: lookNow(), events: [] };
  takes.push(take); saveTakes(songKey, takes); renderTakes(); tl.invalidate();
}
function selectTake(i: number) {
  if (recording) stopRec();
  undoStack.length = 0; redoStack.length = 0; tl.selected = null; showSel(); showUndo();
  take = i >= 0 ? takes[i] ?? null : null;
  if (take) { setSeed(take.seed); void loadLyricCards(take); }
  localStorage.setItem("redactedlive.take." + songKey, String(i));
  lastApplied = -1; tl.invalidate(); showTransport();
}
function renderTakes() {
  const sel = $<HTMLSelectElement>("take-sel");
  sel.innerHTML = `<option value="-1">No take (just play)</option>` + takes.map((t, i) => `<option value="${i}">${t.name} · ${t.events.length} moves</option>`).join("") + `<option value="new">＋ New take</option>` + (takes.length ? `<option value="clear">🗑 Clear saved takes for this song…</option>` : "");
  sel.value = take ? String(takes.indexOf(take)) : "-1";
}
$<HTMLSelectElement>("take-sel").onchange = (e) => {
  const v = (e.target as HTMLSelectElement).value;
  if (v === "clear") { if (confirm(`Delete all ${takes.length} saved take(s) for "${songKey}"? Lyric card pictures are kept.`)) { takes = []; saveTakes(songKey, takes); selectTake(-1); showLyricLock(); status("Saved takes cleared."); } renderTakes(); return; }
  if (v === "new") { newTake(); selectTake(takes.length - 1); } else selectTake(+v);
  renderTakes();
};
$("rec").onclick = () => toggleRec();
$("reroll").onclick = () => { const sd = reroll(); if (take) editTake(() => { take!.seed = sd; }); status("New random variation (seed " + sd + ")"); };
$("loop").onclick = () => { loopOn = !loopOn; localStorage.setItem("redactedlive.loop", loopOn ? "1" : "0"); showTransport(); };

// ---- Seek / nudge ----
let burstT = -1;
function seekTo(t: number) {
  const el = audio.el; if (!el) return;
  t = Math.max(0, Math.min(songDur() - 1e-3, t));
  el.currentTime = t; burstT = t; lastApplied = -1;
  if (!take) anchor = { t, pic: cur ? pics.indexOf(cur) : 0 };
  showTransport();
}
(window as any).__seek = seekTo;
function nudge(dir: number, big: boolean, beat: boolean) {
  const t = songNow(), fps = exportFps;
  let nt: number;
  if (beat && analysis) { const g = analysis.grid, b = (t - g.offset) / g.period; const k = dir > 0 ? Math.floor(b + 1e-6) + 1 : Math.ceil(b - 1e-6) - 1; nt = g.offset + k * g.period; }
  else nt = (Math.round(t * fps) + dir * (big ? 10 : 1)) / fps;
  if (tl.selected && take) { const ev = tl.selected; const target = beat ? nt - t + ev.t : ev.t + dir * (big ? 10 : 1) / fps; moveEvent(ev, beat && analysis ? tl.snap(target).t : Math.round(target * fps) / fps, true); return; }
  if (audio.el && !audio.el.paused) audio.el.pause();
  seekTo(nt);
}
function moveEvent(ev: Ev, t: number, _done: boolean) { if (!take) return; editTake(() => { ev.t = Math.max(0, t); sortEvents(take!.events); }); if (audio.el?.paused) seekTo(ev.t); }

// ---- Per-frame studio work (cheap: one stateAt fold + overlay draw) ----
let lastApplied = -1;
function studioFrame() {
  const el = audio.el;
  if (offline) {
    const t = offline.t;
    if (take) {
      applyLook(stateAt(take, t));
      for (const e of take.events) if (e.type === "burst" && e.t > burstT && e.t <= t) { applying = true; actions.burst!(); applying = false; }
    }
    burstT = t;
    if (songCycle()) { const p = cyclePic(t); if (p && p !== cur) { const prev = cur; cur = p; notePicSwap(prev, p); } }
    return;
  }
  if (el && songMode()) {
    const t = el.currentTime;
    const ws = tl.work;
    if (loopOn && ws && !el.paused && !recording && (t >= ws.b || t < ws.a - 0.25)) { seekTo(ws.a); }
    if (recording) { if (t < recording.lastT - 0.5) stopRec(); else recording.lastT = t; }
    else if (take) {
      if (t !== lastApplied) { applyLook(stateAt(take, t)); lastApplied = t; }
      // Fire bursts crossed since the last frame (forward play only).
      if (!el.paused && burstT >= 0 && t > burstT && t - burstT < 0.5) for (const e of take.events) if (e.type === "burst" && e.t > burstT && e.t <= t) { applying = true; actions.burst!(); applying = false; }
      burstT = t;
    }
    // A queued keypad step owns this beat; cyclePic would advance and then the step would skip one.
    if (songCycle() && !pendingStep) { const p = cyclePic(t); if (p && p !== cur) { const prev = cur; cur = p; markThumbs(); notePicSwap(prev, p); } }
  }
  tl.tick();
  showClock();
}
let clockTxt = "";
function showClock() {
  const t = songNow(), s = (analysis ? barBeat(analysis.grid, t) + "  ·  " : "") + timecode(t, exportFps);
  if (s !== clockTxt) { clockTxt = s; $("clock").textContent = s; }
}
function showTransport() {
  $("rec").classList.toggle("on", !!recording); $("rec").textContent = recording ? "■ Stop" : "● REC";
  $("loop").classList.toggle("on", loopOn);
  $("loop").title = tl.work ? "Loop the work area" : "Drag on the WORK strip to set a loop range";
  $("studio").classList.toggle("recording", !!recording);
}

// ---- Work area persistence per song ----
function saveWork() { if (songKey) localStorage.setItem("redactedlive.work." + songKey, JSON.stringify({ work: tl.work, marks: tl.marks })); }
function loadWork() { try { const w = JSON.parse(localStorage.getItem("redactedlive.work." + songKey) || "null"); tl.work = w?.work ?? null; tl.marks = w?.marks ?? { in: null, out: null }; } catch { tl.work = null; } }

onAnalysis = () => {
  songKey = $("song-name").textContent || "song";
  takes = loadTakes(songKey);
  const ti = +(localStorage.getItem("redactedlive.take." + songKey) ?? -1);
  take = takes[ti] ?? null; if (take) { setSeed(take.seed); void loadLyricCards(take); }
  loadWork(); renderTakes(); tl.fit(); showTransport(); showLyricLock();
  if (pendingTpl) { const p = pendingTpl; pendingTpl = null; void applyTemplate(p.tpl, p.files); }
};
renderTakes(); showTransport(); showUndo();
$("zoom-in").onclick = () => tl.zoom(0.5);
$("zoom-out").onclick = () => tl.zoom(2);
$("zoom-fit").onclick = () => tl.fit();
(window as any).__studio = () => ({ lyricShown: lyricShown?.words ?? null, take, takes: takes.length, recording: !!recording, work: tl.work, marks: tl.marks, anchor, seed: getSeed(), fps: exportFps });

// =====================================================================
// Export: offline, frame-exact MP4 (16:9 / 9:16), watermark, REDACTED heart burst ending
// =====================================================================
let wmOn = localStorage.getItem("redactedlive.watermark") !== "0";
let endOn = localStorage.getItem("redactedlive.ending") === "1";
let exportCancel = false;
type Range = { a: number; b: number; label: string; custom?: boolean };
function exportRanges(): Range[] {
  const r: Range[] = [], f = (x: number) => timecode(x, exportFps);
  if (tl.work) r.push({ a: tl.work.a, b: tl.work.b, label: `Work area  ${f(tl.work.a)} → ${f(tl.work.b)}` });
  const { in: i, out: o } = tl.marks;
  if (i !== null && o !== null && o > i) r.push({ a: i, b: o, label: `In → Out  ${f(i)} → ${f(o)}` });
  r.unshift({ a: 0, b: songDur(), label: `Whole song  0:00:00 → ${f(songDur())}` });
  const ph = Math.max(0, Math.min(songDur() - 1, songNow()));
  for (const len of [10, 15, 30]) r.push({ a: ph, b: Math.min(songDur(), ph + len), label: `${len} s from the playhead  ${f(ph)} → ${f(Math.min(songDur(), ph + len))}` });
  const cu = customRange();
  r.push({ a: cu.a, b: cu.b, label: "Custom… (type From / To below)", custom: true });
  return r;
}
/** "m:ss" / "m:ss.s" / seconds → seconds. */
function parseTime(s: string): number | null {
  const t = s.trim(); if (!t) return null;
  const parts = t.split(":").map(Number); if (parts.some((x) => !isFinite(x))) return null;
  return parts.reduce((acc, x) => acc * 60 + x, 0);
}
const fmtIn = (x: number) => `${Math.floor(x / 60)}:${(x % 60).toFixed(2).padStart(5, "0")}`;
function customRange(): { a: number; b: number } {
  const ai = document.getElementById("exp-from") as HTMLInputElement | null, bi = document.getElementById("exp-to") as HTMLInputElement | null;
  const a = parseTime(ai?.value ?? "") ?? 0, b = parseTime(bi?.value ?? "") ?? Math.min(songDur(), a + 15);
  return { a: Math.max(0, Math.min(a, songDur())), b: Math.max(0, Math.min(b, songDur())) };
}
function showRangeInfo() {
  const rs = exportRanges(), r = rs[+$<HTMLSelectElement>("exp-range").value] ?? rs[0]!;
  $("exp-custom").hidden = !r.custom;
  $("exp-len").textContent = r.b > r.a ? `Length ${(r.b - r.a).toFixed(2)} s` : "To must be after From";
}
function offlineAudio(prev: number, t: number): AudioFrame {
  const an = analysis!, v = featAt(an.feat, t);
  // Same gated list as live playback, so export cannot strobe on raw onsets either.
  syncEffectClock(t);
  let beat = false, hi = false;
  for (const h of effectList) {
    if (h.t <= prev + 1e-9) continue;
    if (h.t > t + 1e-9) break;
    beat = true;
    if (h.band === "cymbal") hi = true;
  }
  return { bassRaw: v.bass, mid: v.mid, hi: v.hi, energy: v.energy, bass: v.bass, hiHit: hi, beat, flux: 0, bpm: Math.round(an.grid.bpm) };
}
let offPrev = 0;
async function renderOffline(t: number, dt: number) {
  if (cur?.vid) await seekClip(cur, clipTime(cur, t)); // frame-exact trimmed clip time in exports
  offline = { t, dt, a: offlineAudio(offPrev, t) };
  try { renderFrame(t * 1000); drawLyric(t); } finally { offline = null; offPrev = t; }
}
/** Same starting point every export: fresh look instances + zeroed envelopes. */
function resetEngine() {
  const used = new Set<string>([PRESETS[presetIdx]!.id]);
  if (take) { used.add(take.start.preset); for (const e of take.events) if (e.type === "preset") used.add(e.v); }
  PRESETS.forEach((p, i) => { if (used.has(p.id)) { instances[i] = p.create(gl); instances[i]!.resize(W, H); } });
  fw.reset();
  lvlMid = 0.05; lvlE = 0.05; qMid = 0; qOn = 0; prevE = 0;
  hit = 0; burst = 0; burstFired = false; zoom = 1; bassS = 0; energyS = 0; hiS = 0; midS = 0; crackle = 0; buzz = 0; sBurst = 0; kickPeak = 0;
  beatIndex = 0; beatLen = 0.5; lastBeatMs = -1e9;
}
function setVertical(v: boolean) { if (v === vertical) return; vertical = v; fitPhone(); _resize(); fw.resize(W, H); }
async function runExport(range: Range, aspects: boolean[], fps: number) {
  if (!analysis || !audio.el) return;
  if (!canExport()) { alert("Export needs Chrome (WebCodecs)."); return; }
  if (recording) stopRec();
  audio.el.pause();
  const keepV = vertical, keepFps = exportFps, prog = $("exp-progress"), bar = $<HTMLElement>("exp-bar"), lab = $("exp-label");
  exportFps = fps; exportCancel = false; exporting = true; prog.hidden = false; $("exp-go").hidden = true;
  const base = ($("song-name").textContent || "redactedlive").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-");
  const results: string[] = [];
  try {
    for (const v of aspects) {
      setVertical(v); resetEngine();
      const warm = Math.max(0, range.a - 2); offPrev = warm - 1 / fps; burstT = offPrev;
      for (let t = warm; t < range.a - 1e-6; t += 1 / fps) renderOffline(t, 1 / fps); // settle feedback looks
      const hs = take ? take.events.filter((e) => e.type === "heart" && e.t > range.a - HEART_LEN && e.t < range.b).map((e) => e.t) : [];
      const res = await exportMp4({ W, H, fps, start: range.a, end: range.b, song: hs.length ? mixPoofs(analysis.buffer, hs) : analysis.buffer, watermark: wmOn, ending: endOn,
        render: renderOffline, glCanvas: canvas, cancelled: () => exportCancel, overlay: hs.length || motionUsed() ? (c, w, h, t) => { drawMotionAt(c, w, h, t); if (hs.length) drawHearts(c, w, h, t, hs); } : undefined,
        onProgress: (p, l) => { bar.style.width = (p * 100).toFixed(1) + "%"; lab.textContent = `${v ? "9:16" : "16:9"} · ${l}`; } });
      if (!res) { lab.textContent = "Cancelled"; break; }
      const name = `${base}_${timecode(range.a, fps).replace(/:/g, "-")}_${v ? "9x16" : "16x9"}${endOn ? "_end" : ""}.mp4`;
      const a = document.createElement("a"); a.href = URL.createObjectURL(res.blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      results.push(`${name} (${(res.blob.size / 1e6).toFixed(1)} MB${res.audio === "opus" ? ", Opus audio" : ""})`);
      (window as any).__lastExport = res.blob;
    }
    if (results.length) { lab.textContent = "Saved to Downloads: " + results.join(" · "); bar.style.width = "100%"; }
  } catch (e) { lab.textContent = "Export failed: " + (e as Error).message; console.error(e); }
  finally {
    exporting = false; exportFps = fps; setVertical(keepV); lastApplied = -1; burstT = -1; last = performance.now();
    $("exp-go").hidden = false; tl.invalidate(); void keepFps;
  }
}
(window as any).__export = (o: { from?: number; to?: number; range?: number; aspects?: boolean[]; fps?: number; watermark?: boolean; ending?: boolean }) => {
  if (o.watermark !== undefined) wmOn = o.watermark; if (o.ending !== undefined) endOn = o.ending;
  const r = o.from !== undefined && o.to !== undefined ? { a: o.from, b: o.to, label: "custom" } : exportRanges()[o.range ?? 0]!;
  return runExport(r, o.aspects ?? [false], o.fps ?? exportFps);
};
function openExport() {
  if (!analysis) { status("Load a song (and let it finish analyzing) to export."); return; }
  const dlg = $<HTMLDialogElement>("export-dlg"), sel = $<HTMLSelectElement>("exp-range");
  const rs = exportRanges();
  sel.innerHTML = rs.map((r, i) => `<option value="${i}">${r.label}</option>`).join("");
  // Default to the most specific part: work area / In→Out if set, else whole song.
  sel.value = String(rs.length > 5 ? 1 : 0);
  const fi = $<HTMLInputElement>("exp-from"), ti = $<HTMLInputElement>("exp-to");
  if (!fi.value) { const a = tl.work?.a ?? tl.marks.in ?? songNow(); fi.value = fmtIn(a); ti.value = fmtIn(Math.min(songDur(), tl.work?.b ?? tl.marks.out ?? a + 15)); }
  showRangeInfo();
  $<HTMLInputElement>("exp-wm").checked = wmOn; $<HTMLInputElement>("exp-end").checked = endOn;
  $<HTMLSelectElement>("exp-fps").value = String(exportFps);
  $<HTMLSelectElement>("exp-aspect").value = vertical ? "v" : "w";
  $("exp-progress").hidden = true; $("exp-label").textContent = canExport() ? "" : "Export needs Chrome.";
  dlg.showModal(); void preloadBrand();
}
$("export").onclick = openExport;
$<HTMLInputElement>("exp-wm").onchange = (e) => { wmOn = (e.target as HTMLInputElement).checked; localStorage.setItem("redactedlive.watermark", wmOn ? "1" : "0"); };
$<HTMLInputElement>("exp-end").onchange = (e) => { endOn = (e.target as HTMLInputElement).checked; localStorage.setItem("redactedlive.ending", endOn ? "1" : "0"); };
$<HTMLSelectElement>("exp-fps").onchange = (e) => { exportFps = +(e.target as HTMLSelectElement).value; localStorage.setItem("redactedlive.fps", String(exportFps)); tl.invalidate(); };
$<HTMLSelectElement>("exp-range").onchange = showRangeInfo;
for (const id of ["exp-from", "exp-to"]) $<HTMLInputElement>(id).oninput = showRangeInfo;
$("exp-from-ph").onclick = () => { $<HTMLInputElement>("exp-from").value = fmtIn(songNow()); showRangeInfo(); };
$("exp-to-ph").onclick = () => { $<HTMLInputElement>("exp-to").value = fmtIn(songNow()); showRangeInfo(); };
$("exp-go").onclick = () => {
  const r = exportRanges()[+$<HTMLSelectElement>("exp-range").value]!, a = $<HTMLSelectElement>("exp-aspect").value;
  if (!(r.b > r.a + 0.05)) { $("exp-label").textContent = "Pick a part that is longer than 0 s (To must be after From)."; return; }
  void runExport(r, a === "both" ? [false, true] : [a === "v"], exportFps);
};
$("exp-cancel").onclick = () => { if (exporting) exportCancel = true; else $<HTMLDialogElement>("export-dlg").close(); };
$("exp-preview").onclick = async () => {
  const c = $<HTMLCanvasElement>("exp-end-canvas"); c.hidden = false; await previewEnding(c.getContext("2d")!, c.width, c.height);
};

// =====================================================================
// Export Template: the take's cuts/looks as a small JSON for redactedMosh
// =====================================================================
function currentTemplate() {
  if (!analysis || !take) return null;
  const a = analysis;
  const tpl = buildTemplate({
    take, songName: songKey, grid: a.grid, fps: exportFps, appVersion: __APP_VERSION__, alignEnv: (() => { const e = songEnv(); return e ? envToB64(e) : undefined; })(),
    presetName: (id) => PRESETS.find((p) => p.id === id)?.name ?? id,
    picNames: pics.map((p, i) => p.name ?? p.def?.split("/").pop() ?? `picture-${i + 1}`),
    ctx: { duration: songDur(), picCount: pics.length,
      swapEvery: (m, h) => picSwapEvery(picTriggerFromHits(h ?? hitsFromPicTrigger(picTrigger)), m),
      beats: (m) => stepsFor(m) },
  });
  const tp = tpl as LiveTemplate & { lyricPulse?: PulseSetting };
  tp.lyricPulse = { ...lyricPulse };
  // Lyric layer effects ride on the lyric slots (extra optional field, still version 1).
  const fxBy = new Map((take.lyrics ?? []).filter((l) => l.fx).map((l) => [Math.round(l.start * 1000), l.fx!] as const));
  if (fxBy.size) for (const sl of tp.slots as any[]) if (sl.type === "lyric") { const fx = fxBy.get(Math.round(sl.start * 1000)); if (fx) sl.fx = fx; }
  return tp;
}
(window as any).__template = currentTemplate;
function exportTemplate() {
  if (!analysis) { status("Load a song (and let it finish analyzing) first."); return; }
  if (!take) { status("Record a take first (press R), then Export Template."); return; }
  const tpl = currentTemplate()!;
  const blob = new Blob([JSON.stringify(tpl, null, 1)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = templateFileName(songKey, take.name);
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  status(`Template saved: ${tpl.slots.length} slots, ${tpl.looks.length} looks → open redactedMosh › Timeline › More › Import Live template`);
}
$("export-tpl").onclick = exportTemplate;
// =====================================================================
// Send to Mosh (v0.16): template + take + ORIGINAL media (with trims) + song in one zip
// =====================================================================
async function blobOf(url: string): Promise<Uint8Array | null> { try { const r = await fetch(url); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; } catch { return null; } }
async function buildMoshZip(): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer>; slots: number; media: number; song: boolean } | null> {
  if (!analysis || !take) return null;
  const template = currentTemplate()!;
  const media = pics.map((p, i) => ({ name: p.name ?? p.def?.split("/").pop() ?? `picture-${i + 1}.png`, kind: p.kind, w: p.w, h: p.h, dur: p.dur,
    trim: (p.kind === "video" || p.gif) && p.key ? getTrim(p.key, p.dur || 0) : undefined }));
  const cardNames = template.slots.filter((s) => s.type === "lyric" && s.card).map((s) => s.card!.split(/[\\/]/).pop()!).filter((c, i, l) => l.indexOf(c) === i);
  const proj = buildProject({ template, take, media, cards: cardNames, appVersion: __APP_VERSION__, song: songFile ? { name: songFile.name, file: songFile.name } : undefined });
  const enc = new TextEncoder(), entries: ZipEntry[] = [{ name: "project.json", data: enc.encode(JSON.stringify(proj, null, 1)) }];
  for (const m of proj.media) { const p = pics[m.i]!; const d = await blobOf(p.url || (p.def ? "/sprites/" + p.def : "")); if (d) entries.push({ name: m.file, data: d }); }
  for (const [k, c] of proj.cards.entries()) { const b = looseCards.get(cardKey(cardNames[k]!)) ?? await loadCard(songKey, cardNames[k]!); if (b) entries.push({ name: c, data: new Uint8Array(await b.arrayBuffer()) }); }
  if (songFile && proj.song.file) entries.push({ name: proj.song.file, data: new Uint8Array(await songFile.arrayBuffer()) });
  return { name: projectFileName(songKey, take.name), bytes: makeZip(entries), slots: template.slots.length, media: proj.media.length, song: !!songFile };
}
(window as any).__moshZip = buildMoshZip;
async function sendToMosh() {
  if (!analysis) { status("Load a song (and let it finish analyzing) first."); return; }
  if (!take) { status("Record a take first (press R), then Send to Mosh."); return; }
  status("Packing the project for redactedMosh…");
  const z = (await buildMoshZip())!;
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([z.bytes], { type: "application/zip" })); a.download = z.name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 8000);
  const m = `Sent to Mosh: ${z.name} (${z.slots} cuts, ${z.media} media${z.song ? ", song" : ", no song file: demo songs aren't packed"}, ${(z.bytes.length / 1048576).toFixed(1)} MB) → redactedMosh › Timeline › More › Open Live project`;
  status(m); toast(m, true);
}
$("send-mosh").onclick = () => void sendToMosh();
$("exp-mosh").onclick = () => void sendToMosh();

$("exp-tpl").onclick = exportTemplate;

// =====================================================================
// Import Template: a .rmtemplate.json (+ its lyric cards) becomes a take.
// Lyric cards are locked spans drawn full-frame over the look; recording
// (punch-in) only edits moves, so it never touches them.
// =====================================================================
type CardTex = { t: WebGLTexture; w: number; h: number };
const lyricTex = new Map<string, CardTex>();
let lyricShown: { words: string; start: number } | null = null;
let pendingTpl: { tpl: LiveTemplate; files: File[] } | null = null;
// ---- Lyric Pulse: kicks from the loaded song's analysis (30–150 Hz band), else the beat grid ----
let lyricPulse: PulseSetting = loadPulse();
let pulseCache: { src: unknown; kicks: number[] } = { src: null, kicks: [] };
function pulseKicks(): number[] {
  if (!analysis) return [];
  const raw = analysis.hits.kick?.length ? analysis.hits.kick : beatTimes();
  if (pulseCache.src !== raw) pulseCache = { src: raw, kicks: thinKicks(raw) };
  return pulseCache.kicks;
}
function setPulse(p: Partial<PulseSetting>) {
  lyricPulse = { ...lyricPulse, ...p }; savePulse(lyricPulse);
  const b = document.getElementById("lp-btn"), s = document.getElementById("lp-str") as HTMLInputElement | null;
  if (b) { b.classList.toggle("on", lyricPulse.on); b.textContent = lyricPulse.on ? "💓 Lyric Pulse: on" : "💓 Lyric Pulse"; }
  if (s) { s.value = String(Math.round(lyricPulse.strength * 100)); s.disabled = !lyricPulse.on; }
}
(window as any).__lyricPulse = { get: () => lyricPulse, set: setPulse, kicks: () => pulseKicks(), at: (t: number) => pulseAt(pulseKicks(), t, lyricPulse) };
function drawLyric(t: number) {
  let l = t >= 0 && take?.lyrics?.length ? lyricAt(take.lyrics, t) : null;
  // No pictures to fill open slots: hold the previous lyric card (black before the first) — never the placeholder.
  const holding = !l && !!take?.lyrics?.length && !pics.length && !camOn && !fwOn;
  if (holding) l = lyricHold(take!.lyrics, t);
  lyricShown = l && !holding ? { words: l.words, start: l.start } : null;
  const lg = (window as any).__lyrLog as any[] | undefined; if (lg && !offline && audio.el && !audio.el.paused) lg.push({ t, w: lyricShown?.words ?? null, hold: holding ? l?.words ?? "black" : null, wall: performance.now() });
  if (holding && !l) { blackFrame(); return; }
  if (!l || frozen && !offline) return;
  const tx = (vertical ? lyricTex.get(card916(l.card)) : undefined) ?? lyricTex.get(cardKey(l.card));
  const P = progCard;
  const fxP = !holding && l.fx ? lyricFxInstance(l.fx) : null;
  if (fxP) { lyrTargets(); gl.bindFramebuffer(gl.FRAMEBUFFER, lyrCardT!.f); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
  gl.useProgram(P.p); gl.bindFramebuffer(gl.FRAMEBUFFER, fxP ? lyrCardT!.f : null); gl.viewport(0, 0, W, H);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tx ? tx.t : placeholderPic?.t ?? null);
  gl.uniform1i(P.u("u_texture"), 0); gl.uniform1f(P.u("u_flipY"), 1);
  gl.uniform2f(P.u("u_res"), W, H); gl.uniform2f(P.u("u_img"), tx?.w ?? 16, tx?.h ?? 9);
  { const pz = holding ? { scale: 1, gain: 1 } : pulseAt(pulseKicks(), t, lyricPulse); gl.uniform1f(P.u("u_pscale"), pz.scale); gl.uniform1f(P.u("u_pgain"), pz.gain); }
  const bg = l.background ?? (tx && !holding ? "" : "#000000");
  gl.uniform1f(P.u("u_bgOn"), bg ? 1 : 0); if (bg) { const n = parseInt(bg.slice(1), 16) || 0; gl.uniform3f(P.u("u_bg"), ((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); }
  if (fxP) {
    // Lyric layer: the card alone goes through its own effect, then lands over the background (which keeps its look).
    draw(gl);
    const f0 = lastFrame; if (!f0) return;
    const out = fxP.render({ ...f0, base: lyrCardT! });
    const C = progLyrComp; pass(gl, C, out, null, f0.time); gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, lyrCardT!.t); gl.uniform1i(C.u("u_mask"), 1); gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); draw(gl); gl.disable(gl.BLEND);
    return;
  }
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  draw(gl); gl.disable(gl.BLEND);
}
// ---- Lyric layer effects: only created for looks actually used on lyrics (GPU, active layers only) ----
const progLyrComp = compile(gl, LYR_COMP);
let lastFrame: FrameIn | null = null;
let lyrCardT: Target | null = null, lyrW = 0, lyrH = 0;
const lyrInst = new Map<string, { inst: ReturnType<(typeof PRESETS)[number]["create"]>; w: number; h: number }>();
function lyrTargets() { if (!lyrCardT || lyrW !== W || lyrH !== H) { if (lyrCardT) freeTargets(gl, [lyrCardT]); lyrCardT = target(gl, W, H); lyrW = W; lyrH = H; } }
function lyricFxInstance(id: string) {
  const p = PRESETS.find((q) => q.id === id); if (!p || p.clean) return null;
  let e = lyrInst.get(id);
  if (!e) { e = { inst: p.create(gl), w: 0, h: 0 }; lyrInst.set(id, e); }
  if (e.w !== W || e.h !== H) { e.inst.resize(W, H); e.w = W; e.h = H; }
  return e.inst;
}
function blackFrame() { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
// ---- Auto-align (onset envelope cross-correlation) ----
let envCache: { buf: AudioBuffer; env: Uint8Array } | null = null;
function songEnv(): Uint8Array | null {
  if (!analysis) return null;
  if (envCache?.buf !== analysis.buffer) envCache = { buf: analysis.buffer, env: onsetEnvelope(monoOf(analysis.buffer), analysis.buffer.sampleRate) };
  return envCache.env;
}
/** Shift the take so the template's song lines up with the loaded file. Returns the shift (s) or null. */
function autoAlign(tk: Take, alsoMoves: boolean): { shift: number; score: number } | null {
  const se = songEnv(); if (!tk.align || !se) return null;
  const r = findShift(envFromB64(tk.align), se);
  (window as any).__lastAlign = r;
  if (r.score < 0.2) return r;
  const cur = tk.lyricShift ?? 0, dt = Math.round((r.shift - cur) * 1000) / 1000;
  if (Math.abs(dt) >= 0.015) {
    shiftLyrics(tk, dt);
    if (alsoMoves) for (const e of tk.events) e.t = Math.max(0, e.t + dt);
  }
  return r;
}
async function cardTexture(b: Blob): Promise<CardTex> {
  const bmp = await createImageBitmap(b, { premultiplyAlpha: "none" });
  const t = tex(gl); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
  const r = { t, w: bmp.width, h: bmp.height }; bmp.close(); return r;
}
async function putCard(name: string, b: Blob, persist: boolean) {
  const k = cardKey(name); const old = lyricTex.get(k); if (old) gl.deleteTexture(old.t);
  lyricTex.set(k, await cardTexture(b));
  if (persist && songKey) await saveCard(songKey, k, b);
}
/** After a reload: pull this take's cards back from IndexedDB. */
async function loadLyricCards(tk: Take) {
  let miss = 0;
  for (const l of tk.lyrics ?? []) for (const k of [cardKey(l.card), card916(l.card)]) {
    if (lyricTex.has(k)) continue;
    const b = await loadCard(songKey, k); if (b) { try { await putCard(k, b, false); } catch { /* bad file */ } } else if (k === cardKey(l.card)) miss++;
  }
  await rescueCardPictures();
  miss = (tk.lyrics ?? []).filter((l) => !lyricTex.has(cardKey(l.card))).length;
  if (miss) status(`${miss} lyric card picture(s) missing — choose 🎁 Presets (next to Load song) and pick this song.`);
  else if (!tk.align && tk.lyrics?.length) status("This lyric take is from an older preset — re-import the new preset .zip for corrected timing + Auto-align.");
}
/** Unpack zips, keep everything else. */
async function expandFiles(list: File[]): Promise<File[]> {
  const out: File[] = [];
  for (const f of list) {
    if (/\.zip$/i.test(f.name)) {
      const z = unzipSync(new Uint8Array(await f.arrayBuffer()));
      for (const [path, data] of Object.entries(z)) { if (path.endsWith("/") || /__MACOSX|\/\._/.test(path)) continue;
        const name = path.split("/").pop()!; out.push(new File([data], name, { type: /\.png$/i.test(name) ? "image/png" : /\.json$/i.test(name) ? "application/json" : "" })); }
    } else out.push(f);
  }
  return out;
}
/** Files from a drop, walking dropped folders too. */
async function droppedFiles(dt: DataTransfer): Promise<File[]> {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];
  if (!entries.some((e) => e.isDirectory)) return [...dt.files];
  const out: File[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) out.push(await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)));
    else { const r = (e as FileSystemDirectoryEntry).createReader(); for (;;) { const batch = await new Promise<FileSystemEntry[]>((ok, no) => r.readEntries(ok, no)); if (!batch.length) break; for (const c of batch) await walk(c); } }
  };
  for (const e of entries) await walk(e);
  return out;
}
const isTplFile = (f: File) => f.name.toLowerCase().endsWith(TEMPLATE_EXT) || /\.json$/i.test(f.name);
async function onDrop(dt: DataTransfer) { return handleFiles(await droppedFiles(dt)); }
/** Any mix of song / pictures / cards / template / zip / folder contents, in any order. */
async function handleFiles(files: File[]) {
  (window as any).__dropLog = { n: files.length, names: files.slice(0, 5).map((f) => f.name) };
  if (files.some((f) => f.name.toLowerCase().endsWith(TEMPLATE_EXT) || /\.zip$/i.test(f.name))) return importTemplateFiles(files);
  return addFiles(files);
}
async function importTemplateFiles(raw: File[]) {
  let files: File[];
  try { files = await expandFiles(raw); } catch (e) { status("Couldn't open that zip: " + (e as Error).message); return; }
  const tf = files.find((f) => f.name.toLowerCase().endsWith(TEMPLATE_EXT)) ?? files.find(isTplFile);
  if (!tf) { status("No template found. Pick the .rmtemplate.json file together with its cards."); alert("No template found.\n\nPick the .rmtemplate.json file together with its card pictures (or drop the whole preset folder / zip)."); return; }
  let tpl: LiveTemplate;
  try { tpl = parseTemplate(await tf.text()); } catch (e) { status((e as Error).message); alert((e as Error).message); return; }
  // A song in the pick (or zip) loads first.
  const song = files.find((f) => isAudio(f) && !isImage(f) && !isVideo(f) && !/\.json$/i.test(f.name)) ?? files.find((f) => isAudio(f) && !isImage(f) && !/\.json$/i.test(f.name) && !/\/clips\//i.test((f as any).webkitRelativePath || ""));
  if (song) { pendingTpl = { tpl, files }; await startFile(song); status(`Loading ${song.name}… the template goes in when it's analyzed.`); return; }
  if (!audio.el || !analysis) { pendingTpl = { tpl, files }; const m = `Template "${tpl.song.name}" is ready — now load the song (🎵 Load song) and it goes in automatically.`; status(m); toast(m, true); if ((navigator as any).userActivation?.isActive) songInput.click(); return; }
  await applyTemplate(tpl, files);
}
/** v0.22: checklist of every toggle group and item (all on by default); null = cancelled. */
function askToggles(tpl: LiveTemplate): Promise<LiveTemplate | null> {
  const { groups, items } = toggleList(tpl);
  const d = document.createElement("dialog"); d.id = "toggles-dlg"; d.style.maxWidth = "560px";
  const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
  d.innerHTML = `<h3 style="margin:0 0 6px">Template toggles</h3><p style="margin:0 0 8px;opacity:.75">Everything is on. Untick a group or open it to switch single items off.</p>
    <div class="tg-list" style="max-height:60vh;overflow:auto">${groups.map((g) => { const its = items.filter((i) => i.group === g.key);
      return `<details><summary><label><input type="checkbox" data-g="${esc(g.key)}" ${g.enabled ? "checked" : ""}> ${esc(g.label)}${its.length ? ` <small>(${its.length})</small>` : ""}</label></summary>
      <div style="padding-left:22px">${its.map((i) => `<label style="display:block"><input type="checkbox" data-i="${esc(i.key)}" ${i.enabled ? "checked" : ""}> ${esc(i.label)}</label>`).join("")}</div></details>`; }).join("")}</div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px"><button data-a="all">All on</button><button data-a="cancel">Cancel</button><button data-a="ok">Import</button></div>`;
  document.body.appendChild(d);
  return new Promise((res) => {
    const done = (v: LiveTemplate | null) => { d.close(); d.remove(); res(v); };
    d.addEventListener("cancel", () => done(null));
    d.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).dataset?.a; if (!a) return;
      if (a === "all") { d.querySelectorAll<HTMLInputElement>("input[type=checkbox]").forEach((c) => (c.checked = true)); return; }
      if (a === "cancel") return done(null);
      const off = new Set<string>(), on = new Set<string>();
      d.querySelectorAll<HTMLInputElement>("input[data-g]").forEach((c) => (c.checked ? on : off).add(c.dataset.g!));
      d.querySelectorAll<HTMLInputElement>("input[data-i]").forEach((c) => (c.checked ? on : off).add(c.dataset.i!));
      done(applyToggles(tpl, off, on));
    });
    d.showModal();
  });
}
async function applyTemplate(tpl: LiveTemplate, files: File[]) {
  if (hasToggles(tpl)) { const t2 = await askToggles(tpl); if (!t2) { status("Import cancelled."); return; } tpl = t2; }
  let warn = songWarnings(tpl, songKey, songDur());
  // With an envelope in the template, auto-align handles different renders; only warn on a name mismatch.
  if (tpl.align) warn = warn.filter((w) => !w.startsWith("Song length"));
  // Auto-match: if the song's fingerprint matches, the file name doesn't matter.
  if (tpl.align?.env && warn.length) { const se = songEnv(); if (se && findShift(envFromB64(tpl.align.env), se).score >= 0.5) warn = []; }
  if (warn.length && !confirm(warn.join("\n") + "\n\nImport anyway?")) { status("Import cancelled."); return; }
  if (recording) stopRec();
  remember(files);
  const byName = new Map(looseCards);
  // Picture slots that name their picture (bundled presets ship those pictures): add them and point the slots at them.
  const named = tpl.slots.filter((s) => (s.type ?? "picture") === "picture" && s.picName);
  if (named.length) {
    const fileBy = new Map(files.filter((f) => isImage(f) || isVideo(f)).map((f) => [f.name.toLowerCase(), f] as const));
    const has = new Set(pics.map((p) => (p.name ?? "").toLowerCase()));
    const add = [...new Set(named.map((s) => s.picName!.toLowerCase()))].filter((n) => !has.has(n)).map((n) => fileBy.get(n)).filter(Boolean) as File[];
    if (add.length) { kitLoading = true; try { await addFiles(add); } finally { kitLoading = false; } }
    const idx = new Map(pics.map((p, i) => [(p.name ?? "").toLowerCase(), i] as const));
    tpl = { ...tpl, slots: tpl.slots.map((s) => (s.picName && idx.has(s.picName.toLowerCase()) ? { ...s, pic: idx.get(s.picName.toLowerCase())! } : s)) };
  }
  const tk = templateToTake(tpl, { song: songKey, name: `${tpl.take?.name || "Template"} (imported)`, picCount: pics.length, base: lookNow() });
  { const tp = tpl as LiveTemplate & { lyricPulse?: PulseSetting }; if (tp.lyricPulse && typeof tp.lyricPulse.on === "boolean") setPulse(tp.lyricPulse);
    const fxAt = new Map((tpl.slots as any[]).filter((sl) => sl.type === "lyric" && sl.fx).map((sl) => [Math.round(sl.start * 1000), String(sl.fx)] as const));
    if (fxAt.size) for (const l of tk.lyrics ?? []) { const fx = fxAt.get(Math.round(l.start * 1000)); if (fx) l.fx = fx; } }
  let found = 0, v916 = 0; const missing: string[] = [];
  for (const l of tk.lyrics ?? []) {
    const f = byName.get(cardKey(l.card));
    if (f) { try { await putCard(f.name, f, true); found++; } catch { missing.push(l.card); } }
    else { const b = await loadCard(songKey, cardKey(l.card)); if (b) { try { await putCard(l.card, b, false); found++; } catch { missing.push(l.card); } } else if (lyricTex.has(cardKey(l.card))) found++; else missing.push(l.card); }
    const g = byName.get(card916(l.card)); if (g) { try { await putCard(g.name, g, true); v916++; } catch { /* skip */ } }
    else if (!lyricTex.has(card916(l.card))) { const b = await loadCard(songKey, card916(l.card)); if (b) { try { await putCard(card916(l.card), b, false); v916++; } catch { /* skip */ } } }
  }
  const al = autoAlign(tk, true);
  const alMsg = !tk.align ? "" : !al ? "" : al.score < 0.2 ? " Auto-align: couldn't match this song confidently — use the Lyrics offset buttons." : ` Auto-aligned ${al.shift >= 0 ? "+" : ""}${al.shift.toFixed(2)} s (match ${(al.score * 100).toFixed(0)}%).`;
  // A fresh import replaces earlier imports of the same template (old times / old versions).
  const stale = takes.filter((t) => t.name === tk.name || (t.lyrics?.length && t.name.endsWith("(imported)")));
  if (stale.length) { takes = takes.filter((t) => !stale.includes(t)); if (take && stale.includes(take)) take = null; }
  takes.push(tk); saveTakes(songKey, takes); renderTakes();
  selectTake(takes.length - 1); renderTakes(); showLyricLock(); tl.invalidate();
  const nl = tk.lyrics?.length ?? 0, open = tpl.slots.length - nl;
  status(`Imported "${tk.name}": ${nl} locked lyric cards${v916 ? ` (+${v916} vertical)` : ""}, ${open} open slots, ${tpl.looks.length} looks.` + (missing.length ? ` ${missing.length} card picture(s) not picked — they show as black.` : "") + (warn.length ? " (song mismatch accepted)" : "") + alMsg);
  (window as any).__lastImport = { lyrics: nl, cards: found, cards916: v916, missing, warnings: warn };
  if (missing.length && nl) {
    await presetsReady;
    const pr = presetList.find((p) => p.name.toLowerCase() === tpl.song.name.toLowerCase());
    if (pr) {
      status(`Fetching the ${missing.length} missing cards from the "${pr.name}" preset…`);
      const fails: string[] = [], got: File[] = [];
      await Promise.all(pr.cards.map(async (u) => { try { const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} for ${decodeURIComponent(u.split("/").pop()!)}`); got.push(new File([await r.blob()], decodeURIComponent(u.split("/").pop()!), { type: "image/png" })); } catch (e) { fails.push((e as Error).message); } }));
      if (fails.length) toast(`Preset "${pr.name}": ${fails.length} card files failed to download (${fails[0]}).`);
      if (got.length) { cardsFor = tk; await addCards(got); cardsFor = null; return; }
    }
    askForCards(tk, missing);
  }
}
/** File names (lower-case, any folder) of the current take's lyric cards, 16:9 and 9:16. */
function lyricCardNames(): Set<string> { const s = new Set<string>(); for (const l of take?.lyrics ?? []) { s.add(cardKey(l.card)); s.add(card916(l.card)); } return s; }
/** Pictures that are really lyric cards (added before this fix): move them to the lyric lane. */
async function rescueCardPictures() {
  const names = lyricCardNames(); if (!names.size) return;
  const bad = pics.filter((p) => p.name && names.has(cardKey(p.name)));
  if (!bad.length) return;
  for (const p of bad) { try { const b = await (await fetch(p.url)).blob(); await putCard(p.name!, b, true); } catch { /* skip */ } removePic(p); }
  const left = (take?.lyrics ?? []).filter((l) => !lyricTex.has(cardKey(l.card))).length;
  status(`Moved ${bad.length} lyric card${bad.length === 1 ? "" : "s"} out of Pictures onto the LYRICS lane.` + (left ? ` ${left} still missing.` : " All cards in place ✓"));
  tl.invalidate();
}
/** Cards missing after import: offer a folder picker right away (needs a click, so it's a dialog button). */
let cardsFor: Take | null = null;
function askForCards(tk: Take, missing: string[]) {
  // Never pop up by itself on page load — only right after the user picked/dropped something.
  if (!(navigator as any).userActivation?.hasBeenActive) { status(`${missing.length} lyric card picture(s) missing — choose 🎁 Presets (next to Load song) and pick this song.`); return; }
  cardsFor = tk;
  const n = tk.lyrics?.length ?? 0;
  $("cards-title").textContent = missing.length === n ? "Now pick the cards folder" : `${missing.length} cards still missing`;
  $("cards-msg").textContent = `The template loaded (${n} lyric cards), but ${missing.length} card picture${missing.length === 1 ? "" : "s"} weren't picked (e.g. ${cardKey(missing[0]!)}). Pick the "cards" folder from the preset (any folder that has them works), or the preset zip.`;
  const d = $<HTMLDialogElement>("cards-dlg"); if (!d.open) d.showModal();
}
async function addCards(raw: File[]) {
  let files: File[]; try { files = await expandFiles(raw); } catch (e) { status("Couldn't open that zip: " + (e as Error).message); toast("Couldn't open that zip: " + (e as Error).message); return; }
  remember(files);
  const tpl = files.find((f) => f.name.toLowerCase().endsWith(TEMPLATE_EXT));
  if (tpl && !(cardsFor ?? take)?.lyrics?.length) return importTemplateFiles(files);
  const tk = cardsFor ?? take;
  const nImg = files.filter(isImage).length;
  if (!tk?.lyrics?.length) { const m = `Kept ${nImg} card picture${nImg === 1 ? "" : "s"} — they go onto the LYRICS lane when you load the template.`; status(m); toast(m, true); return; }
  if (!nImg) { toast(`No pictures found in what you picked (${files.length} file${files.length === 1 ? "" : "s"}). Pick the preset's "cards" folder or the preset .zip.`); return; }
  const byName = new Map(looseCards);
  let found = 0, v916 = 0; const missing: string[] = [];
  for (const l of tk.lyrics) {
    const f = byName.get(cardKey(l.card));
    if (f) { try { await putCard(f.name, f, true); found++; } catch { missing.push(l.card); } } else if (!lyricTex.has(cardKey(l.card))) missing.push(l.card);
    const g = byName.get(card916(l.card)); if (g) { try { await putCard(g.name, g, true); v916++; } catch { /* skip */ } }
  }
  const li = (window as any).__lastImport; if (li) { li.cards = tk.lyrics.length - missing.length; li.missing = missing; li.cards916 = (li.cards916 || 0) + v916; }
  toast(`Loaded ${found} lyric card${found === 1 ? "" : "s"}.` + (missing.length ? ` ${missing.length} still missing (e.g. ${cardKey(missing[0]!)}).` : " All cards in place ✓"), !missing.length);
  status(`Loaded ${found} lyric card${found === 1 ? "" : "s"}${v916 ? ` (+${v916} vertical)` : ""}.` + (missing.length ? ` ${missing.length} still missing.` : " All cards in place ✓"));
  tl.invalidate();
  if (missing.length) askForCards(tk, missing); else { $<HTMLDialogElement>("cards-dlg").close(); cardsFor = null; }
}
const cardsDir = $<HTMLInputElement>("cardsdir"), cardsFiles = $<HTMLInputElement>("cardsfiles");
// The inputs live outside the dialog (Safari/Chrome on macOS can drop change events from inputs inside a modal), are reset
// before every click (picking the same folder twice still fires), and listen on both change + input.
function pick(inp: HTMLInputElement) { inp.value = ""; inp.click(); }
$("cards-folder").onclick = () => pick(cardsDir);
$("cards-files").onclick = () => pick(cardsFiles);
$("cards-skip").onclick = () => { $<HTMLDialogElement>("cards-dlg").close(); cardsFor = null; };
for (const inp of [cardsDir, cardsFiles]) {
  let last: FileList | null = null;
  const go = () => {
    const fl = inp.files; if (!fl?.length || fl === last) return; last = fl;
    const list = [...fl]; (window as any).__pickLog = { n: list.length, names: list.slice(0, 5).map((f) => f.name) };
    toast(`Reading ${list.length} file${list.length === 1 ? "" : "s"}…`, true);
    addCards(list).catch((e) => toast("Couldn't load the cards: " + ((e as Error)?.message || e)));
  };
  inp.addEventListener("change", go); inp.addEventListener("input", go);
}
(window as any).__addCards = addCards;
const tplInput = $<HTMLInputElement>("tplfile");
$("import-tpl").onclick = () => { audio.unlock(); pick(tplInput); };
tplInput.onchange = () => { if (tplInput.files?.length) importTemplateFiles([...tplInput.files]).catch((e) => toast("Import failed: " + ((e as Error)?.message || e))); };
// ---- Bundled / folder presets: template + cards straight from the dev server, no pickers ----
interface PresetInfo { id: string; name: string; kind?: "template" | "kit"; source: string; template: string; cards: string[] }
let presetList: PresetInfo[] = [];
async function loadPresetList() {
  for (const u of ["/__presets", "/presets/index.json"]) {
    try { const r = await fetch(u, { cache: "no-store" }); if (!r.ok) continue; const j = await r.json(); if (Array.isArray(j) && j.length) { presetList = j; break; } } catch { /* next */ }
  }
  const sel = $<HTMLSelectElement>("preset-sel");
  sel.innerHTML = `<option value="">🎁 Presets…</option>` + presetList.map((p, i) => `<option value="${i}">${p.kind === "kit" ? "🖼 " : ""}${p.name}${p.kind === "kit" ? " (picture kit, any song)" : ""}${p.source === "bundled" ? "" : " (folder)"}</option>`).join("") + `<option value="refresh">↻ Refresh list</option>`;
}
async function loadPreset(p: PresetInfo) {
  toast(`Loading preset "${p.name}"…`, true); status(`Loading preset "${p.name}"…`);
  const get = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} for ${decodeURIComponent(u.split("/").pop()!)}`); return new File([await r.blob()], decodeURIComponent(u.split("/").pop()!), { type: r.headers.get("content-type") || "" }); };
  if (p.kind === "kit") {
    const fails: string[] = [];
    const imgs = (await Promise.all(p.cards.map((u) => get(u).catch((e) => { fails.push((e as Error).message); return null; })))).filter(Boolean) as File[];
    kitLoading = true; try { await addFiles(imgs); } finally { kitLoading = false; }
    const m = `Loaded the "${p.name}" kit: ${imgs.length} pictures added — they cycle on the beats of whatever song is loaded.` + (fails.length ? ` ${fails.length} failed (${fails[0]}).` : "");
    status(m); toast(m, !fails.length); return;
  }
  const files: File[] = [await get(p.template)];
  const fails: string[] = [];
  const cards = await Promise.all(p.cards.map((u) => get(u).catch((e) => { fails.push((e as Error).message); return null; })));
  for (const c of cards) if (c) files.push(c);
  (window as any).__presetFetch = { ok: files.length - 1, failed: fails.length };
  await importTemplateFiles(files);
  if (fails.length) { const m = `Preset "${p.name}": ${fails.length} of ${p.cards.length} card files failed to download (${fails[0]}). Stop the old server (Ctrl+C), run the update command again, then Cmd+Shift+R.`; toast(m); status(m); }
}
const presetSel = $<HTMLSelectElement>("preset-sel");
presetSel.onchange = () => {
  const v = presetSel.value; presetSel.value = ""; audio.unlock();
  if (v === "refresh") { void loadPresetList().then(() => toast(`${presetList.length} preset(s) found.`, true)); return; }
  const p = presetList[+v]; if (v === "" || !p) return;
  loadPreset(p).catch((e) => { const m = `Couldn't load preset "${p.name}": ${(e as Error)?.message || e}`; status(m); toast(m); });
};
let presetsReady: Promise<void> = loadPresetList();
{ const v = document.createElement("div"); v.id = "app-version"; v.textContent = "v" + __APP_VERSION__; v.title = "redactedLive v" + __APP_VERSION__ + " — pictures change on the beat"; document.body.appendChild(v); }
(window as any).__loadPreset = (name: string) => { const p = presetList.find((x) => x.name === name); return p ? loadPreset(p) : Promise.reject(new Error("no preset " + name)); };
(window as any).__importTemplate = (f: File[]) => importTemplateFiles(f);
// ---- Lock / unlock + editing lyric cards ----
function showLyricLock() {
  const b = $<HTMLButtonElement>("lyric-lock"), has = !!take?.lyrics?.length;
  b.hidden = !has; $("lyr-tools").hidden = !has; if (!has) return;
  const sh = take!.lyricShift ?? 0; $("lyr-off").textContent = `Lyrics ${sh >= 0 ? "+" : "−"}${Math.abs(sh).toFixed(3)} s`;
  $<HTMLButtonElement>("lyr-auto").disabled = !take!.align;
  $("lyr-auto").title = take!.align ? "Line the lyric cards up with the vocals of the loaded song" : "This template has no song fingerprint (re-export it, or nudge by hand)";
  const lk = take!.lyricsLocked !== false;
  b.textContent = lk ? "🔒 Lyrics locked" : "🔓 Lyrics unlocked"; b.classList.toggle("on", !lk);
  b.title = lk ? "Lyric cards can't be moved or deleted. Click to unlock." : "You can drag or delete lyric cards now. Click to lock.";
}
$("lyric-lock").onclick = () => { if (!take?.lyrics?.length) return; const lk = take.lyricsLocked !== false; editTake(() => { take!.lyricsLocked = !lk; }); if (!lk) tl.selLyric = null; showLyricLock(); };
function deleteLyric() { const l = tl.selLyric; if (!l || !take?.lyrics || take.lyricsLocked !== false) return; editTake(() => { take!.lyrics = take!.lyrics!.filter((x) => x.id !== l.id); }); tl.selLyric = null; tl.invalidate(); }
let lyrDragSnap: string | null = null;
tl.onLyricDrag = (l, start, done) => {
  if (!take?.lyrics || take.lyricsLocked !== false) return;
  if (lyrDragSnap === null) lyrDragSnap = snapTake();
  const len = l.end - l.start; l.start = Math.max(0, start); l.end = l.start + len; take.lyrics.sort((a, b) => a.start - b.start);
  if (done) { const sn = lyrDragSnap; lyrDragSnap = null; if (sn !== snapTake()) editTake(() => {}, sn); } else tl.invalidate();
  if (audio.el?.paused) seekTo(l.start);
};
showLyricLock();

// ---- Lyrics offset: nudge the whole lyric lane ----
function nudgeLyrics(dt: number) { if (!take?.lyrics?.length) return; editTake(() => shiftLyrics(take!, dt)); status(`Lyrics offset ${(take.lyricShift ?? 0) >= 0 ? "+" : ""}${(take.lyricShift ?? 0).toFixed(3)} s`); }
$("lyr-m1f").onclick = () => nudgeLyrics(-1 / exportFps);
$("lyr-m10").onclick = () => nudgeLyrics(-0.01);
$("lyr-p10").onclick = () => nudgeLyrics(0.01);
$("lyr-p1f").onclick = () => nudgeLyrics(1 / exportFps);
$("lyr-auto").onclick = () => {
  if (!take?.lyrics?.length) return;
  let r: ReturnType<typeof autoAlign> = null; const tk = take;
  editTake(() => { r = autoAlign(tk, false); });
  const rr = r as { shift: number; score: number } | null;
  status(!rr ? "No song fingerprint in this template — nudge by hand." : rr.score < 0.2 ? `Couldn't match confidently (${(rr.score * 100).toFixed(0)}%) — nudge by hand.` : `Auto-aligned: lyrics ${rr.shift >= 0 ? "+" : ""}${rr.shift.toFixed(2)} s (match ${(rr.score * 100).toFixed(0)}%)`);
};
let laneSnap: string | null = null, laneDt = 0;
tl.onLaneDrag = (dt, done) => {
  if (!take?.lyrics?.length) return;
  if (laneSnap === null) { laneSnap = snapTake(); laneDt = 0; }
  const step = Math.round((dt - laneDt) * 1000) / 1000; if (step) { shiftLyrics(take, step); laneDt += step; }
  tl.invalidate(); showLyricLock();
  if (done) { const sn = laneSnap; laneSnap = null; if (Math.abs(laneDt) > 1e-6) editTake(() => {}, sn); }
};
(window as any).__nudgeLyrics = nudgeLyrics;
(window as any).__cardState = () => ({ tex: lyricTex.size, loose: looseCards.size, missing: (take?.lyrics ?? []).filter((l) => !lyricTex.has(cardKey(l.card))).length, lyrics: take?.lyrics?.length ?? 0, pics: pics.length, picNames: pics.map((p) => p.name || p.def || ""), dlg: $<HTMLDialogElement>("cards-dlg").open, presets: presetList.map((p) => p.name) });
{ // 💓 Lyric Pulse switch + strength
  const sb = document.getElementById("story-btn")!;
  const wrap = document.createElement("span"); wrap.className = "lp-wrap";
  wrap.innerHTML = '<button id="lp-btn" class="ghost" type="button" title="Lyric cards breathe on each kick drum (soft swell, never a flash, at most 2.5 per second). Works in Story (clean) too.">💓 Lyric Pulse</button><input id="lp-str" type="range" min="0" max="100" title="Lyric Pulse strength">';
  sb.parentElement?.insertBefore(wrap, sb.nextSibling);
  document.getElementById("lp-btn")!.onclick = () => setPulse({ on: !lyricPulse.on });
  (document.getElementById("lp-str") as HTMLInputElement).oninput = (e) => setPulse({ strength: +(e.target as HTMLInputElement).value / 100 });
  setPulse({});
}
{ // ✦ Lyric FX: Ctrl/Cmd-click lyric cards or titles on the LYRICS lane, pick a look, Apply.
  // The look runs on those cards only; the picture underneath keeps the board's look.
  const box = document.createElement("span"); box.id = "lfx"; box.className = "lfx";
  box.innerHTML = '<span id="lfx-n" class="dim small">Ctrl/⌘-click lyrics to pick</span><select id="lfx-sel" title="Look for the selected lyric cards"></select><button id="lfx-apply" class="ghost" type="button">✦ Apply to lyrics</button><button id="lfx-clear" class="ghost" type="button" title="Selected lyrics go back to plain">Clear</button>';
  const lt = document.getElementById("lyr-tools"); lt?.parentElement?.insertBefore(box, lt.nextSibling);
  const sel = document.getElementById("lfx-sel") as HTMLSelectElement;
  sel.innerHTML = PRESETS.filter((p) => !p.clean).map((p) => `<option value="${p.id}">${p.name}</option>`).join("");
  const n = document.getElementById("lfx-n")!;
  const show = () => { const k = tl.multi.size; n.textContent = k ? `${k} lyric${k > 1 ? "s" : ""} selected` : "Ctrl/⌘-click lyrics to pick"; box.hidden = !take?.lyrics?.length; };
  tl.onMulti = show;
  const applyFx = (fx: string | undefined) => {
    if (!take?.lyrics?.length || !tl.multi.size) { status("Ctrl/⌘-click one or more lyric cards on the LYRICS lane first."); return; }
    const ids = new Set(tl.multi);
    editTake(() => { for (const l of take!.lyrics!) if (ids.has(l.id)) { if (fx) l.fx = fx; else delete l.fx; } });
    tl.invalidate(); status(fx ? `${PRESETS.find((p) => p.id === fx)?.name} on ${ids.size} lyric card(s); the background keeps its own look.` : `Cleared the look on ${ids.size} lyric card(s).`);
  };
  document.getElementById("lfx-apply")!.onclick = () => applyFx(sel.value);
  document.getElementById("lfx-clear")!.onclick = () => applyFx(undefined);
  setInterval(show, 1000); show();
  (window as any).__lyricFx = { select: (ids: number[]) => { tl.multi = new Set(ids); show(); tl.invalidate(); }, apply: applyFx };
}
// Test hook: render one exact frame (same path as export) and return mean brightness of the lower lyric band.
(window as any).__lyricPulse.probe = async (t: number) => {
  if (!analysis) return null;
  await renderOffline(t, 1 / 30);
  const y0 = Math.floor(H * 0.15), h = Math.floor(H * 0.4), px = new Uint8Array(W * h * 4);
  gl.readPixels(0, y0, W, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i]! + px[i + 1]! + px[i + 2]!;
  return +(s / (px.length / 4) / 3).toFixed(3);
};

// ---- REDACTED Glitch (v0.24): Edge Spark + bars + hidden word + shared palette ----
const EG_KEY = "redactedlive.edgeGlitch";
const eg = new EdgeGlitch(gl, (() => { try { return { ...EDGE_GLITCH_DEFAULT, ...JSON.parse(localStorage.getItem(EG_KEY) || "{}") }; } catch { return { ...EDGE_GLITCH_DEFAULT }; } })());
const EG_RANGES = ["strength", "gap", "length", "density", "tears", "slivers", "reshuffle", "grad", "srcMix", "cycleRate", "amount", "barCount", "barLen", "rgbOffset", "flicker", "hiddenStrength"] as const;
function egPaletteOptions() {
  const sel = $<HTMLSelectElement>("eg-palette"); sel.innerHTML = "";
  const add = (v: string, l: string) => { const o = document.createElement("option"); o.value = v; o.textContent = l; sel.appendChild(o); };
  for (const p of PALETTE_PRESETS) add(p.id, p.name);
  for (const p of loadPalettes()) add(p.id, "★ " + p.name);
  add("auto", "Auto (from the picture)"); add("custom", "Custom (swatches)");
  sel.value = eg.st.palette;
}
function egShownColors() { return eg.st.palette === "custom" ? eg.st.custom : eg.st.palette === "auto" ? (eg.auto ?? PALETTE_PRESETS[0]!.colors) : findPalette(eg.st.palette)?.colors ?? PALETTE_PRESETS[0]!.colors; }
function syncEgUi() {
  $<HTMLInputElement>("eg-on").checked = eg.st.on;
  for (const k of EG_RANGES) $<HTMLInputElement>("eg-" + k).value = String(eg.st[k]);
  $<HTMLSelectElement>("eg-cycle").value = eg.st.cycle; $("eg-rate-row").style.display = eg.st.cycle === "time" ? "" : "none";
  $<HTMLInputElement>("eg-beatSync").checked = eg.st.beatSync;
  $<HTMLInputElement>("eg-anywhere").checked = eg.st.anywhere;
  $<HTMLInputElement>("eg-reveal").checked = eg.st.reveal;
  egPaletteOptions();
  const c = egShownColors(); for (let i = 0; i < 4; i++) $<HTMLInputElement>("eg-c" + i).value = c[i % c.length]!;
}
function setEg(p: Partial<EdgeGlitchState>) { eg.st = { ...eg.st, ...p }; localStorage.setItem(EG_KEY, JSON.stringify(eg.st)); syncEgUi(); }
const egCustom = (colors: string[]) => setEg({ palette: "custom", custom: colors.slice(0, 6) });
$("eg-on").onchange = (e) => setEg({ on: (e.target as HTMLInputElement).checked });
for (const k of EG_RANGES) $("eg-" + k).oninput = (e) => setEg({ [k]: +(e.target as HTMLInputElement).value } as Partial<EdgeGlitchState>);
$("eg-beatSync").onchange = (e) => setEg({ beatSync: (e.target as HTMLInputElement).checked });
{
  const egPic = $<HTMLSelectElement>("eg-picOn");
  if (egPic) {
    const saved = localStorage.getItem("redactedlive.egPicOn") || "";
    egPic.value = isPicTrigger(saved) ? saved : "kick";
    egPic.onchange = () => {
      const v = egPic.value as PicTrigger;
      localStorage.setItem("redactedlive.egPicOn", v);
      // Keep picture cuts and glitch-on-hit aligned when user picks from either control.
      toast(`Glitch beat-sync listens for: ${PIC_TRIGGER_LABEL[v]}`, true);
    };
  }
}

$("eg-anywhere").onchange = (e) => setEg({ anywhere: (e.target as HTMLInputElement).checked });
$("eg-reveal").onchange = (e) => setEg({ reveal: (e.target as HTMLInputElement).checked });
$("eg-signature").onclick = () => { setEg({ ...REDACTED_GLITCH_SIGNATURE }); toast("Signature REDACTED Glitch", true); };
$("eg-palette").onchange = (e) => { const v = (e.target as HTMLSelectElement).value; setEg({ palette: v }); };
$("eg-cycle").onchange = (e) => setEg({ cycle: (e.target as HTMLSelectElement).value as EdgeGlitchState["cycle"] });
for (let i = 0; i < 4; i++) $("eg-c" + i).oninput = (e) => { const c = egShownColors().slice(0, 4); while (c.length < 4) c.push(c[c.length % Math.max(1, c.length)] ?? "#ffffff"); c[i] = (e.target as HTMLInputElement).value; egCustom(c); };
$("eg-file").onclick = () => $<HTMLInputElement>("eg-file-in").click();
$("eg-file-in").onchange = async (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) egCustom(await paletteFromFile(f, 4)); };
$("eg-drop").addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); });
$("eg-drop").addEventListener("drop", async (e) => { e.preventDefault(); e.stopPropagation(); const f = e.dataTransfer?.files?.[0]; if (f && f.type.startsWith("image/")) { egCustom(await paletteFromFile(f, 4)); toast("Palette taken from " + f.name, true); } });
let egPicking = 0;
$("eg-pick").onclick = () => { egPicking = 1; toast("Eyedropper: click the frame (up to 4 colours, Esc to stop)", true); canvas.style.cursor = "crosshair"; };
canvas.addEventListener("click", (e) => {
  if (!egPicking) return; e.stopPropagation(); e.preventDefault();
  const r = canvas.getBoundingClientRect(), x = Math.round(((e.clientX - r.left) / r.width) * W), y = Math.round((1 - (e.clientY - r.top) / r.height) * H);
  const buf = new Uint8Array(5 * 5 * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(Math.max(0, x - 2), Math.max(0, y - 2), 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const c = egPicking === 1 ? [] : egShownColors().slice(0, egPicking - 1);
  c.push(pickColor(buf, 5, 5, 2, 2, 2)); egCustom(c);
  egPicking = egPicking >= 4 ? 0 : egPicking + 1; if (!egPicking) canvas.style.cursor = "";
}, true);
addEventListener("keydown", (e) => { if (e.key === "Escape" && egPicking) { egPicking = 0; canvas.style.cursor = ""; } });
$("eg-save").onclick = () => { const n = prompt("Name this palette")?.trim(); if (!n) return; const p = savePalette(n, egShownColors()); setEg({ palette: p.id }); };
$("eg-del").onclick = () => { const p = loadPalettes().find((x) => x.id === eg.st.palette); if (!p) { toast("Pick a saved (★) palette to delete", true); return; } deletePalette(p.name); setEg({ palette: "edge" }); };
syncEgUi();
(window as any).__edgeGlitch = { set: (p: Partial<EdgeGlitchState>) => setEg(p), get: () => ({ ...eg.st, mask: eg.maskSource, auto: eg.auto }) };
