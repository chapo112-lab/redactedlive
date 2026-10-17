import { VERT, COVER, PEEL, GHOST, BLIT, STATIC } from "./shaders";
import { AudioEngine } from "./audio";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("gl");
const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" })!;
if (!gl) document.body.innerHTML = "<p style='padding:20px'>This browser has no WebGL2. Try Chrome.</p>";

// ---------- GL plumbing ----------
function compile(frag: string) {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, mk(gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link");
  const u: Record<string, WebGLUniformLocation | null> = {};
  return { p, u: (n: string) => (n in u ? u[n] : (u[n] = gl.getUniformLocation(p, n))) };
}
const progCover = compile(COVER), progPeel = compile(PEEL), progGhost = compile(GHOST), progBlit = compile(BLIT), progStatic = compile(STATIC);
const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

function tex(w = 1, h = 1) {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k!, v!);
  return t;
}
type Target = { t: WebGLTexture; f: WebGLFramebuffer };
function target(w: number, h: number): Target {
  const t = tex(w, h), f = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  return { t, f };
}
let W = 0, H = 0, base!: Target, plate!: Target, hist: Target[] = [];
function resize() {
  const r = canvas.getBoundingClientRect();
  const scale = Math.min(devicePixelRatio || 1, 1920 / Math.max(1, r.width));
  const w = Math.max(2, Math.round(r.width * scale)), h = Math.max(2, Math.round(r.height * scale));
  if (w === W && h === H) return;
  W = canvas.width = w; H = canvas.height = h;
  for (const x of [base, plate, ...hist]) if (x) { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); }
  base = target(W, H); plate = target(W, H); hist = [target(W, H), target(W, H)];
}
new ResizeObserver(resize).observe(canvas);
resize();

// ---------- Pictures (preloaded onto the GPU) ----------
type Pic = { t: WebGLTexture; w: number; h: number; url: string };
const pics: Pic[] = [];
let cur = 0;
async function addPic(src: Blob | HTMLCanvasElement, url: string) {
  const bmp = src instanceof Blob ? await createImageBitmap(src) : src;
  // Downscale huge photos so thousands can sit in VRAM later (Phase 1).
  const max = 2048, k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  let up: TexImageSource = bmp;
  if (k < 1) { const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k)); c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height); up = c as unknown as TexImageSource; }
  const t = tex();
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, up);
  pics.push({ t, w: (up as any).width, h: (up as any).height, url });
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
const placeholderPic: Promise<void> = addPic(placeholder(), "");
let usingPlaceholder = true;
async function addFiles(files: FileList | File[]) {
  const imgs = [...files].filter((f) => f.type.startsWith("image/"));
  const songs = [...files].filter((f) => f.type.startsWith("audio/"));
  if (imgs.length && usingPlaceholder) { await placeholderPic; pics.length = 0; usingPlaceholder = false; cur = 0; }
  for (const f of imgs) await addPic(f, URL.createObjectURL(f));
  if (songs[0]) await startFile(songs[0]);
  renderThumbs();
}
function renderThumbs() {
  $("img-count").textContent = usingPlaceholder ? "0" : String(pics.length);
  $("drop-hint").style.display = usingPlaceholder ? "" : "none";
  const box = $("thumbs"); box.innerHTML = "";
  if (usingPlaceholder) return;
  pics.forEach((p, i) => {
    const im = document.createElement("img"); im.src = p.url; im.className = i === cur ? "cur" : "";
    im.onclick = () => go(i); box.appendChild(im);
  });
}
function go(i: number) { if (!pics.length) return; cur = ((i % pics.length) + pics.length) % pics.length; renderThumbs(); }

// ---------- Audio ----------
const audio = new AudioEngine();
const status = (s: string) => ($("audio-status").textContent = s);
async function startMic() {
  try { status("🎤 " + (await audio.useMic())); $("mic").classList.add("on"); }
  catch (e) { status("Mic blocked: " + (e as Error).message + ". Drop a song file instead."); }
}
async function startFile(f: File) {
  try { await audio.useFile(f); status("🎵 " + f.name); $("mic").classList.remove("on"); }
  catch (e) { status("Couldn't play: " + (e as Error).message); }
}

// Audio is analysed on its own ~125 Hz clock, so a slow frame never swallows a kick.
let latest = audio.read(0), pendingBeat = false, pendingHi = false;
setInterval(() => { const f = audio.read(performance.now() / 1000); latest = f; if (f.beat) pendingBeat = true; if (f.hiHit) pendingHi = true; }, 8);

// ---------- Look state ----------
let mayhem = 0.45, beatCycle = true, beatsPerSwap = 4, beatsSinceSwap = 0;
let staticAmt = 0.5, staticOn = false, crackle = 0, buzz = 0, sBurst = 0, hiS = 0;
let hit = 0, burst = 0, bassS = 0, energyS = 0, zoom = 1, angleJitter = 0;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function look(m: number) {
  // Ghost Peel preset from openmosh (src/lib/effects/ghost.ts "ghost-peel") at m≈0.45,
  // stretched toward Calm (0) and Mayhem (1).
  return {
    echoes: Math.round(lerp(2, 5, m)), trail: lerp(0.25, 0.7, m), angle: 128, spread: lerp(10, 44, m),
    decay: lerp(0.5, 0.75, m), drift: lerp(0.15, 0.9, m), palette: 1, blend: 0, static: lerp(0.0, 0.22, m),
    chroma: lerp(0.15, 0.9, m), opacity: lerp(0.4, 0.85, m),
    peel: { amount: lerp(0.5, 1, m), offset: lerp(1, 4, m), zap: lerp(22, 110, m), palette: 0 },
    swapEvery: m < 0.2 ? 8 : m < 0.5 ? 4 : m < 0.8 ? 2 : 1,
  };
}

// ---------- Frame loop ----------
const stats = { crackles: 0, staticHi: 0, fps: 0, frames: 0, beats: 0, bass: 0, energy: 0, hit: 0, swaps: 0, bpm: 0 };
(window as any).__live = stats;
let last = performance.now(), fpsT = last, fpsN = 0;
const t0 = performance.now();
function frame(nowMs: number) {
  requestAnimationFrame(frame);
  const now = nowMs / 1000, dt = Math.min(0.1, (nowMs - last) / 1000); last = nowMs;
  fpsN++; if (nowMs - fpsT >= 500) { stats.fps = Math.round((fpsN * 1000) / (nowMs - fpsT)); fpsN = 0; fpsT = nowMs; $("fps").textContent = stats.fps + " fps"; }
  stats.frames++;
  const a = { ...latest, beat: pendingBeat, hiHit: pendingHi }; pendingBeat = false; pendingHi = false;
  const L = look(mayhem);
  bassS = lerp(bassS, a.bass, 0.35); energyS = lerp(energyS, a.energy, 0.25);
  if (a.beat) {
    hit = 1; zoom = 1 + 0.015 + 0.04 * mayhem; angleJitter = (Math.random() - 0.5) * 60 * mayhem;
    stats.beats++; $("beatdot").classList.add("on"); setTimeout(() => $("beatdot").classList.remove("on"), 80);
    if (beatCycle && pics.length > 1 && ++beatsSinceSwap >= L.swapEvery) { beatsSinceSwap = 0; go(cur + 1); stats.swaps++; }
  }
  hiS = lerp(hiS, a.hi, 0.3);
  if (a.hiHit) { crackle = 1; stats.crackles++; }
  if (a.beat) buzz = 1;
  crackle *= Math.exp(-dt / 0.09); buzz *= Math.exp(-dt / 0.08);
  sBurst = staticOn ? 1 : sBurst * Math.exp(-dt / 0.3);
  hit *= Math.exp(-dt / 0.16); burst *= Math.exp(-dt / 0.45); zoom = lerp(zoom, 1, 1 - Math.exp(-dt / 0.12));
  const h = Math.min(1, Math.max(hit, burst));
  Object.assign(stats, { staticHi: +Math.max(crackle, hiS * 0.5).toFixed(3), bass: +bassS.toFixed(3), energy: +energyS.toFixed(3), hit: +h.toFixed(3), bpm: a.bpm });
  $("m-beat").style.width = h * 100 + "%"; $("m-bass").style.width = bassS * 100 + "%"; $("m-energy").style.width = energyS * 100 + "%";
  if (a.bpm) $("bpm").textContent = "BPM ~" + a.bpm;

  const pic = pics[cur]; if (!pic) return;
  const time = (nowMs - t0) / 1000;
  gl.viewport(0, 0, W, H);
  gl.activeTexture(gl.TEXTURE0);
  // 1) picture → base
  gl.useProgram(progCover.p); gl.bindFramebuffer(gl.FRAMEBUFFER, base.f); gl.bindTexture(gl.TEXTURE_2D, pic.t);
  gl.uniform1f(progCover.u("u_flipY"), 1); gl.uniform1i(progCover.u("u_texture"), 0);
  gl.uniform2f(progCover.u("u_res"), W, H); gl.uniform2f(progCover.u("u_img"), pic.w, pic.h); gl.uniform1f(progCover.u("u_zoom"), zoom);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  // 2) base → Color Peel plate (peel lives only inside the ghosts)
  const P = progPeel; gl.useProgram(P.p); gl.bindFramebuffer(gl.FRAMEBUFFER, plate.f); gl.bindTexture(gl.TEXTURE_2D, base.t);
  gl.uniform1f(P.u("u_flipY"), 1); gl.uniform1i(P.u("u_texture"), 0); gl.uniform1f(P.u("u_time"), time);
  gl.uniform1f(P.u("u_amount"), L.peel.amount); gl.uniform1f(P.u("u_offset"), L.peel.offset);
  gl.uniform1f(P.u("u_zap"), L.peel.zap * (1 + burst)); gl.uniform1f(P.u("u_hit"), Math.max(0.85 * hit, burst));
  gl.uniform1f(P.u("u_angle"), 128 + angleJitter); gl.uniform1f(P.u("u_palette"), L.peel.palette); gl.uniform1f(P.u("u_edgeOnly"), 1);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  // 3) Ghost composite with history ping-pong
  const [prev, next] = stats.frames % 2 ? [hist[0]!, hist[1]!] : [hist[1]!, hist[0]!];
  const G = progGhost; gl.useProgram(G.p); gl.bindFramebuffer(gl.FRAMEBUFFER, next.f);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, base.t);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, plate.t);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, prev.t);
  gl.uniform1i(G.u("u_texture"), 0); gl.uniform1i(G.u("u_texture2"), 1); gl.uniform1i(G.u("u_history"), 2);
  gl.uniform1f(G.u("u_flipY"), 1); gl.uniform1f(G.u("u_time"), time);
  const pulse = 0.9; // preset pulse: echoes jump out on a hit
  const set = (n: string, v: number) => gl.uniform1f(G.u(n), v);
  set("u_echoes", L.echoes); set("u_trail", L.trail); set("u_angle", L.angle + angleJitter * 0.5);
  set("u_spread", L.spread * (1 + pulse * h * (0.6 + mayhem)) * (0.8 + 0.4 * bassS)); set("u_decay", L.decay);
  set("u_drift", L.drift * (1 + energyS)); set("u_palette", L.palette); set("u_blend", L.blend);
  set("u_static", L.static * (0.5 + energyS) + 0.15 * burst); set("u_chroma", L.chroma * (1 + h));
  set("u_opacity", L.opacity); set("u_hit", h); set("u_intensity", Math.min(1, 0.55 + 0.45 * bassS + 0.3 * burst));
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  // 4) Buzzy static → screen (slider scaled by Calm↔Mayhem)
  const S = progStatic; gl.useProgram(S.p); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, next.t);
  gl.uniform1i(S.u("u_texture"), 0); gl.uniform1f(S.u("u_flipY"), 1); gl.uniform1f(S.u("u_time"), time);
  gl.uniform1f(S.u("u_amt"), staticAmt * lerp(0.45, 1.25, mayhem));
  gl.uniform1f(S.u("u_hi"), Math.min(1, Math.max(crackle, hiS * 0.5)));
  gl.uniform1f(S.u("u_beat"), buzz); gl.uniform1f(S.u("u_bass"), bassS * bassS); gl.uniform1f(S.u("u_burst"), sBurst);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
requestAnimationFrame(frame);

// ---------- Controls ----------
const flash = (id: string) => { const b = $(id); b.classList.add("flash"); setTimeout(() => b.classList.remove("flash"), 120); };
const actions: Record<string, () => void> = {
  prev: () => { go(cur - 1); flash("pad-prev"); },
  next: () => { go(cur + 1); flash("pad-next"); },
  shuffle: () => { if (pics.length > 1) { let i = cur; while (i === cur) i = Math.floor(Math.random() * pics.length); go(i); } flash("pad-shuffle"); },
  burst: () => { burst = 1; zoom = 1.06; flash("pad-burst"); },
  cycle: () => { beatCycle = !beatCycle; $("pad-cycle").classList.toggle("on", beatCycle); },
  static: () => { staticOn = !staticOn; $("pad-static").classList.toggle("on", staticOn); },
  full: () => { const s = $("stage"); document.fullscreenElement ? document.exitFullscreen() : s.requestFullscreen(); },
};
(window as any).__actions = actions;
$("pad-cycle").classList.toggle("on", beatCycle);
for (const k of Object.keys(actions)) $("pad-" + k).addEventListener("click", actions[k]!);
$("mic").onclick = startMic;
$<HTMLInputElement>("audiofile").onchange = (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) startFile(f); };
$<HTMLInputElement>("imgfile").onchange = (e) => { const f = (e.target as HTMLInputElement).files; if (f) addFiles(f); };
const st = $<HTMLInputElement>("static");
st.oninput = () => { staticAmt = +st.value / 100; $("static-val").textContent = st.value; };
const mh = $<HTMLInputElement>("mayhem");
mh.oninput = () => { mayhem = +mh.value / 100; $("mayhem-val").textContent = mh.value; };
addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).tagName === "INPUT" && (e.target as HTMLInputElement).type !== "range") return;
  const k = e.key.toLowerCase();
  if (k === " ") { e.preventDefault(); actions.burst!(); }
  else if (k === "arrowright") actions.next!(); else if (k === "arrowleft") actions.prev!();
  else if (k === "s") actions.shuffle!(); else if (k === "c") actions.cycle!(); else if (k === "f") actions.full!(); else if (k === "z") actions.static!();
  else if (k === "m") startMic();
  else if (/^[1-9]$/.test(k)) go(+k - 1);
  else if (k === "arrowup" || k === "arrowdown") { mh.value = String(+mh.value + (k === "arrowup" ? 5 : -5)); mh.oninput!(new Event("input")); }
});
const stage = $("stage");
for (const t of [document.body]) {
  t.addEventListener("dragover", (e) => { e.preventDefault(); stage.classList.add("drag"); });
  t.addEventListener("dragleave", () => stage.classList.remove("drag"));
  t.addEventListener("drop", (e) => { e.preventDefault(); stage.classList.remove("drag"); if (e.dataTransfer?.files) addFiles(e.dataTransfer.files); });
}
(window as any).__addFiles = addFiles;
