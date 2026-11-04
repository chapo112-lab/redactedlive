import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { decodeGif, gifFrameAt } from "../src/gif";
import {
  allFramesReady, cycleIndex, nextFramesToWarm, stepsBetween, swapFlashLeft, warmOrder,
} from "../src/gifswap";

const fx = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/${n}`));

describe("gif beat-swap preload plan", () => {
  test("decodes 2–3 animated GIFs and warms every frame before a synthetic beat cycle", () => {
    const files = ["ball_24f.gif", "trans_10f.gif", "UPPER.GIF"];
    const gifs = files.map((n) => {
      const g = decodeGif(fx(n));
      expect(g.frames.length).toBeGreaterThanOrEqual(2);
      const starts: number[] = [];
      let t = 0;
      for (const fr of g.frames) { starts.push(t); t += fr.delay; }
      return { name: n, n: g.frames.length, starts, ready: g.frames.map(() => false) as boolean[], dur: t };
    });

    // Same budget the live app uses: 3 uploads/tick, current + next first.
    for (let tick = 0; tick < 500; tick++) {
      const cur = 0, next = cycleIndex(cur, 1, gifs.length);
      let budget = 3;
      for (const pi of warmOrder(gifs.length, cur, next)) {
        if (budget < 1) break;
        const g = gifs[pi]!;
        for (const fi of nextFramesToWarm(g.ready, 0, budget)) { g.ready[fi] = true; budget--; }
      }
      if (gifs.every((g) => allFramesReady(g.ready))) break;
    }
    expect(gifs.every((g) => allFramesReady(g.ready))).toBe(true);

    // Synthetic kicks every 0.5 s; swap every beat. Cuts are index-only — frames already ready.
    const beats = Array.from({ length: 16 }, (_, i) => 0.25 + i * 0.5);
    const seen = new Set<number>();
    let prev = -1, swaps = 0;
    for (const t of beats) {
      const n = stepsBetween(beats, 0, t, 1);
      const want = cycleIndex(0, n, gifs.length);
      expect(allFramesReady(gifs[want]!.ready)).toBe(true);
      const g = gifs[want]!;
      const fi = gifFrameAt(g.starts, t % Math.max(0.05, g.dur));
      expect(g.ready[fi]).toBe(true);
      if (want !== prev) { if (prev >= 0) swaps++; prev = want; seen.add(want); }
    }
    expect(swaps).toBeGreaterThanOrEqual(gifs.length);
    expect(seen.size).toBe(gifs.length);
  });

  test("nextFramesToWarm prefers frame 0 then the playhead", () => {
    const ready = [false, false, false, false, false];
    expect(nextFramesToWarm(ready, 3, 2)).toEqual([0, 3]);
    ready[0] = true; ready[3] = true;
    expect(nextFramesToWarm(ready, 3, 2)).toEqual([4, 1]);
    expect(allFramesReady(ready)).toBe(false);
    ready[1] = ready[2] = ready[4] = true;
    expect(allFramesReady(ready)).toBe(true);
    expect(nextFramesToWarm(ready, 0, 3)).toEqual([]);
  });

  test("cycleIndex and stepsBetween match beat-cycle math", () => {
    expect(cycleIndex(0, 1, 3)).toBe(1);
    expect(cycleIndex(2, 1, 3)).toBe(0);
    expect(cycleIndex(1, 5, 3)).toBe(0);
    const beats = [0.5, 1, 1.5, 2, 2.5];
    expect(stepsBetween(beats, 0, 2.0, 1)).toBe(4);
    expect(stepsBetween(beats, 0, 2.0, 2)).toBe(2);
    expect(stepsBetween(beats, 1.0, 1.0, 1)).toBe(0);
  });

  test("swap flash fades in under ~140 ms", () => {
    expect(swapFlashLeft(1000, 1000, 140)).toBe(140);
    expect(swapFlashLeft(1070, 1000, 140)).toBe(70);
    expect(swapFlashLeft(1140, 1000, 140)).toBe(0);
    expect(swapFlashLeft(900, 1000, 140)).toBe(0);
  });

  test("warmOrder puts current and next ahead of the rest of the pool", () => {
    expect(warmOrder(4, 2, 3)).toEqual([2, 3, 0, 1]);
    expect(warmOrder(3, 0, 1)).toEqual([0, 1, 2]);
  });
});
