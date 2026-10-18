/**
 * REDACTED heart burst (v0.14): the REDACTED face pops in big and bright, hearts burst out,
 * every heart pop gets a soft "poof" (WebAudio) and a tiny eased glitch slice on the face.
 * Drawn on a 2D overlay (live) or onto the export canvas; poofs are mixed into the export audio.
 * Deterministic for a given start time. Comfort: no brightness flashes, no inverts.
 */
import { rand, reseed } from "./rng";
export const HEART_LEN = 2.8;
/** Pop times (s after trigger) — each gets a poof + a tiny glitch. Kept ≤ 3 per second-ish spread. */
export const POPS = [0.32, 0.62, 0.95, 1.25, 1.6, 1.95];
let face: HTMLImageElement | null = null;
export function preloadHearts() {
  if (face) return; const i = new Image(); i.src = "/brand/redacted-face.png"; i.onload = () => { face = i; };
}
function heart(c: CanvasRenderingContext2D, x: number, y: number, r: number) {
  c.beginPath(); c.moveTo(x, y + r * 0.35);
  c.bezierCurveTo(x - r * 1.1, y - r * 0.45, x - r * 0.45, y - r * 1.15, x, y - r * 0.45);
  c.bezierCurveTo(x + r * 0.45, y - r * 1.15, x + r * 1.1, y - r * 0.45, x, y + r * 0.35);
  c.closePath(); c.fill();
}
const ease = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
/** Draw every active burst (starts in song seconds) at song time t. Returns true if anything was drawn. */
export function drawHearts(c: CanvasRenderingContext2D, W: number, H: number, t: number, starts: number[]): boolean {
  let any = false; const S = Math.min(W, H), cx = W / 2, cy = H / 2;
  for (const t0 of starts) {
    const bt = t - t0; if (bt < 0 || bt > HEART_LEN) continue; any = true;
    const out = bt > HEART_LEN - 0.5 ? 1 - (bt - (HEART_LEN - 0.5)) / 0.5 : 1;
    // Face: pops in with an eased overshoot, big (90% of the short side), gentle breathe.
    if (face) {
      const pop = ease(bt / 0.4), over = bt > 0.4 ? Math.sin(Math.min(1, (bt - 0.4) / 0.3) * Math.PI) * 0.05 : 0;
      const k = S * 0.9 * (0.6 + 0.4 * pop + over) * (1 + 0.015 * Math.sin(bt * 7)) / face.height, w = face.width * k, h = face.height * k;
      const x = cx - w / 2, y = cy - h / 2;
      c.save(); c.globalAlpha = Math.min(1, bt / 0.15) * out; c.shadowColor = "#ff4fe0"; c.shadowBlur = S * 0.04;
      c.drawImage(face, x, y, w, h); c.restore();
      // Tiny eased glitch per pop: 2 thin slices nudged sideways a few px, easing back over 160 ms.
      for (const p of POPS) {
        const g = bt - p; if (g < 0 || g > 0.16) continue;
        const amt = (1 - ease(g / 0.16)) * S * 0.012; reseed(31, Math.round((t0 + p) * 1000));
        c.save(); c.globalAlpha = 0.85 * out;
        for (let s = 0; s < 2; s++) {
          const sy = rand() * face.height * 0.8, sh = face.height * (0.03 + rand() * 0.04), dir = rand() < 0.5 ? -1 : 1;
          c.drawImage(face, 0, sy, face.width, sh, x + dir * amt, y + sy * k, w, sh * k);
        }
        c.restore();
      }
    }
    // Hearts: three bursts timed to the pops, bigger and brighter than the ending clip.
    for (const [b0, n] of [[0.3, 40], [0.95, 30], [1.6, 26]] as const) {
      const ht = bt - b0; if (ht < 0) continue;
      reseed(77, 9100 + Math.round(b0 * 100) + Math.round(t0 * 10) % 1000);
      for (let i = 0; i < n; i++) {
        const ang = rand() * Math.PI * 2, sp = S * (0.4 + rand() * 0.8), r0 = S * (0.03 + rand() * 0.05), life = 1.0 + rand() * 0.9;
        const hue = [325, 340, 355, 300, 15][Math.floor(rand() * 5)]!, wob = rand() * 6;
        if (ht > life) continue;
        const e = 1 - Math.exp(-ht * 2.8), x = cx + Math.cos(ang) * sp * e + Math.sin(ht * 3 + wob) * S * 0.01, y = cy + Math.sin(ang) * sp * e * 0.85 - ht * ht * S * 0.05;
        c.globalAlpha = Math.max(0, 1 - ht / life) * Math.min(1, ht / 0.1) * out;
        c.fillStyle = `hsl(${hue} 100% ${66 + 8 * Math.sin(ht * 6 + i)}%)`;
        c.shadowColor = c.fillStyle; c.shadowBlur = r0 * 0.6;
        heart(c, x, y, r0 * (1 + 0.25 * Math.sin(ht * 8 + i)));
      }
    }
    c.shadowBlur = 0; c.globalAlpha = 1;
  }
  return any;
}
/** Soft "poof": low sine thump (140→55 Hz) + a breath of low-passed noise, 180 ms, gentle. Same samples live and in export. */
export function poofSamples(sr: number): Float32Array<ArrayBuffer> {
  const n = Math.round(sr * 0.18), out = new Float32Array(n); let lp = 0, ph = 0; reseed(5, 4242);
  for (let i = 0; i < n; i++) {
    const t = i / sr, env = Math.min(1, t / 0.006) * Math.exp(-t / 0.045);
    ph += (2 * Math.PI * (55 + 85 * Math.exp(-t / 0.03))) / sr;
    lp += 0.08 * ((rand() * 2 - 1) - lp);
    out[i] = (0.55 * Math.sin(ph) + 0.9 * lp) * env * 0.5;
  }
  return out;
}
let poofBuf: AudioBuffer | null = null;
/** Live: schedule the poofs for one burst on the app's audio graph. */
export function playPoofs(ctx: AudioContext | null, dest: AudioNode | null, vol = 0.35) {
  if (!ctx || !dest) return;
  if (!poofBuf || poofBuf.sampleRate !== ctx.sampleRate) { const s = poofSamples(ctx.sampleRate); poofBuf = ctx.createBuffer(1, s.length, ctx.sampleRate); poofBuf.copyToChannel(s, 0); }
  const g = ctx.createGain(); g.gain.value = vol; g.connect(dest);
  POPS.forEach((p, i) => { const s = ctx.createBufferSource(); s.buffer = poofBuf; s.playbackRate.value = 1 + (i % 3) * 0.06; s.connect(g); s.start(ctx.currentTime + p); });
  setTimeout(() => g.disconnect(), 3000);
}
/** Export: a copy of the song buffer with poofs mixed in at every burst start (song seconds). */
export function mixPoofs(song: AudioBuffer, starts: number[], vol = 0.35): AudioBuffer {
  if (!starts.length) return song;
  const sr = song.sampleRate, out = new AudioBuffer({ length: song.length, numberOfChannels: song.numberOfChannels, sampleRate: sr }), s = poofSamples(sr);
  for (let ch = 0; ch < song.numberOfChannels; ch++) {
    const d = new Float32Array(song.length); song.copyFromChannel(d, ch);
    for (const t0 of starts) POPS.forEach((p, i) => {
      const rate = 1 + (i % 3) * 0.06, at = Math.round((t0 + p) * sr), len = Math.floor(s.length / rate);
      for (let k = 0; k < len && at + k < d.length; k++) if (at + k >= 0) d[at + k]! += s[Math.floor(k * rate)]! * vol;
    });
    out.copyToChannel(d, ch);
  }
  return out;
}
