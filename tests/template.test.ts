import { test, expect } from "bun:test";
import { buildTemplate, computeCuts, picAt, TEMPLATE_FORMAT, type CutCtx } from "../src/template";
import { picSwapEvery, picTriggerFromHits } from "../src/piccycle";
import type { Take } from "../src/take";
import { writeFileSync, mkdirSync } from "node:fs";

const grid = { bpm: 120, offset: 0.25, period: 0.5, perBar: 4 };
const kick = Array.from({ length: 40 }, (_, i) => +(0.25 + i * 0.5).toFixed(3)); // 0.25 .. 19.75
const snare = kick.filter((_, i) => i % 2 === 1);
const ctx: CutCtx = { duration: 20, picCount: 4, swapEvery: (m, h) => picSwapEvery(picTriggerFromHits(h ?? "kick"), m), beats: (h) => (h === "snare" ? snare : kick) };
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
  // mayhem 0.45 + kick → every kick (v0.26): first kick at 0.25 → pic 1
  expect(cuts[1]).toEqual({ t: 0.25, pic: 1 });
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
  expect(tpl.slots[1]!.startBar).toBe("1.1"); // first kick cut at 0.25
  expect(tpl.looks.map((l) => [l.preset, l.start, l.end])).toEqual([["ghost-peel", 0, 4.1], ["color-peel", 4.1, 15], ["holo-drift", 15, 20]]);
  expect(tpl.effects.find((e) => e.type === "freeze")).toMatchObject({ t: 12, until: 13.5 });
  expect(tpl.effects.find((e) => e.type === "burst")?.t).toBe(6);
  mkdirSync("tests/fixtures", { recursive: true });
  writeFileSync("tests/fixtures/sample.rmtemplate.json", JSON.stringify(tpl, null, 1) + "\n");
});

import { parseTemplate, templateToTake, songWarnings, overlayLyrics, cardKey, card916 } from "../src/template";
import { lyricAt, punch } from "../src/take";
import { readFileSync, existsSync } from "node:fs";
const REAL = "/workspace/lyric-cards/rust-belt-halo/preset/rust-belt-halo.rmtemplate.json";
const base = sampleTake.start;

test("import: lyric slots become locked lyric cards; round-trips through Export Template", () => {
  const tpl = buildTemplate({ take: sampleTake, songName: "Test Song", grid, ctx, fps: 30, appVersion: "t", presetName: (i) => i, now: new Date(0) });
  // add two lyric cards to the take and export
  const withLyr = { ...sampleTake, lyrics: [{ id: 900, start: 5, end: 6.5, words: "hold on", card: "cards/001-hold-on.png" }, { id: 901, start: 9, end: 9.4, words: "go", card: "cards/002-go.png", background: "#000000" }], lyricsLocked: true };
  const t2 = buildTemplate({ take: withLyr, songName: "Test Song", grid, ctx, fps: 30, appVersion: "t", presetName: (i) => i, now: new Date(0) });
  const s = t2.slots;
  for (let i = 0; i + 1 < s.length; i++) expect(s[i]!.end).toBeCloseTo(s[i + 1]!.start, 6);
  expect(s[0]!.start).toBe(0); expect(s[s.length - 1]!.end).toBe(20);
  const ly = s.filter((x) => x.type === "lyric");
  expect(ly.map((x) => [x.start, x.end, x.words, x.locked])).toEqual([[5, 6.5, "hold on", true], [9, 9.4, "go", true]]);
  expect(s.every((x, i) => x.n === i + 1)).toBe(true);
  // import it back
  const p = parseTemplate(JSON.stringify(t2));
  const tk = templateToTake(p, { song: "Test Song", name: "x", picCount: 4, base });
  expect(tk.lyrics!.map((l) => [l.start, l.end, l.words, l.card])).toEqual([[5, 6.5, "hold on", "cards/001-hold-on.png"], [9, 9.4, "go", "cards/002-go.png"]]);
  expect(tk.lyricsLocked).toBe(true);
  expect(lyricAt(tk.lyrics, 5)!.words).toBe("hold on"); expect(lyricAt(tk.lyrics, 6.5)).toBeNull(); expect(lyricAt(tk.lyrics, 9.2)!.words).toBe("go");
  // looks replay
  expect(tk.start.preset).toBe("ghost-peel"); expect(tk.events.filter((e) => e.type === "preset").map((e) => [e.t, e.v])).toEqual([[4.1, "color-peel"], [15, "holo-drift"]]);
  // re-export the imported take: same lyric slots and same picture cuts outside them
  const t3 = buildTemplate({ take: tk, songName: "Test Song", grid, ctx, fps: 30, appVersion: "t", presetName: (i) => i, now: new Date(0) });
  expect(t3.slots.filter((x) => x.type === "lyric").map((x) => [x.start, x.end, x.words])).toEqual(ly.map((x) => [x.start, x.end, x.words]));
  expect(t3.slots.filter((x) => x.type !== "lyric").map((x) => [x.start, x.pic])).toEqual(s.filter((x) => x.type !== "lyric").map((x) => [x.start, x.pic]));
  void tpl;
});

test("punch-in never touches lyric cards", () => {
  const tk = { ...sampleTake, lyrics: [{ id: 1, start: 2, end: 3, words: "a", card: "a.png" }] };
  const ev = punch(tk, 0, 20, []);
  expect(ev.length).toBe(0); expect(tk.lyrics.length).toBe(1);
});

test("song mismatch warnings + card names", () => {
  const t = { song: { name: "Rust Belt Halo", duration: 141.24 } } as any;
  expect(songWarnings(t, "rust-belt-halo", 141.3)).toEqual([]);
  expect(songWarnings(t, "Other Song", 100).length).toBe(2);
  expect(cardKey("cards/001-Smokestack.png")).toBe("001-smokestack.png"); expect(card916("cards/001-x.png")).toBe("001-x_9x16.png");
  expect(() => parseTemplate("{}")).toThrow(); expect(() => parseTemplate(JSON.stringify({ format: "redacted.liveTemplate", version: 2, slots: [] }))).toThrow();
});

test.if(existsSync(REAL))("real Rust Belt Halo preset: 36 locked lyric cards at their times", () => {
  const p = parseTemplate(readFileSync(REAL, "utf8"));
  const tk = templateToTake(p, { song: "Rust Belt Halo", name: "x", picCount: 10, base });
  const src = p.slots.filter((s) => s.type === "lyric");
  expect(tk.lyrics!.length).toBe(36); expect(src.length).toBe(36);
  for (const s of src) { expect(lyricAt(tk.lyrics, s.start + 0.001)!.words).toBe(s.words!); }
  expect(lyricAt(tk.lyrics, 10)).toBeNull();
  const out = overlayLyrics([{ n: 1, start: 0, end: p.song.duration, length: p.song.duration, startBar: "", endBar: "", pic: 0 }], tk.lyrics!, true, () => "");
  expect(out.filter((s) => s.type === "lyric").length).toBe(36);
});

import { onsetEnvelope, findShift } from "../src/align";
import { shiftLyrics, lyricHold } from "../src/take";
test("auto-align finds a 1.5 s lead-in", () => {
  const sr = 8000, n = sr * 30, x = new Float32Array(n);
  let r = 7; const rnd = () => ((r = (r * 1103515245 + 12345) >>> 0) / 4294967296) - 0.5;
  for (let k = 0; k < 60; k++) { const at = Math.floor((0.3 + k * 0.41 + (k % 3) * 0.07) * sr); for (let i = 0; i < 800 && at + i < n; i++) x[at + i] = rnd() * Math.exp(-i / 300); }
  const y = new Float32Array(n + sr * 1.5); y.set(x, sr * 1.5);
  const r1 = findShift(onsetEnvelope(x, sr), onsetEnvelope(y, sr));
  expect(Math.abs(r1.shift - 1.5)).toBeLessThan(0.011); expect(r1.score).toBeGreaterThan(0.5);
});
test("open slots get seeded random pictures; lyrics shift + hold", () => {
  const tpl = parseTemplate(JSON.stringify({ format: "redacted.liveTemplate", version: 1, take: { seed: 3 }, song: { name: "s", duration: 10 }, slots: [
    { n: 1, start: 0, end: 2, pic: -1, type: "picture" }, { n: 2, start: 2, end: 3, pic: -1, type: "lyric", words: "a", card: "a.png" }, { n: 3, start: 3, end: 10, pic: -1, type: "picture" }] }));
  const a = templateToTake(tpl, { song: "s", name: "x", picCount: 5, base }), b = templateToTake(tpl, { song: "s", name: "x", picCount: 5, base });
  const pe = a.events.filter((e) => e.type === "pic"); expect(pe.length).toBe(2); expect(a.start.cycle).toBe(true);
  expect(pe.map((e) => e.v)).toEqual(b.events.filter((e) => e.type === "pic").map((e) => e.v));
  shiftLyrics(a, 0.25); expect(a.lyrics![0]!.start).toBe(2.25); expect(a.lyrics![0]!.end).toBe(3.25); expect(a.lyricShift).toBe(0.25);
  expect(lyricHold(a.lyrics, 5)!.words).toBe("a"); expect(lyricHold(a.lyrics, 1)).toBeNull();
});

import { cycleSteps } from "../src/hits";
test("cycleSteps helper still fills drum-less gaps (used by Every beat mode path tests)", () => {
  const g = { bpm: 120, offset: 0.1, period: 0.5, perBar: 4 };
  const kicks = [20, 20.5, 21, 21.5];
  const s = cycleSteps(kicks, g, 30);
  expect(s.filter((t) => t < 20).length).toBeGreaterThan(30); // intro has grid steps
  for (const k of kicks) expect(s).toContain(k);
  for (let i = 1; i < s.length; i++) expect(s[i]!).toBeGreaterThan(s[i - 1]!);
  expect(s.filter((t) => t > 20 && t < 21.5).length).toBe(2); // no fill where kicks are dense
});

import { applyToggles, toggleList, hasToggles } from "../src/template";
{
  const base: any = {
    format: "redacted.liveTemplate", version: 1, app: { name: "redactedLive", version: "0.22.0" }, createdAt: "", fps: 25,
    song: { name: "s", duration: 10, bpm: 120, grid: { bpm: 120, offset: 0, period: 0.5, perBar: 4 } }, take: { name: "t", seed: 1 },
    pictures: { count: 1, names: ["a_warm.mp4"] },
    slots: [
      { n: 1, start: 0, end: 5, length: 5, startBar: "", endBar: "", pic: 0, picName: "a_warm.mp4", id: "base-1", group: "base" },
      { n: 2, start: 5, end: 6, length: 1, startBar: "", endBar: "", pic: -1, type: "lyric", card: "cards/w.png", id: "word-1", group: "words" },
      { n: 3, start: 6, end: 7, length: 1, startBar: "", endBar: "", pic: -1, type: "lyric", card: "cards/h.png", id: "cue-1", group: "cues", enabled: false },
    ],
    looks: [{ preset: "color-peel", name: "Color Peel", start: 0, end: 10, startBar: "", id: "look-1" }],
    effects: [{ type: "burst", t: 6, bar: "", id: "burst-1" }],
    toggles: { grade: { label: "Warm", enabled: true, on: "_warm.", off: "_raw." }, cues: { label: "Cues", enabled: true } },
  };
  test("toggles: lists groups and items, all on unless the file says off", () => {
    expect(hasToggles(base)).toBe(true);
    const { groups, items } = toggleList(base);
    expect(groups.map((g) => g.key).sort()).toEqual(["base", "bursts", "cues", "grade", "looks", "words"]);
    expect(items.find((i) => i.key === "cue-1")!.enabled).toBe(false);
  });
  test("toggles: keeps everything enabled by default and drops enabled:false", () => {
    const t = applyToggles(base);
    expect(t.slots.map((s) => s.id)).toEqual(["base-1", "word-1"]);
    expect(t.looks.length).toBe(1); expect(t.effects.length).toBe(1);
  });
  test("toggles: switches groups and single items off, and back on", () => {
    const t = applyToggles(base, new Set(["words", "bursts", "look-1"]), new Set(["cue-1"]));
    expect(t.slots.map((s) => s.id)).toEqual(["base-1", "cue-1"]);
    expect(t.effects.length).toBe(0); expect(t.looks.length).toBe(0);
  });
  test("toggles: grade off swaps media names", () => {
    const t = applyToggles(base, new Set(["grade"]));
    expect(t.slots[0]!.picName).toBe("a_raw.mp4"); expect(t.pictures.names[0]).toBe("a_raw.mp4");
  });
}
