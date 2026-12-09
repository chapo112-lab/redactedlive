import { describe, expect, test } from "bun:test";
import { LAYER_COUNT, MAX_LAYERS, MATRIX_COLS, TIKTOK_MAX_SEC, frameSize } from "../src/next/settings";
import { classicEntries, importEntries, isNextKey, memoryStore, saveBackupRecord } from "../src/next/storage";
import { checkFlash } from "../src/next/flash";
import { EXPORT_FLAGS, EXPORT_PRESETS, clampRange, needsAacConvert } from "../src/next/export-plan";
import { activeHeavy, cardDrive, freshCards, glitchMask, type DriveIn, type FxCard } from "../src/next/fx";
import {
  BlockIndex, bakeLightShow, blocksFromTake, bounceX, buildCheckpoints, buildPyramid, clipsAt,
  columnPeaks, defaultLayers, emptyLight, gapFill, glitchSwapAmount, makePerfMoves, patternPlace,
  replaceClassicBlocks, seriesOrder, sideGain, takesFromBackup, tapBpm, newBlockId, type TlBlock,
} from "../src/next/edit";
import { exportFolder, safeFileName, saveExport, assertInside } from "../scripts/export-paths.mjs";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const quiet: DriveIn = { kick: 0, snare: 0, bass: 0, guitar: 0, vocals: 0, energy: 0, hit: 0, beat: false };
const loud: DriveIn = { kick: 1, snare: 0.8, bass: 0.9, guitar: 0.7, vocals: 0.6, energy: 0.8, hit: 1, beat: true };

describe("Next storage stays off Classic's keys", () => {
  test("import copies and leaves Classic bytes alone", () => {
    const store = memoryStore({
      "redactedlive.takes.Valerie": "[{\"name\":\"take\"}]",
      "redactedlive.votes": "{\"soft-flash\":\"keep\"}",
      "rlnext.project": "{\"version\":1}",
    });
    const before = classicEntries(store).map(([k, v]) => k + "=" + v).sort();
    const result = importEntries(store, classicEntries(store));
    const after = classicEntries(store).map(([k, v]) => k + "=" + v).sort();
    expect(after).toEqual(before);
    expect(result.classicBefore).toBe(result.classicAfter);
    expect(store.getItem("rlnext.import.redactedlive.takes.Valerie")).toBe("[{\"name\":\"take\"}]");
    expect(store.getItem("redactedlive.takes.Valerie")).toBe("[{\"name\":\"take\"}]");
    expect(result.takes).toBe(1);
    const id = saveBackupRecord(store, classicEntries(store), 5);
    expect(isNextKey(id)).toBe(true);
    expect(store.getItem("redactedlive.takes.Valerie")).toBe("[{\"name\":\"take\"}]");
  });
});

describe("flash check", () => {
  test("a gentle move passes", () => {
    const luma = Array.from({ length: 60 }, (_, i) => 0.45 + 0.05 * Math.sin(i / 10));
    const r = checkFlash(luma, 30);
    expect(r.hard).toBe(false);
  });
  test("a white cut fails and would block the save", () => {
    const luma = Array.from({ length: 30 }, () => 0.3);
    luma[10] = 0.98;
    const r = checkFlash(luma, 30);
    expect(r.hard).toBe(true);
    expect(r.whiteCuts).toBeGreaterThan(0);
    expect(r.message).toContain("Nothing was saved");
  });
  test("a strobe fails", () => {
    const luma = Array.from({ length: 30 }, (_, i) => (i % 2 ? 0.1 : 0.9));
    expect(checkFlash(luma, 30).hard).toBe(true);
  });
});

describe("export rules", () => {
  test("no watermark and no ending", () => {
    expect(EXPORT_FLAGS.watermark).toBe(false);
    expect(EXPORT_FLAGS.ending).toBe(false);
  });
  test("TikTok stays at or under 59 seconds and 4:5 exists", () => {
    const tik = EXPORT_PRESETS.find((p) => p.id === "tiktok")!;
    expect(tik.maxSec).toBe(TIKTOK_MAX_SEC);
    const range = clampRange(0, 90, tik.maxSec);
    expect(range.end - range.start).toBeLessThanOrEqual(59);
    expect(range.trimmed).toBe(true);
    expect(EXPORT_PRESETS.some((p) => p.id === "4:5")).toBe(true);
    expect(frameSize("4:5", true).w % 2).toBe(0);
  });
  test("Opus needs an AAC convert, AAC does not", () => {
    expect(needsAacConvert("opus")).toBe(true);
    expect(needsAacConvert("aac")).toBe(false);
    expect(needsAacConvert("none")).toBe(true);
  });
});

describe("effects", () => {
  test("four layers to start, eight is the later cap", () => {
    expect(LAYER_COUNT).toBe(4);
    expect(MAX_LAYERS).toBe(8);
    expect(MATRIX_COLS).toBe(8);
    expect(defaultLayers().filter((l) => l.on)).toHaveLength(1);
  });
  test("CLEAN silences every card and the switches stay put", () => {
    const cards = freshCards([{ id: "soft-flash", name: "Soft Flash" }, { id: "electric-edge", name: "Electric Edge" }]);
    const soft = cards.find((c) => c.presetId === "soft-flash")!;
    soft.on = true;
    expect(cardDrive(soft, true, loud, 1)).toBe(0);
    expect(soft.on).toBe(true);
    expect(cardDrive(soft, false, loud, 1)).toBeGreaterThan(0);
    expect(activeHeavy(cards, true)).toBeNull();
  });
  test("an effect that is on keeps moving, and static never covers the picture", () => {
    const card: FxCard = { id: "real-static", name: "Real static", group: "new", kind: "static", on: true, amount: 1, reacts: "energy", layer: "all" };
    const values = Array.from({ length: 40 }, (_, i) => cardDrive(card, false, quiet, i * 0.2));
    expect(values.some((v) => v > 0.02)).toBe(true);
    expect(Math.max(...values)).toBeLessThanOrEqual(0.45);
    const masks = Array.from({ length: 20 }, (_, i) => glitchMask(i * 0.85 + 0.1, 1));
    expect(masks.some((v) => v <= 0.08)).toBe(true);
    expect(Math.max(...masks)).toBeLessThanOrEqual(0.42);
  });
});

describe("picture gaps and patterns", () => {
  test("an empty gap uses the set, a held word, or a color, never a title", () => {
    const random = gapFill({ covered: false, clipIds: ["a", "b"], lastWord: "hello", mode: "random", t: 1.2 });
    expect(random.clipId === "a" || random.clipId === "b").toBe(true);
    expect(gapFill({ covered: false, clipIds: ["a", "b"], lastWord: "hello", mode: "random", t: 1.2 }).clipId).toBe(random.clipId);
    const word = gapFill({ covered: false, clipIds: [], lastWord: "stay", mode: "hold-word", t: 3 });
    expect(word.kind).toBe("word");
    expect(word.word).toBe("stay");
    const color = gapFill({ covered: false, clipIds: [], lastWord: null, mode: "random", t: 1 });
    expect(color.kind).toBe("color");
    expect(JSON.stringify(color)).not.toContain("redactedLive");
  });
  test("numbered names stay in series order", () => {
    expect(seriesOrder([{ name: "10 b" }, { name: "2 a" }, { name: "1 c" }]).map((x) => x.name)).toEqual(["1 c", "2 a", "10 b"]);
  });
  test("patterns walk and the cut crossfader is only full A or full B", () => {
    expect(patternPlace("diagonal", 0, 4).spot).toBe("tl");
    expect(patternPlace("corners", 2, 4).spot).toBe("br");
    expect(sideGain("A", 0.2, "cut")).toBe(1);
    expect(sideGain("B", 0.2, "cut")).toBe(0);
    expect(sideGain("A", 0.8, "cut")).toBe(0);
    expect(glitchSwapAmount("glitch", 0.5, 1.2, 1)).toBeLessThanOrEqual(0.35);
    expect(glitchSwapAmount("fade", 0.5, 1.2, 1)).toBe(0);
  });
});

describe("timeline speed", () => {
  test("only the visible blocks are returned", () => {
    const blocks: TlBlock[] = [];
    for (let i = 0; i < 2000; i++) blocks.push({ id: i + 1, lane: "L1", t: i * 0.1, dur: 0.08, label: "x" });
    const index = new BlockIndex();
    index.rebuild(blocks);
    const view = index.inView("L1", 10, 12);
    expect(view.length).toBeLessThan(40);
    expect(view.every((b) => b.t + b.dur >= 10 && b.t <= 12)).toBe(true);
  });
  test("8 layers, 2000 moves and 500 pictures stay under 16 ms to scrub", () => {
    const layers = 8, moves = 2000, pics = 500, dur = 180;
    const list = makePerfMoves(layers, moves, pics, dur);
    const cps = buildCheckpoints(list, layers, 64);
    const samples: number[] = [];
    for (let i = 0; i < 60; i++) {
      const t = ((i * 47) % 1000) / 1000 * dur;
      const a = performance.now();
      const got = clipsAt(list, t, cps, layers);
      samples.push(performance.now() - a);
      expect(got.length).toBe(layers);
    }
    samples.sort((a, b) => a - b);
    const median = samples[samples.length >> 1]!;
    console.log("next scrub median ms", median.toFixed(3), "max", samples[samples.length - 1]!.toFixed(3));
    expect(median).toBeLessThan(16);
  });
  test("waveform columns do not reread the whole song", () => {
    const peaks = new Float32Array(20000);
    for (let i = 0; i < peaks.length; i++) peaks[i] = (i % 10) / 10;
    const levels = buildPyramid(peaks, 0.01);
    const a = performance.now();
    const cols = columnPeaks(levels, 10, 20, 400);
    const ms = performance.now() - a;
    expect(cols).toHaveLength(400);
    expect(ms).toBeLessThan(16);
  });
});

describe("classic takes copy into blocks", () => {
  test("lyrics, nudges and pictures come across as a copy", () => {
    const json = JSON.stringify([{
      version: 1, name: "A", song: "S", seed: 1,
      start: { preset: "clean-story", pic: 0, held: [], freeze: false, static: false, mayhem: 0.4, cycle: false, bloom: false, hits: "kick" },
      events: [{ id: 1, t: 1, type: "pic", v: 2 }, { id: 2, t: 2, type: "preset", v: "soft-flash" }],
      lyrics: [{ id: 3, start: 1, end: 2, words: "stay", card: "a.png" }],
      nudges: [{ id: 4, a: 0, b: 1, fx: "hum", amt: 0.5, on: true }],
    }]);
    const takes = takesFromBackup([["redactedlive.takes.S", json]]);
    const blocks = blocksFromTake(takes[0]!);
    expect(blocks.some((b) => b.words === "stay" && b.fromClassic)).toBe(true);
    expect(blocks.some((b) => b.nudge === "hum")).toBe(true);
    const kept: TlBlock = { id: newBlockId(), lane: "L2", t: 0, dur: 1, label: "mine" };
    const next = replaceClassicBlocks([kept, ...blocks], blocks);
    expect(next.filter((b) => b.label === "mine")).toHaveLength(1);
    expect(next.filter((b) => b.fromClassic).length).toBe(blocks.length);
  });
  test("tap bpm and light show blocks", () => {
    expect(tapBpm([0, 0.5, 1, 1.5])).toBe(120);
    const lanes = { ...emptyLight(), kick: "pic" };
    const blocks = bakeLightShow([{ band: "kick", t: 1 }, { band: "kick", t: 1.05 }, { band: "kick", t: 2 }], lanes, 10);
    expect(blocks.length).toBe(2);
  });
  test("auto bounce eases and does not jump to white", () => {
    const x = bounceX([1, 2, 3], 1.05);
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThanOrEqual(1);
  });
});

describe("export folder", () => {
  test("files land inside the export folder and names cannot escape it", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rlnext-"));
    try {
      expect(safeFileName("../../etc/passwd")).not.toContain("/");
      expect(safeFileName("My Song")).toBe("My Song.mp4");
      const saved = saveExport(new Uint8Array([1, 2, 3]), "clip.mp4", { ...process.env, REDACTED_EXPORT_DIR: dir });
      expect(readFileSync(saved.path)).toEqual(Buffer.from([1, 2, 3]));
      expect(saved.folder).toBe(dir);
      expect(() => assertInside(dir, path.join(dir, "..", "nope.mp4"))).toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("Mac uses Movies and Linux uses Videos", () => {
    expect(exportFolder("darwin", "/Users/kevin", {})).toBe("/Users/kevin/Movies/redactedLive");
    expect(exportFolder("linux", "/home/kevin", {})).toBe("/home/kevin/Videos/redactedLive");
  });
});
