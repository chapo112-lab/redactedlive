import { test, expect } from "bun:test";
import { applyComb, comfortKicks, combDrive, edgeBand, COMB_DIRS, COMB_MASKS, COMB_OFF } from "../src/comb";
const W = 120, H = 90;
function disc() { const px = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x - 60) ** 2 + (y - 45) ** 2 < 900) { const o = (y * W + x) * 4; px[o] = 255; px[o + 1] = 80; px[o + 2] = 200; px[o + 3] = 255; } return px; }
test("comfort cap: pattern changes < 3 per second even with 16th-note kicks", () => {
  const kicks = Array.from({ length: 200 }, (_, i) => i * 0.125); const k = comfortKicks(kicks);
  for (let i = 0; i + 3 < k.length; i++) expect(k[i + 3]! - k[i]!).toBeGreaterThan(1);
  const seeds = new Set<number>(); for (let t = 0; t < 1; t += 0.01) seeds.add(combDrive(t, kicks, 0.5, "bass").seed); expect(seeds.size).toBeLessThanOrEqual(3);
});
test("every direction and mask changes the shape, never pixels far from it", () => {
  for (const dir of COMB_DIRS) for (const mask of COMB_MASKS) {
    const px = disc(), before = px.slice(); applyComb(px, W, H, { ...COMB_OFF, on: true, dir, mask, amount: 1 }, 1, 3, 0);
    let changed = 0; for (let i = 0; i < px.length; i++) if (px[i] !== before[i]) changed++;
    expect(changed).toBeGreaterThan(20);
    expect(px[(2 * W + 2) * 4 + 3]).toBe(0); // corner stays empty: whole picture is not affected
  }
});
test("outline mask leaves the shape core untouched", () => {
  const px = disc(), b = px.slice(); applyComb(px, W, H, { ...COMB_OFF, on: true, mask: "outline", band: 4, amount: 0.5 }, 1, 1, 0);
  const o = (45 * W + 60) * 4; expect([...px.slice(o, o + 4)]).toEqual([...b.slice(o, o + 4)]);
  const band = edgeBand(b.filter((_, i) => i % 4 === 3), W, H, 4); expect(band[45 * W + 60]).toBe(0); expect(band[45 * W + 31]).toBe(1);
});
