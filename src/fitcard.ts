/**
 * Grok Bot Static fit rules (measured from Kevin's reference PNGs):
 * subject's longest side = 0.59 x the canvas short side, centered horizontally,
 * subject center at 47% height. Used for user-dropped pictures at load time.
 */
export const FIT = { ratio: 0.59, cy: 0.47, size: 1024 };

/** Returns a square card with the subject refit, or the image itself if it's a full-bleed scene. */
export function fitCard(img: HTMLImageElement | HTMLCanvasElement): HTMLImageElement | HTMLCanvasElement {
  const w = img.width, h = img.height; if (!w || !h) return img;
  const s = Math.min(1, 256 / Math.max(w, h)), sw = Math.max(1, Math.round(w * s)), sh = Math.max(1, Math.round(h * s));
  const t = document.createElement("canvas"); t.width = sw; t.height = sh;
  const c = t.getContext("2d", { willReadFrequently: true })!; c.drawImage(img, 0, 0, sw, sh);
  const d = c.getImageData(0, 0, sw, sh).data;
  let transparent = 0; for (let i = 3; i < d.length; i += 4) if (d[i]! < 10) transparent++;
  const useAlpha = transparent / (sw * sh) > 0.03;
  // Solid background = median-ish of the four corners.
  const corner = (x: number, y: number) => { const i = (y * sw + x) * 4; return [d[i]!, d[i + 1]!, d[i + 2]!]; };
  const cs = [corner(0, 0), corner(sw - 1, 0), corner(0, sh - 1), corner(sw - 1, sh - 1)];
  const bg = [0, 1, 2].map((k) => cs.map((v) => v[k]!).sort((a, b) => a - b)[1]!);
  let x0 = sw, y0 = sh, x1 = -1, y1 = -1;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const i = (y * sw + x) * 4;
    const on = useAlpha ? d[i + 3]! > 24 : Math.abs(d[i]! - bg[0]!) + Math.abs(d[i + 1]! - bg[1]!) + Math.abs(d[i + 2]! - bg[2]!) > 110;
    if (on) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return img;
  const bw = (x1 - x0 + 1) / s, bh = (y1 - y0 + 1) / s;
  if (!useAlpha && bw > 0.95 * w && bh > 0.95 * h) return img; // full-bleed photo/scene: keep as is
  const S = FIT.size, k = (FIT.ratio * S) / Math.max(bw, bh);
  const out = document.createElement("canvas"); out.width = out.height = S;
  const o = out.getContext("2d")!;
  if (!useAlpha) { o.fillStyle = `rgb(${bg.join(",")})`; o.fillRect(0, 0, S, S); }
  const cx = ((x0 + x1 + 1) / 2) / s, cy = ((y0 + y1 + 1) / 2) / s;
  o.imageSmoothingQuality = "high";
  o.drawImage(img, S / 2 - cx * k, S * FIT.cy - cy * k, w * k, h * k);
  return out;
}
