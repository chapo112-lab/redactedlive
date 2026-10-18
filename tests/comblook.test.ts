import { test, expect } from "bun:test";
import { combGate } from "../src/presets/static-comb-look";
test("Static Comb look re-rolls fewer than 3 times a second even on every-frame beats", () => {
  const s = { last: -1e9, seed: 0 };
  for (let t = 0; t < 10; t += 1 / 60) combGate(s, t);
  expect(s.seed / 10).toBeLessThan(3);
});
