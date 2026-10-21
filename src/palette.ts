/**
 * Shared palette module (Edge Glitch first; reusable by any effect).
 * Pure TS, no DOM except the optional storage/eyedropper helpers.
 *  - PALETTE_PRESETS: named palettes (Kevin's magenta/cyan/blue default first)
 *  - extractPalette(): k-means on RGBA pixels (source frame, clip, or a dropped reference picture)
 *  - pickColor(): eyedropper on an RGBA buffer
 *  - paletteAt(): palette cycling over time or on beats, comfort-capped (< 3 changes per second)
 *  - savePalette()/loadPalettes(): custom palettes persisted in localStorage
 */
export type RGB = [number, number, number];
export interface Palette { id: string; name: string; colors: string[] }

export const PALETTE_PRESETS: Palette[] = [
	{ id: "edge", name: "Edge (magenta / cyan / blue)", colors: ["#ff2bd6", "#22e6ff", "#3a5bff"] },
	{ id: "chrome", name: "Chrome", colors: ["#f4f6fa", "#9aa6b8", "#5c6b80", "#d8e4ff"] },
	{ id: "riso", name: "Riso pink / blue", colors: ["#ff48b0", "#0078bf", "#ffe800"] },
	{ id: "vogue", name: "Vogue mono", colors: ["#ffffff", "#b5b5b5", "#202020"] },
	{ id: "acid", name: "Acid", colors: ["#c6ff00", "#00ff9c", "#ff00e1"] },
	{ id: "sunset", name: "Sunset", colors: ["#ff5e3a", "#ff2a68", "#ffb03a", "#7a2bff"] },
	{ id: "rgb", name: "Classic RGB", colors: ["#ff0000", "#00ff00", "#0044ff"] },
	{ id: "vapor", name: "Vapor", colors: ["#ff71ce", "#01cdfe", "#05ffa1", "#b967ff"] },
	{ id: "blood", name: "Blood / bone", colors: ["#c1121f", "#fdf0d5", "#780000"] },
];
export const MAX_PAL = 6;
/** Palette changes never happen faster than this (seconds): < 3 per second. */
export const MIN_CYCLE_GAP = 0.4;

export function hexToRgb(h: string): RGB {
	const s = h.replace("#", "").padEnd(6, "0");
	return [parseInt(s.slice(0, 2), 16) || 0, parseInt(s.slice(2, 4), 16) || 0, parseInt(s.slice(4, 6), 16) || 0];
}
export function rgbToHex([r, g, b]: RGB): string {
	return "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
}

/** k-means palette from RGBA pixels. Skips near-transparent pixels; prefers vivid clusters when `vivid`. */
export function extractPalette(rgba: ArrayLike<number>, k = 4, vivid = true, seed = 7): string[] {
	const pts: RGB[] = [];
	const n = Math.floor(rgba.length / 4);
	const stride = Math.max(1, Math.floor(n / 4000));
	for (let i = 0; i < n; i += stride) if (rgba[i * 4 + 3] > 16) pts.push([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
	if (!pts.length) return PALETTE_PRESETS[0].colors.slice();
	let s = seed >>> 0;
	const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
	// k-means++ init
	const c: RGB[] = [pts[Math.floor(rnd() * pts.length)]];
	const d2 = (a: RGB, b: RGB) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
	while (c.length < Math.min(k, pts.length)) {
		const w = pts.map((p) => Math.min(...c.map((q) => d2(p, q))));
		let t = rnd() * w.reduce((a, b) => a + b, 0);
		let j = 0;
		for (; j < w.length - 1; j++) if ((t -= w[j]) <= 0) break;
		c.push([...pts[j]] as RGB);
	}
	const lab = new Int32Array(pts.length);
	for (let it = 0; it < 12; it++) {
		for (let i = 0; i < pts.length; i++) {
			let best = 0, bd = Infinity;
			for (let j = 0; j < c.length; j++) { const d = d2(pts[i], c[j]); if (d < bd) { bd = d; best = j; } }
			lab[i] = best;
		}
		const sum = c.map(() => [0, 0, 0, 0]);
		for (let i = 0; i < pts.length; i++) { const q = sum[lab[i]]; q[0] += pts[i][0]; q[1] += pts[i][1]; q[2] += pts[i][2]; q[3]++; }
		for (let j = 0; j < c.length; j++) if (sum[j][3]) c[j] = [sum[j][0] / sum[j][3], sum[j][1] / sum[j][3], sum[j][2] / sum[j][3]];
	}
	const count = c.map((_, j) => lab.filter((l) => l === j).length);
	const sat = (p: RGB) => Math.max(...p) - Math.min(...p);
	const order = c.map((_, j) => j).sort((a, b) => (vivid ? sat(c[b]) * Math.sqrt(count[b]) - sat(c[a]) * Math.sqrt(count[a]) : count[b] - count[a]));
	return order.map((j) => rgbToHex(vivid ? boost(c[j]) : c[j]));
}
/** Push a colour toward full saturation / brightness so it glows as a streak. */
function boost([r, g, b]: RGB): RGB {
	const mx = Math.max(r, g, b, 1), mn = Math.min(r, g, b), m = (r + g + b) / 3;
	const k = mx - mn < 24 ? 1 : 1.35;
	const f = (v: number) => m + (v - m) * k;
	const sc = 255 / Math.max(f(r), f(g), f(b), 1);
	return [f(r) * Math.min(sc, 1.6), f(g) * Math.min(sc, 1.6), f(b) * Math.min(sc, 1.6)];
}

/** Eyedropper: colour at (x, y) in a W-wide RGBA buffer, averaged over a small square. */
export function pickColor(rgba: ArrayLike<number>, W: number, H: number, x: number, y: number, r = 2): string {
	let R = 0, G = 0, B = 0, n = 0;
	for (let yy = Math.max(0, y - r); yy <= Math.min(H - 1, y + r); yy++)
		for (let xx = Math.max(0, x - r); xx <= Math.min(W - 1, x + r); xx++) { const i = (yy * W + xx) * 4; R += rgba[i]; G += rgba[i + 1]; B += rgba[i + 2]; n++; }
	return rgbToHex([R / n, G / n, B / n]);
}

export type CycleMode = "off" | "time" | "beat";
/**
 * How far the palette is rotated at time t. "time": `perSec` steps a second (capped < 3/s).
 * "beat": one step per beat, skipping beats closer than MIN_CYCLE_GAP. Returns an integer shift.
 */
export function paletteShift(mode: CycleMode, t: number, perSec = 1, beats: number[] = []): number {
	if (mode === "time") return Math.floor(Math.max(0, t) * Math.min(perSec, 1 / MIN_CYCLE_GAP));
	if (mode === "beat") { let n = 0, last = -1e9; for (const b of beats) { if (b > t) break; if (b - last >= MIN_CYCLE_GAP) { n++; last = b; } } return n; }
	return 0;
}
/** Live beat-driven cycler: call step(now) on each beat; it ignores beats inside the comfort gap. */
export class BeatCycler {
	shift = 0; private last = -1e9;
	step(now: number) { if (now - this.last >= MIN_CYCLE_GAP) { this.shift++; this.last = now; } return this.shift; }
}
/** Palette as flat floats 0..1 for a vec3[MAX_PAL] uniform, rotated by `shift`. */
export function paletteUniform(colors: string[], shift = 0): { data: Float32Array; n: number } {
	const list = (colors.length ? colors : PALETTE_PRESETS[0].colors).slice(0, MAX_PAL);
	const data = new Float32Array(MAX_PAL * 3);
	list.forEach((_, i) => { const c = hexToRgb(list[(i + shift) % list.length]); data.set([c[0] / 255, c[1] / 255, c[2] / 255], i * 3); });
	return { data, n: list.length };
}

const STORE = "redacted.palettes.v1";
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const ls = (): Store | null => (typeof localStorage !== "undefined" ? localStorage : null);
export function loadPalettes(store: Store | null = ls()): Palette[] {
	try { const v = JSON.parse(store?.getItem(STORE) || "[]"); return Array.isArray(v) ? v.filter((p) => p && Array.isArray(p.colors)) : []; } catch { return []; }
}
export function savePalette(name: string, colors: string[], store: Store | null = ls()): Palette {
	const all = loadPalettes(store).filter((p) => p.name !== name);
	const p = { id: "custom-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, colors: colors.slice(0, MAX_PAL) };
	all.push(p); store?.setItem(STORE, JSON.stringify(all)); return p;
}
export function deletePalette(name: string, store: Store | null = ls()) {
	store?.setItem(STORE, JSON.stringify(loadPalettes(store).filter((p) => p.name !== name)));
}
export function findPalette(id: string, store: Store | null = ls()): Palette | undefined {
	return PALETTE_PRESETS.find((p) => p.id === id) ?? loadPalettes(store).find((p) => p.id === id);
}

/** Read any image file (dropped reference picture) into a small RGBA buffer and extract its palette. */
export async function paletteFromFile(file: Blob, k = 4): Promise<string[]> {
	const bmp = await createImageBitmap(file);
	const w = 96, h = Math.max(1, Math.round((96 * bmp.height) / bmp.width));
	const cv = new OffscreenCanvas(w, h); const cx = cv.getContext("2d")!;
	cx.drawImage(bmp, 0, 0, w, h);
	return extractPalette(cx.getImageData(0, 0, w, h).data, k);
}
