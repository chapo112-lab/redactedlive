import { test, expect } from "bun:test";
import { decodeGif, gifFrameAt } from "../src/gif";
import { makeZip, crc32 } from "../src/zip";
import { buildProject, PROJECT_FORMAT } from "../src/moshproject";

const fx = async (n: string) => new Uint8Array(await Bun.file(import.meta.dir + "/fixtures/" + n).arrayBuffer());

test("GIF decodes every frame with delays and disposal", async () => {
  const g = decodeGif(await fx("ball_24f.gif"));
  expect([g.w, g.h, g.frames.length]).toEqual([320, 180, 24]);
  expect(g.dur).toBeCloseTo(2.4, 5);
  const t = decodeGif(await fx("trans_10f.gif"));
  const o = (100 * t.w + 10) * 4;
  expect(t.frames[0]!.rgba[o + 3]).toBe(255);
  expect(t.frames[9]!.rgba[o + 3]).toBe(0); // disposed to background
  expect(gifFrameAt([0, 0.1, 0.2, 0.3], 0.25)).toBe(2);
});
test("zip is a valid stored archive", () => {
  const z = makeZip([{ name: "a.txt", data: new TextEncoder().encode("hello") }]);
  expect(new DataView(z.buffer).getUint32(0, true)).toBe(0x04034b50);
  expect(crc32(new TextEncoder().encode("hello"))).toBe(0x3610a686);
});
test("project links slots to original media with trims", () => {
  const tpl: any = { format: "redacted.liveTemplate", version: 1, song: { name: "s", duration: 10 }, slots: [{ n: 1, start: 0, end: 2, pic: 1 }, { n: 2, start: 2, end: 4, pic: 0, type: "lyric", card: "001-x.png" }], looks: [], effects: [] };
  const p = buildProject({ template: tpl, take: { name: "t" } as any, media: [{ name: "a.png" }, { name: "b.gif", kind: "gif", dur: 2.4, trim: { a: 0.5, b: 1.5 } }], song: { name: "s.mp3", file: "s.mp3" }, cards: ["001-x.png"], appVersion: "0.16.0" });
  expect(p.format).toBe(PROJECT_FORMAT);
  expect(p.template.slots[0]!.media).toBe("media/02-b.gif");
  expect(p.media[1]!.kind).toBe("gif");
  expect(p.song.file).toBe("song/s.mp3");
  expect(p.template.slots[1]!.media).toBeUndefined();
  expect(p.cards).toEqual(["cards/001-x.png"]);
});
