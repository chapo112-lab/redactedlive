import { COVER, STATIC } from "./shaders";
import { AudioEngine } from "./audio";
import { compile, target, freeTargets, pass, draw, tex, type Target } from "./gl";
import { PRESETS, type FrameIn } from "./presets";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("gl");
const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" })!;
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
function resize() {
  const r = canvas.getBoundingClientRect();
  const scale = Math.min(devicePixelRatio || 1, 1920 / Math.max(1, r.width));
  const w = Math.max(2, Math.round(r.width * scale)), h = Math.max(2, Math.round(r.height * scale));
  if (w === W && h === H) return;
  W = canvas.width = w; H = canvas.height = h;
  freeTargets(gl, [base]); base = target(gl, W, H);
  for (const i of instances) i.resize(W, H);
}
new ResizeObserver(resize).observe(canvas);
resize();

// ---------- Pictures (preloaded onto the GPU) + live cam ----------
type Pic = { t: WebGLTexture; w: number; h: number; url: string };
const pics: Pic[] = [];
let cur = 0;
async function addPic(src: Blob | HTMLCanvasElement, url: string) {
  const bmp = src instanceof Blob ? await createImageBitmap(src) : src;
  const max = 2048, k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  let up: TexImageSource = bmp;
  if (k < 1) { const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height); up = c; }
  const t = tex(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, up);
  pics.push({ t, w: (up as HTMLCanvasElement).width, h: (up as HTMLCanvasElement).height, url });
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
const placeholderPic = addPic(placeholder(), "");
let usingPlaceholder = true;

const AUDIO_EXT = /\.(mp3|wav|wave|m4a|mp4|aac|flac|ogg|oga|opus|aif|aiff|caf|webm)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|heic)$/i;
const isAudio = (f: File) => f.type.startsWith("audio/") || AUDIO_EXT.test(f.name);
const isImage = (f: File) => f.type.startsWith("image/") || IMAGE_EXT.test(f.name);
async function addFiles(files: FileList | File[]) {
  const list = [...files];
  const imgs = list.filter(isImage), songs = list.filter((f) => isAudio(f) && !isImage(f));
  if (imgs.length && usingPlaceholder) { await placeholderPic; pics.length = 0; usingPlaceholder = false; cur = 0; }
  for (const f of imgs) { try { await addPic(f, URL.createObjectURL(f)); } catch { /* unreadable image */ } }
  if (songs[0]) await startFile(songs[0]);
  renderThumbs();
}
function renderThumbs() {
  $("img-count").textContent = usingPlaceholder ? "0" : String(pics.length);
  $("drop-hint").style.display = usingPlaceholder && !camOn ? "" : "none";
  const box = $("thumbs"); box.innerHTML = "";
  if (usingPlaceholder) return;
  pics.forEach((p, i) => {
    const im = document.createElement("img"); im.src = p.url; im.className = i === cur ? "cur" : "";
    im.onclick = () => go(i); box.appendChild(im);
  });
}
function go(i: number) { if (!pics.length) return; cur = ((i % pics.length) + pics.length) % pics.length; renderThumbs(); }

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
  try { status("🎤 " + (await audio.useMic())); $("mic").classList.add("on"); $("transport").hidden = true; }
  catch (e) { status("Mic blocked: " + (e as Error).message + ". Load a song instead."); }
}
async function startFile(f: File) {
  status("Loading " + f.name + "…");
  try {
    await audio.useFile(f);
    status("🎵 " + f.name); $("mic").classList.remove("on"); $("transport").hidden = false; syncTransport();
  } catch (e) {
    status(`Couldn't play ${f.name}: ${(e as Error).message || e}. Try mp3, wav or m4a.`);
  }
}
const seek = $<HTMLInputElement>("seek");
function syncTransport() {
  const el = audio.el; if (!el) return;
  $("play").textContent = el.paused ? "▶" : "⏸";
  if (!seeking && isFinite(el.duration)) seek.value = String((el.currentTime / el.duration) * 1000);
  $("time").textContent = `${fmt(el.currentTime)} / ${fmt(el.duration)}`;
}
let seeking = false;
seek.oninput = () => { seeking = true; const el = audio.el; if (el && isFinite(el.duration)) el.currentTime = (+seek.value / 1000) * el.duration; };
seek.onchange = () => { seeking = false; };
const togglePlay = () => { const el = audio.el; if (!el) return; el.paused ? void el.play() : el.pause(); syncTransport(); };
$("play").onclick = togglePlay;
setInterval(syncTransport, 250);

let latest = audio.read(0), pendingBeat = false, pendingHi = false;
setInterval(() => { const f = audio.read(performance.now() / 1000); latest = f; if (f.beat) pendingBeat = true; if (f.hiHit) pendingHi = true; }, 8);

// ---------- Look state ----------
let mayhem = 0.45, beatCycle = true, beatsSinceSwap = 0, beatIndex = 0;
let staticAmt = 0.5, staticOn = false, crackle = 0, buzz = 0, sBurst = 0, hiS = 0;
let hit = 0, burst = 0, burstFired = false, bassS = 0, energyS = 0, zoom = 1;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const swapEvery = (m: number) => (m < 0.2 ? 8 : m < 0.5 ? 4 : m < 0.8 ? 2 : 1);

// ---------- Frame loop ----------
const stats = { preset: PRESETS[presetIdx]!.id, crackles: 0, staticHi: 0, fps: 0, frames: 0, beats: 0, bass: 0, energy: 0, hit: 0, swaps: 0, bpm: 0, songTime: 0, songPaused: true };
(window as any).__live = stats;
let last = performance.now(), fpsT = last, fpsN = 0;
const t0 = performance.now();
function frame(nowMs: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (nowMs - last) / 1000); last = nowMs;
  fpsN++; if (nowMs - fpsT >= 500) { stats.fps = Math.round((fpsN * 1000) / (nowMs - fpsT)); fpsN = 0; fpsT = nowMs; $("fps").textContent = stats.fps + " fps"; }
  stats.frames++;
  const a = { ...latest, beat: pendingBeat, hiHit: pendingHi }; pendingBeat = false; pendingHi = false;
  const preset = PRESETS[presetIdx]!;
  bassS = lerp(bassS, a.bass, 0.35); energyS = lerp(energyS, a.energy, 0.25);
  if (a.beat) {
    hit = 1; beatIndex++;
    if (preset.beatZoom) zoom = 1 + 0.015 + 0.04 * mayhem;
    stats.beats++; $("beatdot").classList.add("on"); setTimeout(() => $("beatdot").classList.remove("on"), 80);
    if (beatCycle && !camOn && pics.length > 1 && ++beatsSinceSwap >= swapEvery(mayhem)) { beatsSinceSwap = 0; go(cur + 1); stats.swaps++; }
  }
  hiS = lerp(hiS, a.hi, 0.3);
  if (a.hiHit) { crackle = 1; stats.crackles++; }
  if (a.beat) buzz = 1;
  crackle *= Math.exp(-dt / 0.09); buzz *= Math.exp(-dt / 0.08);
  sBurst = staticOn ? 1 : sBurst * Math.exp(-dt / 0.3);
  hit *= Math.exp(-dt / 0.16); burst *= Math.exp(-dt / 0.45); zoom = lerp(zoom, 1, 1 - Math.exp(-dt / 0.12));
  const h = Math.min(1, Math.max(hit, burst));
  Object.assign(stats, { preset: preset.id, staticHi: +Math.max(crackle, hiS * 0.5).toFixed(3), bass: +bassS.toFixed(3), energy: +energyS.toFixed(3), hit: +h.toFixed(3), bpm: a.bpm,
    songTime: audio.el ? +audio.el.currentTime.toFixed(2) : 0, songPaused: audio.el ? audio.el.paused : true });
  $("m-beat").style.width = h * 100 + "%"; $("m-bass").style.width = bassS * 100 + "%"; $("m-energy").style.width = energyS * 100 + "%";
  if (a.bpm) $("bpm").textContent = "BPM ~" + a.bpm;

  // Source: live cam or the current picture.
  let srcTex: WebGLTexture, sw: number, sh: number;
  if (camOn && camVideo && camVideo.readyState >= 2 && camTex) {
    gl.bindTexture(gl.TEXTURE_2D, camTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, camVideo);
    srcTex = camTex; sw = camVideo.videoWidth; sh = camVideo.videoHeight;
  } else { const pic = pics[cur]; if (!pic) return; srcTex = pic.t; sw = pic.w; sh = pic.h; }
  const time = (nowMs - t0) / 1000;
  gl.viewport(0, 0, W, H);
  pass(gl, progCover, srcTex, base, time);
  gl.uniform2f(progCover.u("u_res"), W, H); gl.uniform2f(progCover.u("u_img"), sw, sh); gl.uniform1f(progCover.u("u_zoom"), zoom);
  draw(gl);
  const f: FrameIn = { gl, W, H, time, dt, base, mayhem, beat: a.beat, beatIndex, hit, burst, burstFired, bass: bassS, energy: energyS, hi: Math.max(hiS, crackle) };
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

// ---------- Preset picker ----------
const pbox = $("presets");
PRESETS.forEach((p, i) => {
  const b = document.createElement("button"); b.className = "pad preset"; b.id = "preset-" + p.id;
  b.innerHTML = `${p.name}<kbd>⇧${i + 1}</kbd>`; b.title = p.blurb; b.onclick = () => setPreset(i); pbox.appendChild(b);
});
function setPreset(i: number) {
  presetIdx = ((i % PRESETS.length) + PRESETS.length) % PRESETS.length;
  PRESETS.forEach((p, j) => $("preset-" + p.id).classList.toggle("on", j === presetIdx));
  $("preset-blurb").textContent = PRESETS[presetIdx]!.blurb;
  $("brand-preset").textContent = PRESETS[presetIdx]!.name;
  const u = new URL(location.href); u.searchParams.set("preset", PRESETS[presetIdx]!.id); history.replaceState(null, "", u);
}
setPreset(presetIdx);

// ---------- Controls ----------
const flash = (id: string) => { const b = $(id); b.classList.add("flash"); setTimeout(() => b.classList.remove("flash"), 120); };
const actions: Record<string, () => void> = {
  prev: () => { go(cur - 1); flash("pad-prev"); },
  next: () => { go(cur + 1); flash("pad-next"); },
  shuffle: () => { if (pics.length > 1) { let i = cur; while (i === cur) i = Math.floor(Math.random() * pics.length); go(i); } flash("pad-shuffle"); },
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
$("load-song").onclick = () => songInput.click();
songInput.onchange = () => { const f = songInput.files?.[0]; if (f) void startFile(f); songInput.value = ""; };
const imgInput = $<HTMLInputElement>("imgfile");
$("add-pics").onclick = () => imgInput.click();
imgInput.onchange = () => { if (imgInput.files) void addFiles(imgInput.files); imgInput.value = ""; };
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
  else if (k === "k") togglePlay(); else if (k === "l") songInput.click();
  else if (k === "m") startMic();
  else if (/^[1-9]$/.test(k)) go(+k - 1);
  else if (k === "arrowup" || k === "arrowdown") { mh.value = String(+mh.value + (k === "arrowup" ? 5 : -5)); mh.oninput!(new Event("input")); }
});
const stage = $("stage");
document.body.addEventListener("dragover", (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; stage.classList.add("drag"); });
document.body.addEventListener("dragleave", () => stage.classList.remove("drag"));
document.body.addEventListener("drop", (e) => { e.preventDefault(); stage.classList.remove("drag"); if (e.dataTransfer?.files?.length) void addFiles(e.dataTransfer.files); });
(window as any).__addFiles = addFiles;
