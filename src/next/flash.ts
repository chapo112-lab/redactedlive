/**
 * Flash check for export. A hard fail blocks the save.
 * Rules, in plain terms: no strobe (more than 3 flashes in any one second) and no
 * cut that jumps to a near-white frame. A gentle brightness move is allowed.
 */
export interface FlashReport {
  hard: boolean;
  warn: boolean;
  flashes: number;
  whiteCuts: number;
  message: string;
}

const LUMA_SWING = 0.1;
const WHITE = 0.92;
const DIM = 0.55;

export function checkFlash(luma: readonly number[], fps: number): FlashReport {
  if (luma.length < 3 || !(fps > 0)) {
    return { hard: false, warn: false, flashes: 0, whiteCuts: 0, message: "Nothing to check." };
  }
  const win = Math.max(1, Math.round(fps));
  let whiteCuts = 0;
  const flashAt: number[] = [];
  let prevSign = 0;
  let prevAt = -1e9;
  for (let i = 1; i < luma.length; i++) {
    const a = luma[i - 1]!, b = luma[i]!;
    if ((a >= WHITE && b <= DIM) || (b >= WHITE && a <= DIM)) whiteCuts++;
    const d = b - a;
    if (Math.abs(d) < LUMA_SWING) continue;
    const sign = d > 0 ? 1 : -1;
    if (prevSign && sign !== prevSign && i - prevAt <= Math.round(fps / 3)) flashAt.push(i);
    prevSign = sign;
    prevAt = i;
  }
  let worst = 0;
  for (let i = 0; i < luma.length; i++) {
    const from = i - win;
    let n = 0;
    for (const f of flashAt) { if (f > from && f <= i) n++; }
    if (n > worst) worst = n;
  }
  const hard = worst > 3 || whiteCuts > 0;
  const warn = !hard && (worst >= 2 || flashAt.length > 0);
  let message = "Flash check passed.";
  if (whiteCuts > 0) message = `Flash check failed. ${whiteCuts} cut${whiteCuts === 1 ? "" : "s"} jump to a near-white frame. Nothing was saved.`;
  else if (worst > 3) message = `Flash check failed. ${worst} flashes in one second. Nothing was saved.`;
  else if (warn) message = "Flash check warning. A few hard brightness swings. You can go back, or save anyway.";
  return { hard, warn, flashes: worst, whiteCuts, message };
}

/** Average relative luminance of an RGBA buffer. */
export function lumaOf(rgba: ArrayLike<number>): number {
  const n = Math.floor(rgba.length / 4);
  if (!n) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4]! / 255, g = rgba[i * 4 + 1]! / 255, b = rgba[i * 4 + 2]! / 255;
    s += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return s / n;
}
