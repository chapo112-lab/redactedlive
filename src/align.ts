/**
 * Auto-align: a 100 Hz onset envelope of the song (same math as scripts/make_lyric_template.py).
 * The template stores it; on import we cross-correlate it with the loaded song's envelope to
 * find how far the loaded file is shifted (different render, leading silence, encoder padding).
 */
export const ENV_RATE = 100;
export function onsetEnvelope(x: Float32Array, sr: number): Uint8Array {
  const hop = sr / ENV_RATE, win = Math.round(hop * 2), n = Math.floor(x.length / hop);
  const out = new Uint8Array(n); let prev = -4;
  for (let i = 0; i < n; i++) {
    const a = Math.round(i * hop), b = Math.min(x.length, a + win); let s = 0;
    for (let j = a; j < b; j++) s += x[j]! * x[j]!;
    const e = Math.log10(Math.sqrt(s / Math.max(1, b - a)) + 1e-4);
    out[i] = Math.min(255, Math.round(Math.max(0, e - prev) * 510)); prev = e;
  }
  return out;
}
export function monoOf(buf: AudioBuffer): Float32Array {
  const n = buf.length, m = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) m[i]! += d[i]! / buf.numberOfChannels; }
  return m;
}
export const envToB64 = (e: Uint8Array) => { let s = ""; for (let i = 0; i < e.length; i += 0x8000) s += String.fromCharCode.apply(null, e.subarray(i, i + 0x8000) as any); return btoa(s); };
export const envFromB64 = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
/**
 * Best shift (seconds) so that template time t lands at loaded time t + shift.
 * score = normalized correlation at the peak (≈1 identical, <0.2 unreliable).
 */
export function findShift(tpl: Uint8Array, song: Uint8Array, maxShift = 10): { shift: number; score: number } {
  const z = (e: Uint8Array) => { let m = 0; for (const v of e) m += v; m /= e.length || 1; const o = new Float32Array(e.length); for (let i = 0; i < e.length; i++) o[i] = e[i]! - m; return o; };
  const a = z(tpl), b = z(song), L = Math.round(maxShift * ENV_RATE);
  let best = 0, bestLag = 0;
  for (let lag = -L; lag <= L; lag++) {
    let s = 0, ea = 0, eb = 0;
    const i0 = Math.max(0, -lag), i1 = Math.min(a.length, b.length - lag);
    for (let i = i0; i < i1; i++) { const p = a[i]!, q = b[i + lag]!; s += p * q; ea += p * p; eb += q * q; }
    const c = ea && eb ? s / Math.sqrt(ea * eb) : 0;
    if (c > best) { best = c; bestLag = lag; }
  }
  return { shift: bestLag / ENV_RATE, score: best };
}
