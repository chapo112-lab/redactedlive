import { COVER, STATIC } from "./shaders";
import { AudioEngine } from "./audio";
import { fitCard } from "./fitcard";
import { wordShapes } from "./wordshapes";
import { analyzeSong, HitCursor, BANDS, featAt, type Band, type HitMap, type Analysis } from "./hits";
import { reseed, rand } from "./rng";
import { compile, target, freeTargets, pass, draw, tex, type Target } from "./gl";
import { PRESETS, ICONS, STARRED, type FrameIn } from "./presets";
import { Bloom, loadPacks, type Tone } from "./bloom";
import { FrameTimer } from "./perf";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("gl");
const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance", preserveDrawingBuffer: true })!;
if (!gl) document.body.innerHTML = "<p style='padding:20px'>This browser has no WebGL2. Try Chrome.</p>";

const progCover = compile(gl, COVER), progStatic = compile(gl, STATIC);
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
  const aw = Math.max(10, r.width - pad * 2), ah = Math.max(10, r.height - pad * 2);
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
/** User pictures, refit to the Grok Bot Static card at load time (cached per picture). */
function userSprites(onlyMine = false) {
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
fitPhone();
resize();
fw.resize(W, H);

// ---------- Pictures (preloaded onto the GPU), hold 1–2 ----------
type Pic = { t: WebGLTexture; w: number; h: number; url: string; def?: string };
const pics: Pic[] = [];
let cur: Pic | null = null;
let held: Pic[] = [];
async function makePic(src: Blob | HTMLCanvasElement, url: string): Promise<Pic> {
  const bmp = src instanceof Blob ? await createImageBitmap(src) : src;
  const max = 2048, k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  let up: TexImageSource = bmp;
  if (k < 1) { const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height); up = c; }
  const t = tex(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, up);
  return { t, w: (up as HTMLCanvasElement).width, h: (up as HTMLCanvasElement).height, url };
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
async function addFiles(files: FileList | File[]) {
  const list = [...files];
  const imgs = list.filter(isImage), songs = list.filter((f) => isAudio(f) && !isImage(f));
  for (const f of imgs) { try { pics.push(await makePic(f, URL.createObjectURL(f))); } catch { /* unreadable image */ } }
  if (!cur && pics.length) cur = pics[0]!;
  if (songs[0]) await startFile(songs[0]);
  refreshSprites();
  renderThumbs();
}
/** Pictures in play: the held ones if any, else all. */
const pool = () => (held.length ? held : pics);
function renderThumbs() {
  $("drop-hint").style.display = pics.length || camOn || fwOn ? "none" : "";
  const box = $("thumbs"); box.innerHTML = "";
  pics.forEach((p, i) => {
    const d = document.createElement("div");
    d.className = "thumb" + (p === cur ? " cur" : "") + (held.includes(p) ? " held" : "");
    d.innerHTML = `<img src="${p.url}" title="Click: hold this one · ⌘/Shift-click: hold two" />${held.includes(p) ? '<span class="pin">📌</span>' : ""}<button class="x" title="Remove">✕</button>`;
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
}
function removePic(p: Pic) {
  const i = pics.indexOf(p); if (i < 0) return;
  if (p.def) { removedDefaults.add(p.def); saveRemoved(); }
  pics.splice(i, 1); held = held.filter((x) => x !== p);
  if (cur === p) cur = pics[Math.min(i, pics.length - 1)] ?? null;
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
  cur = list[((i + d) % list.length + list.length) % list.length]!; markThumbs();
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
async function startFile(f: File) {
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
let hitMap: HitMap | null = null, cursors: Record<Band, HitCursor> | null = null, analyzing = -1, randBand: Band = "kick", randLeft = 8;
const hitLog: { t: number; lag: number; band: string }[] = [];
const hitsBtn = $<HTMLButtonElement>("hits-on");
function showHits() {
  hitsBtn.innerHTML = analyzing >= 0 ? `Analyzing… ${Math.round(analyzing * 100)}%` : `Hits on: <b>${HIT_LABEL[hitMode]}</b>`;
  hitsBtn.classList.toggle("busy", analyzing >= 0);
  hitsBtn.title = hitMap ? `Found ${BANDS.map((b) => `${hitMap![b].length} ${b}`).join(", ")}. Click to change.` : "Load a song to separate kick / snare / cymbal / guitar";
}
hitsBtn.onclick = () => { hitMode = HIT_MODES[(HIT_MODES.indexOf(hitMode) + 1) % HIT_MODES.length]!; localStorage.setItem("redactedlive.hits", hitMode); showHits(); };
showHits();
async function analyze(f: File) {
  hitMap = null; cursors = null; analysis = null; analyzing = 0; showHits();
  try {
    const an = await analyzeSong(f, (p) => { analyzing = p; showHits(); });
    analysis = an; const m = an.hits; hitMap = m; onAnalysis(an); cursors = Object.fromEntries(BANDS.map((b) => [b, new HitCursor(m[b])])) as Record<Band, HitCursor>;
  } catch (e) { console.warn("analysis failed", e); }
  analyzing = -1; showHits();
}
/** Song-clock hit for the current mode, or null when there's no analysis (mic / still analyzing). */
function songHit(): boolean | null {
  const el = audio.el;
  if (!hitMap || !cursors || !el) return null;
  if (el !== seekHooked) { seekHooked = el; el.addEventListener("seeked", () => { if (cursors) for (const b of BANDS) cursors[b].reset(el.currentTime); }); }
  const t = el.currentTime, on: Partial<Record<Band, number[]>> = {};
  for (const b of BANDS) { const h = cursors[b].step(t); if (h.length) on[b] = h; }
  if (on.cymbal && !el.paused) trackHi = true;
  const crossed = BANDS.filter((b) => on[b] !== undefined);
  if (el.paused || !crossed.length) return false;
  let band: string | null = null;
  if (hitMode === "all") band = crossed.join("+");
  else if (hitMode === "random") { if (crossed.includes(randBand)) { band = randBand; if (--randLeft <= 0) { randBand = BANDS[Math.floor(rand() * 4)]!; randLeft = 8; } } }
  else if (crossed.includes(hitMode)) band = hitMode;
  if (!band) return false;
  for (const b of crossed.filter((b) => band!.split("+").includes(b))) for (const o of on[b]!) hitLog.push({ t: o, lag: +(t - o).toFixed(3), band: b }); if (hitLog.length > 4000) hitLog.shift();
  return true;
}
(window as any).__hits = () => ({ mode: hitMode, analyzing, map: hitMap, log: hitLog });
(window as any).__seekTo = (t: number) => { if (audio.el) { audio.el.currentTime = t; void audio.el.play(); } };
(window as any).__setHits = (m: HitMode) => { hitMode = m; showHits(); hitLog.length = 0; };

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
setInterval(() => { const f = readAudio(); latest = f; trackHi = false; const now = performance.now(); kickPeak = Math.max(kickPeak * 0.9, f.bassRaw); const sh = songHit(); if (sh ?? f.beat) { pendingBeat = true; beatAt = now; } if (f.hiHit || trackHi) { pendingHi = true; hiAt = now; } }, 8);

// ---------- Look state ----------
let frozen = false;
let mayhem = 0.45, beatCycle = true, beatsSinceSwap = 0, beatIndex = 0;
let staticAmt = 0.5, staticOn = false, crackle = 0, buzz = 0, sBurst = 0, hiS = 0;
let midS = 0, beatLen = 0.5, lastBeatMs = 0;
let hit = 0, burst = 0, burstFired = false, bassS = 0, energyS = 0, zoom = 1;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const swapEvery = (m: number) => (m < 0.2 ? 8 : m < 0.5 ? 4 : m < 0.8 ? 2 : 1);

// ---------- Frame loop ----------
const perf = new FrameTimer(240);
(window as any).__perf = perf;
const stats = { frameP95: 0, frameAvg: 0, kickPeak: 0, fireworks: false, mid: 0, frozen: false, held: 0, pics: 0, preset: PRESETS[presetIdx]!.id, crackles: 0, staticHi: 0, fps: 0, frames: 0, beats: 0, bass: 0, energy: 0, hit: 0, swaps: 0, bpm: 0, songTime: 0, songPaused: true };
(window as any).__live = stats;
let last = performance.now(), fpsT = last, fpsN = 0;
const t0 = performance.now();
function frame(nowMs: number) {
  requestAnimationFrame(frame);
  const tStart = performance.now();
  try { renderFrame(nowMs); } finally { perf.add(performance.now() - tStart); }
}
function renderFrame(nowMs: number) {
  const dt = Math.min(0.1, (nowMs - last) / 1000); last = nowMs;
  const songT = audio.el && analysis && !liveFeel ? audio.el.currentTime : -1;
  reseed(songT >= 0 ? Math.round(songT * 60) : stats.frames);
  fpsN++; if (nowMs - fpsT >= 500) { stats.fps = Math.round((fpsN * 1000) / (nowMs - fpsT)); fpsN = 0; fpsT = nowMs; $("fps").textContent = `${stats.fps} fps · ${perf.p95().toFixed(1)} ms`; stats.frameP95 = +perf.p95().toFixed(2); stats.frameAvg = +perf.avg().toFixed(2); }
  stats.frames++;
  const a = { ...latest, beat: pendingBeat, hiHit: pendingHi }; pendingBeat = false; pendingHi = false;
  const preset = PRESETS[presetIdx]!;
  bassS = lerp(bassS, a.bass, 0.35); energyS = lerp(energyS, a.energy, 0.25);
  if (a.beat) {
    hit = 1; beatIndex++;
    { const g = (nowMs - lastBeatMs) / 1000; if (g > 0.25 && g < 1.5) beatLen = beatLen * 0.7 + g * 0.3; lastBeatMs = nowMs; }
    if (preset.beatZoom) zoom = 1 + 0.015 + 0.04 * mayhem;
    stats.beats++; $("beatdot").classList.add("on"); setTimeout(() => $("beatdot").classList.remove("on"), 80);
    if (beatCycle && !camOn && !fwOn && pool().length > 1 && ++beatsSinceSwap >= swapEvery(mayhem)) { beatsSinceSwap = 0; step(1); stats.swaps++; }
  }
  hiS = lerp(hiS, a.hi, 0.3);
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
  if (fwOn && !frozen) {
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
  } else { const pic = cur ?? placeholderPic; if (!pic) return; srcTex = pic.t; sw = pic.w; sh = pic.h; }
  if (frozen) return;
  const time = songT >= 0 ? songT : (nowMs - t0) / 1000;
  gl.viewport(0, 0, W, H);
  pass(gl, progCover, srcTex, base, time);
  gl.uniform2f(progCover.u("u_res"), W, H); gl.uniform2f(progCover.u("u_img"), sw, sh); gl.uniform1f(progCover.u("u_zoom"), zoom);
  draw(gl);
  const f: FrameIn = { gl, W, H, time, dt, base, mayhem, beat: a.beat, beatIndex, hit, burst, burstFired, bass: bassS, energy: energyS, hi: Math.max(hiS, crackle), mid: midS };
  burstFired = false;
  const out = instances[presetIdx]!.render(f);
  // Buzzy static → screen
  const S = progStatic; pass(gl, S, out, null, time);
  gl.uniform1f(S.u("u_amt"), staticAmt * lerp(0.45, 1.25, mayhem));
  gl.uniform1f(S.u("u_hi"), Math.min(1, Math.max(crackle, hiS * 0.5)));
  gl.uniform1f(S.u("u_beat"), buzz); gl.uniform1f(S.u("u_bass"), bassS * bassS); gl.uniform1f(S.u("u_burst"), sBurst);
  draw(gl);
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
  if (v === "hide" && votes[id] === "hide" && PRESETS[presetIdx]!.id === id) {
    const next = PRESETS.findIndex((p) => votes[p.id] !== "hide"); if (next >= 0) setPreset(next);
  }
  renderBoard();
}
function renderBoard() {
  const board = $("board"); board.innerHTML = "";
  const tileFor = (p: (typeof PRESETS)[number], i: number) => {
    const hidden = votes[p.id] === "hide";
    const ic = ICONS[p.id] ?? { emoji: "✨", a: "#2b5cff", b: "#ff2bd6" };
    const t = document.createElement("div");
    t.className = "tile" + (STARRED.has(p.id) ? " starred" : "") + (i === presetIdx ? " on" : "") + (votes[p.id] === "keep" ? " kept" : "") + (hidden ? " hidden-tile" : "");
    t.id = "preset-" + p.id; t.title = p.blurb;
    t.style.setProperty("--a", ic.a); t.style.setProperty("--b", ic.b);
    t.innerHTML = `<div class="art"><span>${ic.emoji}</span></div><div class="name">${p.name}</div>
      <div class="votes"><button class="keep" title="Keep">👍</button><button class="hide" title="${hidden ? "Unhide" : "Hide"}">${hidden ? "↩" : "👎"}</button></div>`;
    t.addEventListener("click", () => setPreset(i));
    t.querySelector(".keep")!.addEventListener("click", (e) => { e.stopPropagation(); vote(p.id, "keep"); });
    t.querySelector(".hide")!.addEventListener("click", (e) => { e.stopPropagation(); vote(p.id, "hide"); });
    return t;
  };
  // Starred presets are pinned first, ahead of the Bloom template.
  PRESETS.forEach((p, i) => { if (STARRED.has(p.id) && (votes[p.id] !== "hide" || showHidden)) board.appendChild(tileFor(p, i)); });
  const fwTile = document.createElement("div");
  fwTile.className = "tile template" + (fwOn ? " on" : ""); fwTile.id = "tpl-fireworks";
  fwTile.title = "Pictures bloom toward you, place to place on the beat (with Electric Edge)";
  fwTile.style.setProperty("--a", "#1a0b3a"); fwTile.style.setProperty("--b", "#ff2bd6");
  fwTile.innerHTML = `<div class="art"><span>🌸</span></div><div class="name">Bloom${fwOn ? " · on" : ""}<small>template</small></div>`;
  fwTile.addEventListener("click", () => setFireworks(!fwOn));
  board.appendChild(fwTile);
  // Kept ones first, then the rest in list order.
  const order = PRESETS.map((p, i) => ({ p, i })).sort((x, y) => Number(votes[y.p.id] === "keep") - Number(votes[x.p.id] === "keep"));
  let hiddenCount = 0;
  for (const { p, i } of order) {
    const hidden = votes[p.id] === "hide"; if (hidden) hiddenCount++;
    if (STARRED.has(p.id) || (hidden && !showHidden)) continue;
    board.appendChild(tileFor(p, i));
  }
  const link = $("show-hidden");
  link.textContent = hiddenCount ? (showHidden ? "Hide the hidden ones" : `Show hidden (${hiddenCount})`) : "";
}
$("show-hidden").addEventListener("click", (e) => { e.preventDefault(); showHidden = !showHidden; renderBoard(); });
function setFireworks(on: boolean) {
  fwOn = on;
  if (on) { setPreset(PRESETS.findIndex((p) => p.id === "electric-edge")); refreshSprites(); }
  $("drop-hint").style.display = pics.length || camOn || fwOn ? "none" : "";
  const u = new URL(location.href); on ? u.searchParams.set("mode", "bloom") : u.searchParams.delete("mode"); history.replaceState(null, "", u);
  renderBoard();
}
(window as any).__setFireworks = setFireworks;
function setPreset(i: number) {
  presetIdx = ((i % PRESETS.length) + PRESETS.length) % PRESETS.length;
  $("brand-preset").textContent = PRESETS[presetIdx]!.name;
  const u = new URL(location.href); u.searchParams.set("preset", PRESETS[presetIdx]!.id); history.replaceState(null, "", u);
  renderBoard();
}
setPreset(presetIdx);
(window as any).__setPreset = (id: string) => setPreset(PRESETS.findIndex((p) => p.id === id));
(window as any).__presetIds = PRESETS.map((p) => p.id);

// ---------- Controls ----------
const flash = (id: string) => { const b = $(id); b.classList.add("flash"); setTimeout(() => b.classList.remove("flash"), 120); };
const actions: Record<string, () => void> = {
  prev: () => { step(-1); flash("pad-prev"); },
  next: () => { step(1); flash("pad-next"); },
  shuffle: () => { const l = pool(); if (l.length > 1) { let p = cur; while (p === cur) p = l[Math.floor(rand() * l.length)]!; cur = p; renderThumbs(); } flash("pad-shuffle"); },
  burst: () => { burst = 1; burstFired = true; if (PRESETS[presetIdx]!.beatZoom) zoom = 1.06; flash("pad-burst"); },
  cycle: () => { beatCycle = !beatCycle; $("pad-cycle").classList.toggle("on", beatCycle); },
  static: () => { staticOn = !staticOn; $("pad-static").classList.toggle("on", staticOn); },
  cam: () => void toggleCam(),
  full: () => { const s = $("stage"); document.fullscreenElement ? document.exitFullscreen() : s.requestFullscreen(); },
};
(window as any).__actions = actions;
$("pad-cycle").classList.toggle("on", beatCycle);
for (const k of Object.keys(actions)) $("pad-" + k).addEventListener("click", actions[k]!);
$("mic").onclick = startMic;
const songInput = $<HTMLInputElement>("audiofile");
$("load-song").onclick = () => { audio.unlock(); songInput.click(); };
songInput.onchange = () => { const f = songInput.files?.[0]; if (f) void startFile(f); songInput.value = ""; };
const imgInput = $<HTMLInputElement>("imgfile");
$("add-pics").onclick = () => imgInput.click();
$("clear-pics").onclick = clearPics;
$("restore-defaults").addEventListener("click", (e) => { e.preventDefault(); restoreDefaults(); });
void loadDefaults();
const toggleFreeze = () => { frozen = !frozen; $("freeze").classList.toggle("on", frozen); $("frozen").hidden = !frozen; };
$("freeze").onclick = toggleFreeze;
imgInput.onchange = () => { if (imgInput.files) void addFiles(imgInput.files); imgInput.value = ""; };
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
mh.oninput = () => { mayhem = +mh.value / 100; $("mayhem-val").textContent = mh.value; };
addEventListener("keydown", (e) => {
  const tg = e.target as HTMLInputElement;
  if (tg.tagName === "INPUT" && tg.type !== "range") return;
  const k = e.key.toLowerCase();
  if (e.shiftKey && /^Digit[1-9]$/.test(e.code)) { setPreset(+e.code.slice(5) - 1); return; }
  if (k === " ") { e.preventDefault(); actions.burst!(); }
  else if (k === "arrowright") actions.next!(); else if (k === "arrowleft") actions.prev!();
  else if (k === "s") actions.shuffle!(); else if (k === "c") actions.cycle!(); else if (k === "f") actions.full!();
  else if (k === "z") actions.static!(); else if (k === "v") actions.cam!(); else if (k === "p") setPreset(presetIdx + 1);
  else if (k === "k") togglePlay(); else if (k === "x") toggleFreeze(); else if (k === "l") songInput.click();
  else if (k === "m") startMic();
  else if (/^[1-9]$/.test(k)) { const p = pics[+k - 1]; if (p) holdClick(p, false); }
  else if (k === "arrowup" || k === "arrowdown") { mh.value = String(+mh.value + (k === "arrowup" ? 5 : -5)); mh.oninput!(new Event("input")); }
});
const stage = $("stage");
document.body.addEventListener("dragover", (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; stage.classList.add("drag"); });
document.body.addEventListener("dragleave", () => stage.classList.remove("drag"));
document.body.addEventListener("drop", (e) => { e.preventDefault(); stage.classList.remove("drag"); if (e.dataTransfer?.files?.length) void addFiles(e.dataTransfer.files); });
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
