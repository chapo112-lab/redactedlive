import { expect, test } from "bun:test";
import { riffSections, altHits, altState, maxPerSecond, MIN_GAP } from "../src/alternate";

const strum = (a: number, b: number, p = 0.217) => { const o: number[] = []; for (let t = a; t < b; t += p) o.push(+t.toFixed(3)); return o; };
test("finds the dense strum stretch and ignores sparse hits", () => {
  const g = [1, 5, 9, ...strum(20, 30), 40, 47];
  const r = riffSections(g, 60);
  expect(r.length).toBe(1); expect(r[0]!.a).toBeLessThan(20.5); expect(r[0]!.b).toBeGreaterThan(29.5); expect(r[0]!.b).toBeLessThan(31.5);
});
test("never 3 changes in a second, with or without half-time", () => {
  const g = strum(0, 20, 0.11);
  for (const halfTime of [false, true]) {
    const h = altHits(g, [{ a: 0, b: 20 }], { halfTime });
    for (let i = 1; i < h.length; i++) expect(h[i]! - h[i - 1]!).toBeGreaterThanOrEqual(MIN_GAP - 1e-9);
    expect(maxPerSecond(h)).toBeLessThan(3);
  }
});
test("half-time keeps every other hit before thinning", () => {
  const g = strum(0, 10, 0.6);
  expect(altHits(g, [{ a: 0, b: 10 }], { halfTime: true }).length).toBe(Math.ceil(g.length / 2));
});
test("only hits inside the ranges count", () => {
  expect(altHits([1, 2, 3, 10, 11], [{ a: 9, b: 12 }])).toEqual([10, 11]);
});
test("split: 2 left, 2 right, sides trade on each hit", () => {
  const hits = [1, 2, 3, 4, 5];
  const v = [0.5, 1, 2, 3, 4, 5].map((t) => altState(hits, t, 4, "split"));
  expect(v[0]!.active).toBe(null);
  expect(v.slice(1).map((x) => x.active)).toEqual(["L", "R", "L", "R", "L"]);
  expect(v.slice(1).map((x) => x.left)).toEqual([0, 0, 1, 1, 0]);
  expect(v.slice(1).map((x) => x.right)).toEqual([2, 2, 2, 3, 3]);
});
test("order: steps through the photos in the set order", () => {
  expect([1, 2, 3, 4, 5].map((t) => altState([1, 2, 3, 4, 5], t, 3, "order").pic)).toEqual([0, 1, 2, 0, 1]);
});
test("loudness gate drops quiet strumming; overlapping stretches merge", () => {
  const g = [...strum(5, 15), ...strum(30, 40)], hop = 0.1, e = Array.from({ length: 500 }, (_, i) => (i * hop >= 30 && i * hop < 40 ? 1 : 0.1));
  const r = riffSections(g, 50, { level: { hop, e, pct: 0.7 } });
  expect(r.length).toBe(1); expect(r[0]!.a).toBeGreaterThan(28); expect(r[0]!.a).toBeLessThan(31);
  for (let i = 1; i < r.length; i++) expect(r[i]!.a).toBeGreaterThan(r[i - 1]!.b);
});
