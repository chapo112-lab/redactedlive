/** Minimal GIF89a decoder (LZW + disposal), so GIFs animate the same in Chrome and Safari.
 * Returns fully composited RGBA frames with their delays (seconds). Pure, unit-tested. */
export interface GifFrame { rgba: Uint8ClampedArray<ArrayBuffer>; delay: number }
export interface Gif { w: number; h: number; frames: GifFrame[]; dur: number }

function lzw(minSize: number, data: Uint8Array, pixels: number): Uint8Array {
  const out = new Uint8Array(pixels), clear = 1 << minSize, eoi = clear + 1;
  const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
  let size = minSize + 1, mask = (1 << size) - 1, avail = clear + 2, old = -1, first = 0, bits = 0, datum = 0, pi = 0, op = 0;
  for (let i = 0; i < clear; i++) suffix[i] = i;
  while (op < pixels) {
    while (bits < size) { if (pi >= data.length) return out; datum |= data[pi++]! << bits; bits += 8; }
    let code = datum & mask; datum >>= size; bits -= size;
    if (code === clear) { size = minSize + 1; mask = (1 << size) - 1; avail = clear + 2; old = -1; continue; }
    if (code === eoi) break;
    if (old === -1) { out[op++] = suffix[code]!; old = code; first = code; continue; }
    const inCode = code; let sp = 0;
    if (code >= avail) { stack[sp++] = first; code = old; }
    while (code > clear) { stack[sp++] = suffix[code]!; code = prefix[code]!; }
    first = suffix[code]!; stack[sp++] = first;
    if (avail < 4096) { prefix[avail] = old; suffix[avail] = first; avail++; if ((avail & mask) === 0 && avail < 4096) { size++; mask += avail; } }
    old = inCode;
    while (sp > 0 && op < pixels) out[op++] = stack[--sp]!;
  }
  return out;
}

export function isGif(b: Uint8Array) { return b.length > 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46; }

/** maxFrames caps memory; frames beyond it are dropped (their time is kept on the last frame). */
export function decodeGif(b: Uint8Array, maxFrames = 400): Gif {
  if (!isGif(b)) throw new Error("not a GIF");
  let p = 6; const u16 = () => { const v = b[p]! | (b[p + 1]! << 8); p += 2; return v; };
  const w = u16(), h = u16(), flags = b[p++]!; const bg = b[p++]!; p++;
  let gct: Uint8Array | null = null;
  if (flags & 0x80) { const n = 3 << ((flags & 7) + 1); gct = b.subarray(p, p + n); p += n; }
  const canvas = new Uint8ClampedArray(w * h * 4); void bg;
  const frames: GifFrame[] = [];
  let delay = 0.1, trans = -1, disposal = 0;
  const blocks = () => { const parts: Uint8Array[] = []; let n = 0; for (;;) { const s = b[p++]; if (!s) break; parts.push(b.subarray(p, p + s)); p += s; n += s; } const o = new Uint8Array(n); let k = 0; for (const x of parts) { o.set(x, k); k += x.length; } return o; };
  while (p < b.length) {
    const id = b[p++];
    if (id === 0x3b) break;
    if (id === 0x21) {
      const label = b[p++];
      if (label === 0xf9) { p++; const pf = b[p++]!; const d = u16(); trans = pf & 1 ? b[p]! : -1; p++; disposal = (pf >> 2) & 7; delay = d < 2 ? 0.1 : d / 100; p++; }
      else blocks();
      continue;
    }
    if (id !== 0x2c) break;
    const fx = u16(), fy = u16(), fw = u16(), fh = u16(), ff = b[p++]!;
    let ct = gct;
    if (ff & 0x80) { const n = 3 << ((ff & 7) + 1); ct = b.subarray(p, p + n); p += n; }
    const interlaced = !!(ff & 0x40), min = b[p++]!, idx = lzw(min, blocks(), fw * fh);
    const before = disposal === 3 ? canvas.slice() : null;
    const rows: number[] = [];
    if (interlaced) { for (const [s, st] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) for (let y = s; y < fh; y += st) rows.push(y); } else for (let y = 0; y < fh; y++) rows.push(y);
    if (ct) for (let r = 0; r < fh; r++) {
      const y = fy + rows[r]!; if (y >= h) continue;
      for (let x = 0; x < fw; x++) {
        const c = idx[r * fw + x]!; if (c === trans || fx + x >= w) continue;
        const o = (y * w + fx + x) * 4; canvas[o] = ct[c * 3]!; canvas[o + 1] = ct[c * 3 + 1]!; canvas[o + 2] = ct[c * 3 + 2]!; canvas[o + 3] = 255;
      }
    }
    if (frames.length < maxFrames) frames.push({ rgba: canvas.slice(), delay }); else frames[frames.length - 1]!.delay += delay;
    if (disposal === 2) for (let y = fy; y < Math.min(h, fy + fh); y++) canvas.fill(0, (y * w + fx) * 4, (y * w + Math.min(w, fx + fw)) * 4);
    else if (disposal === 3 && before) canvas.set(before);
    delay = 0.1; trans = -1; disposal = 0;
  }
  return { w, h, frames, dur: frames.reduce((s, f) => s + f.delay, 0) };
}

/** Frame index for clip time t (seconds) inside a GIF. */
export function gifFrameAt(starts: number[], t: number): number { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m]! <= t) lo = m; else hi = m - 1; } return lo; }
