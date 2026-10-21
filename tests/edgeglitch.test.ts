import { describe, expect, test } from "bun:test";
import { egSeed, egColors, EDGE_GLITCH_DEFAULT, MAX_RESHUFFLE } from "../src/edgeglitch";
import { EDGE_GLITCH_GLSL } from "../src/edgeglitch-glsl";
import { extractPalette, BeatCycler, paletteShift, savePalette, loadPalettes, PALETTE_PRESETS } from "../src/palette";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
describe("edge glitch (live)", () => {
  test("pattern re-rolls < 3/s even when asked for more", () => {
    let n = 0, last = egSeed(0, 50);
    for (let t = 0; t < 10; t += 1 / 60) { const s = egSeed(t, 50); if (s !== last) n++; last = s; }
    expect(n / 10).toBeLessThan(3); expect(MAX_RESHUFFLE).toBeLessThan(3);
  });
  test("beat cycling skips beats inside the comfort gap", () => {
    const c = new BeatCycler(); for (let i = 0; i < 100; i++) c.step(i * 0.1); // 600 bpm
    expect(c.shift / 10).toBeLessThan(3);
    expect(paletteShift("time", 10, 99)).toBeLessThan(30);
  });
  test("palettes", () => {
    expect(egColors(EDGE_GLITCH_DEFAULT, null)).toEqual(PALETTE_PRESETS[0]!.colors);
    expect(egColors({ ...EDGE_GLITCH_DEFAULT, palette: "auto" }, ["#123456"])).toEqual(["#123456"]);
    expect(egColors({ ...EDGE_GLITCH_DEFAULT, palette: "custom", custom: ["#000001"] }, null)).toEqual(["#000001"]);
    const px = new Uint8Array(100 * 4); for (let i = 0; i < 100; i++) px.set(i % 2 ? [250, 10, 10, 255] : [10, 10, 250, 255], i * 4);
    expect(extractPalette(px, 2).length).toBe(2);
    const s = mem(); savePalette("Riso", ["#ff48b0"], s); expect(loadPalettes(s)[0]!.name).toBe("Riso");
  });
  test("shader keeps its knobs", () => { for (const u of ["u_strength", "u_gap", "u_length", "u_density", "u_egMask", "u_pal[6]"]) expect(EDGE_GLITCH_GLSL).toContain(u); });
});
