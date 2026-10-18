import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { rand, reseed } from "./rng";

export interface ExportJob {
  W: number; H: number; fps: number; start: number; end: number; // song seconds
  song: AudioBuffer; watermark: boolean; ending: boolean;
  /** Draw the frame for song time t (dt = 1/fps) into the GL canvas. */
  render(t: number, dt: number): void | Promise<void>;
  glCanvas: HTMLCanvasElement;
  /** Optional 2D overlay drawn over each song frame (REDACTED heart burst). */
  overlay?: (c: CanvasRenderingContext2D, W: number, H: number, t: number) => void;
  onProgress(p: number, label: string): void;
  cancelled(): boolean;
}
/** Length of the built-in fallback ending (used only if the hearts-burst clip can't load). */
const FALLBACK_ENDING = 3;
let endVid: HTMLVideoElement | null = null;
/** Kevin's REDACTED heart burst clip (public/brand/ending-heartburst.mp4, 3.6 s). */
async function loadEndVideo(): Promise<HTMLVideoElement | null> {
  if (endVid) return endVid;
  const v = document.createElement("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = "/brand/ending-heartburst.mp4";
  const ok = await new Promise<boolean>((r) => { v.onloadeddata = () => r(true); v.onerror = () => r(false); setTimeout(() => r(false), 8000); });
  return (endVid = ok && isFinite(v.duration) ? v : null);
}
export const endingSeconds = () => (endVid ? Math.round(endVid.duration * 10) / 10 : FALLBACK_ENDING);
const seekTo = (v: HTMLVideoElement, t: number) => new Promise<void>((r) => {
  if (Math.abs(v.currentTime - t) < 1e-4 && v.readyState >= 2) return r();
  const done = () => { v.removeEventListener("seeked", done); r(); }; v.addEventListener("seeked", done); v.currentTime = t;
});
/** One ending frame: the clip fitted inside the frame on black (vertical gets bars top/bottom). Same frame every export. */
export async function drawEndingFrame(c: CanvasRenderingContext2D, W: number, H: number, t: number) {
  const v = endVid; if (!v) { drawEnding(c, W, H, t); return; }
  await seekTo(v, Math.min(v.duration - 0.001, Math.max(0, t)));
  c.fillStyle = "#000"; c.fillRect(0, 0, W, H);
  const k = Math.min(W / v.videoWidth, H / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k;
  c.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
}
/** Play the ending into a small canvas (export dialog preview). */
export async function previewEnding(c: CanvasRenderingContext2D, W: number, H: number) {
  await preloadBrand(); const v = endVid;
  if (!v) { const t0 = performance.now(); const step = () => { const t = (performance.now() - t0) / 1000; drawEnding(c, W, H, Math.min(t, FALLBACK_ENDING - 0.01)); if (t < FALLBACK_ENDING) requestAnimationFrame(step); }; step(); return; }
  v.currentTime = 0; await v.play().catch(() => {});
  const step = () => { c.fillStyle = "#000"; c.fillRect(0, 0, W, H); const k = Math.min(W / v.videoWidth, H / v.videoHeight); c.drawImage(v, (W - v.videoWidth * k) / 2, (H - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k); if (!v.ended && !v.paused) requestAnimationFrame(step); }; step();
}

const loadImg = (src: string) => new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
let logo: HTMLImageElement | null = null, endCat: HTMLImageElement | null = null;
export async function preloadBrand() {
  logo ??= await loadImg("/brand/cat-logo.png").catch(() => null);
  endCat ??= await loadImg("/sprites/chapo/chapo_neon_tube_redacted_happy_1x1.webp").catch(() => null);
  await loadEndVideo();
}
/** Cat-head logo, bottom-left. */
export function drawWatermark(c: CanvasRenderingContext2D, W: number, H: number) {
  if (!logo) return;
  const s = Math.round(Math.min(W, H) * 0.075), m = Math.round(Math.min(W, H) * 0.035), h = s * (logo.height / logo.width);
  c.save(); c.globalAlpha = 0.8; c.shadowColor = "#000"; c.shadowBlur = s * 0.15;
  c.drawImage(logo, m, H - m - h, s, h); c.restore();
}
function heart(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath(); c.moveTo(x, y + r * 0.35);
  c.bezierCurveTo(x - r * 1.1, y - r * 0.45, x - r * 0.45, y - r * 1.15, x, y - r * 0.45);
  c.bezierCurveTo(x + r * 0.45, y - r * 1.15, x + r * 1.1, y - r * 0.45, x, y + r * 0.35);
  c.closePath(); c.fill();
}
/** Fallback ending (drawn) if the clip is missing: the REDACTED neon cat pops in and hearts burst out. Deterministic. */
export function drawEnding(c: CanvasRenderingContext2D, W: number, H: number, t: number) {
  const S = Math.min(W, H), cx = W / 2, cy = H / 2;
  c.fillStyle = "#07050c"; c.fillRect(0, 0, W, H);
  const pop = t < 0.45 ? 1 - Math.pow(1 - t / 0.45, 3) : 1;
  const over = t < 0.45 ? 0 : Math.sin(Math.min(1, (t - 0.45) / 0.35) * Math.PI) * 0.06;
  const size = S * 0.82 * (0.55 + 0.45 * pop + over) * (1 + 0.02 * Math.sin(t * 9));
  c.save(); c.globalAlpha = Math.min(1, t / 0.2);
  c.shadowColor = "#ff2bd6"; c.shadowBlur = S * 0.05 * (1 + 0.5 * Math.sin(t * 7));
  if (endCat) c.drawImage(endCat, cx - size / 2, cy - size / 2, size, size);
  c.restore();
  // Hearts: two bursts, seeded so every export is identical.
  for (const [b0, n] of [[0.35, 46], [1.25, 30]] as const) {
    const bt = t - b0; if (bt < 0) continue;
    reseed(77, 9001 + Math.round(b0 * 100));
    for (let i = 0; i < n; i++) {
      const ang = rand() * Math.PI * 2, sp = S * (0.35 + rand() * 0.75), r0 = S * (0.022 + rand() * 0.04), life = 1.2 + rand() * 1.2;
      const hue = [330, 345, 0, 310, 350][Math.floor(rand() * 5)]!, wob = rand() * 6;
      if (bt > life) continue;
      const e = 1 - Math.exp(-bt * 2.6), x = cx + Math.cos(ang) * sp * e + Math.sin(bt * 3 + wob) * S * 0.01, y = cy + Math.sin(ang) * sp * e * 0.85 - bt * bt * S * 0.05;
      c.globalAlpha = Math.max(0, 1 - bt / life) * Math.min(1, bt / 0.08);
      c.fillStyle = `hsl(${hue} 95% ${60 + 10 * Math.sin(bt * 8 + i)}%)`;
      heart(c, x, y, r0 * (1 + 0.4 * Math.sin(bt * 10 + i)));
    }
  }
  c.globalAlpha = 1;
  const fade = Math.max(0, (t - (FALLBACK_ENDING - 0.5)) / 0.5);
  if (fade > 0) { c.fillStyle = `rgba(0,0,0,${fade})`; c.fillRect(0, 0, W, H); }
}

async function pickVideoCodec(W: number, H: number, fps: number) {
  const bitrate = fps > 30 ? 16e6 : 12e6;
  for (const codec of fps > 30 ? ["avc1.64002A", "avc1.4d002A", "avc1.42002A"] : ["avc1.640028", "avc1.4d0028", "avc1.42002A"]) {
    const cfg: VideoEncoderConfig = { codec, width: W, height: H, bitrate, framerate: fps, latencyMode: "quality" };
    if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg;
  }
  throw new Error("This browser can't encode H.264 video. Use Chrome.");
}
async function pickAudioCodec(sampleRate: number, ch: number) {
  for (const [codec, mux] of [["mp4a.40.2", "aac"], ["opus", "opus"]] as const) {
    const cfg: AudioEncoderConfig = { codec, sampleRate, numberOfChannels: ch, bitrate: 192000 };
    if ((await AudioEncoder.isConfigSupported(cfg)).supported) return { cfg, mux };
  }
  return null;
}
export const canExport = () => typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";

/** Offline, frame-exact render to MP4 (H.264 + AAC, or Opus where AAC isn't available). */
export async function exportMp4(job: ExportJob): Promise<{ blob: Blob; audio: string } | null> {
  await preloadBrand();
  const { W, H, fps } = job, frames = Math.max(1, Math.round((job.end - job.start) * fps)), endFrames = job.ending ? Math.round(endingSeconds() * fps) : 0;
  const vcfg = await pickVideoCodec(W, H, fps);
  const ch = Math.min(2, job.song.numberOfChannels), sr = job.song.sampleRate;
  const ac = await pickAudioCodec(sr, ch);
  const muxer = new Muxer({ target: new ArrayBufferTarget(), fastStart: "in-memory", firstTimestampBehavior: "offset",
    video: { codec: "avc", width: W, height: H, frameRate: fps },
    ...(ac ? { audio: { codec: ac.mux, sampleRate: sr, numberOfChannels: ch } } : {}) });
  let err: Error | null = null;
  const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => (err = e as Error) });
  venc.configure(vcfg);
  const comp = document.createElement("canvas"); comp.width = W; comp.height = H;
  const cx = comp.getContext("2d", { alpha: false })!;
  const total = frames + endFrames;
  if (ac) {
    const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: (e) => (err = e as Error) });
    aenc.configure(ac.cfg);
    const n0 = Math.round((total / fps) * sr), s0 = Math.round(job.start * sr), fadeN = Math.round((job.ending ? endingSeconds() : 0.04) * sr);
    const src = Array.from({ length: ch }, (_, i) => job.song.getChannelData(i)), CH = 4096;
    for (let off = 0; off < n0; off += CH) {
      const n = Math.min(CH, n0 - off), buf = new Float32Array(n * ch);
      for (let c = 0; c < ch; c++) for (let i = 0; i < n; i++) {
        const j = s0 + off + i, k = off + i; let v = j < src[c]!.length ? src[c]![j]! : 0;
        if (k > n0 - fadeN) v *= Math.max(0, (n0 - k) / fadeN);
        buf[c * n + i] = v;
      }
      const ad = new AudioData({ format: "f32-planar", sampleRate: sr, numberOfFrames: n, numberOfChannels: ch, timestamp: Math.round((off / sr) * 1e6), data: buf });
      aenc.encode(ad); ad.close();
    }
    await aenc.flush(); aenc.close();
  }
  for (let i = 0; i < total; i++) {
    if (job.cancelled()) { venc.close(); return null; }
    if (err) throw err;
    if (i < frames) { await job.render(job.start + i / fps, 1 / fps); cx.drawImage(job.glCanvas, 0, 0, W, H); job.overlay?.(cx, W, H, job.start + i / fps); }
    else await drawEndingFrame(cx, W, H, (i - frames + 0.5) / fps);
    if (job.watermark) drawWatermark(cx, W, H);
    const vf = new VideoFrame(comp, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
    venc.encode(vf, { keyFrame: i % (fps * 2) === 0 }); vf.close();
    while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 1));
    if (i % 5 === 0) { job.onProgress(i / total, i < frames ? `Frame ${i + 1} / ${total}` : "Adding ending"); await new Promise((r) => setTimeout(r, 0)); }
  }
  await venc.flush(); venc.close();
  if (err) throw err;
  muxer.finalize();
  return { blob: new Blob([muxer.target.buffer], { type: "video/mp4" }), audio: ac?.mux ?? "none" };
}
