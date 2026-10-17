/**
 * Word Shapes: 1–3 typed words drawn as big letter shapes made of tiny
 * characters (the words themselves), in the Grok Bot Static palette and fit.
 */
import { FIT } from "./fitcard";
const PALETTES: [string, string][] = [["#ff00aa", "#ffd1f0"], ["#78ff00", "#eaffc2"], ["#00e6ff", "#d9fbff"], ["#ffffff", "#c9c2ff"], ["#ff3fb4", "#00e6ff"]];

export function wordShapes(text: string, n = 5): HTMLCanvasElement[] {
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 3);
  if (!words.length) return [];
  const out: HTMLCanvasElement[] = [];
  const variants = [words.join(" "), ...words];
  for (let v = 0; v < n; v++) {
    const label = variants[v % variants.length]!.toUpperCase();
    out.push(render(label, words.join(" ").toUpperCase(), PALETTES[v % PALETTES.length]!));
  }
  return out;
}

function render(label: string, fillText: string, [c0, c1]: [string, string]) {
  const S = FIT.size;
  // 1) mask: the label, as big as the fit rules allow (longest side 0.59 S).
  const m = document.createElement("canvas"); m.width = m.height = S;
  const mc = m.getContext("2d", { willReadFrequently: true })!;
  const lines = label.length > 9 && label.includes(" ") ? label.split(" ") : [label];
  mc.font = `900 100px "Arial Black", Impact, system-ui, sans-serif`;
  const widest = Math.max(...lines.map((l) => mc.measureText(l).width));
  const lh = 1.0; let px = (FIT.ratio * S) / Math.max(widest / 100, lines.length * lh);
  mc.font = `900 ${px}px "Arial Black", Impact, system-ui, sans-serif`;
  mc.fillStyle = "#fff"; mc.textAlign = "center"; mc.textBaseline = "middle";
  const top = S * FIT.cy - ((lines.length - 1) * px * lh) / 2;
  lines.forEach((l, i) => mc.fillText(l, S / 2, top + i * px * lh));
  const md = mc.getImageData(0, 0, S, S).data;
  // 2) fill the mask with tiny characters from the words.
  const o = document.createElement("canvas"); o.width = o.height = S;
  const c = o.getContext("2d")!;
  const cell = Math.max(9, Math.round(S / 90)), chars = fillText.replace(/\s+/g, "") || "#";
  c.font = `bold ${Math.round(cell * 1.15)}px ui-monospace, Menlo, monospace`; c.textAlign = "center"; c.textBaseline = "middle";
  const g = c.createLinearGradient(0, S * 0.2, S, S * 0.8); g.addColorStop(0, c0); g.addColorStop(1, c1);
  c.shadowColor = c0; c.shadowBlur = cell * 0.8; c.fillStyle = g;
  let k = 0;
  for (let y = cell / 2; y < S; y += cell) for (let x = cell / 2; x < S; x += cell * 0.8) {
    if (md[(Math.round(y) * S + Math.round(x)) * 4 + 3]! > 128) c.fillText(chars[k++ % chars.length]!, x, y);
  }
  return o;
}
