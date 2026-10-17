import { test, expect } from "bun:test";
import { buildTemplate, computeCuts, picAt, TEMPLATE_FORMAT, type CutCtx } from "../src/template";
import type { Take } from "../src/take";
import { writeFileSync, mkdirSync } from "node:fs";

const grid = { bpm: 120, offset: 0.25, period: 0.5, perBar: 4 };
const kick = Array.from({ length: 40 }, (_, i) => +(0.25 + i * 0.5).toFixed(3)); // 0.25 .. 19.75
const snare = kick.filter((_, i) => i % 2 === 1);
const ctx: CutCtx = { duration: 20, picCount: 4, swapEvery: (m) => (m < 0.2 ? 8 : m < 0.5 ? 4 : m < 0.8 ? 2 : 1), beats: (h) => (h === "snare" ? snare : kick) };
export const sampleTake: Take = {
  version: 1, name: "Take 1", song: "Test Song", seed: 7,
  start: { preset: "ghost-peel", pic: 0, held: [], freeze: false, static: false, mayhem: 0.45, cycle: true, bloom: false, hits: "kick" },
  events: [
    { id: 1, t: 4.1, type: "preset", v: "color-peel" },
    { id: 2, t: 6.0, type: "burst", v: 1 },
    { id: 3, t: 8.0, type: "hold", v: [2] },
    { id: 4, t: 10.0, type: "hold", v: [] },
    { id: 5, t: 10.0, type: "mayhem", v: 0.9 },
    { id: 6, t: 12.0, type: "freeze", v: true },
    { id: 7, t: 13.5, type: "freeze", v: false },
    { id: 8, t: 15.0, type: "preset", v: "holo-drift" },
  ],
};

test("cuts land on the beat cycle and on holds", () => {
  const cuts = computeCuts(sampleTake, ctx);
  expect(cuts[0]).toEqual({ t: 0, pic: 0 });
  // mayhem 0.45 → swap every 4 kicks: kicks 0.25,0.75,1.25,1.75 → 4th at 1.75
  expect(cuts[1]).toEqual({ t: 1.75, pic: 1 });
  expect(cuts.find((c) => c.t === 8)?.pic).toBe(2); // hold picture 3
  // every cut changes the picture
  for (let i = 1; i < cuts.length; i++) expect(cuts[i]!.pic).not.toBe(cuts[i - 1]!.pic);
  // each cut equals the picture the player shows there
  for (const c of cuts) expect(picAt(sampleTake, c.t, ctx)).toBe(c.pic);
});

test("template: contiguous numbered slots, looks, effects, versioned", () => {
  const tpl = buildTemplate({ take: sampleTake, songName: "Test Song", grid, ctx, fps: 30, appVersion: "test", presetName: (id) => id.toUpperCase(), picNames: ["a.jpg", "b.jpg", "c.jpg", "d.jpg"], now: new Date(0) });
  expect(tpl.format).toBe(TEMPLATE_FORMAT); expect(tpl.version).toBe(1);
  expect(tpl.slots[0]!.n).toBe(1); expect(tpl.slots[0]!.start).toBe(0);
  for (let i = 1; i < tpl.slots.length; i++) { expect(tpl.slots[i]!.start).toBe(tpl.slots[i - 1]!.end); expect(tpl.slots[i]!.n).toBe(i + 1); }
  expect(tpl.slots.at(-1)!.end).toBe(20);
  expect(tpl.slots[1]!.startBar).toBe("1.4");
  expect(tpl.looks.map((l) => [l.preset, l.start, l.end])).toEqual([["ghost-peel", 0, 4.1], ["color-peel", 4.1, 15], ["holo-drift", 15, 20]]);
  expect(tpl.effects.find((e) => e.type === "freeze")).toMatchObject({ t: 12, until: 13.5 });
  expect(tpl.effects.find((e) => e.type === "burst")?.t).toBe(6);
  mkdirSync("tests/fixtures", { recursive: true });
  writeFileSync("tests/fixtures/sample.rmtemplate.json", JSON.stringify(tpl, null, 1) + "\n");
});
