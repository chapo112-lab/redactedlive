/**
 * Finds the subject of a frame for the Subject / Edge band masks.
 * Runs entirely on this computer: MediaPipe's DeepLab segmenter (downloaded once
 * from the CDN, then cached by the browser), with an instant brightness-and-edges
 * guess used while it loads, when it can't load (offline), or when a frame hasn't
 * been segmented yet. Masks are small (MASK_W x MASK_H) and kept in GL row order.
 */
export const MASK_W = 256;
export const MASK_H = 144;

/** DeepLab classes that count as a subject: people and animals (not chairs, screens, sofas). */
const SUBJECT_CLASSES = new Set([3, 8, 10, 12, 13, 15, 17]);

const MP_VER = "0.10.14";
const MP_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/vision_bundle.mjs`;
const MP_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}/wasm`;
const MP_MODEL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/deeplab_v3/float32/1/deeplab_v3.tflite";

/** A quick guess at the subject: what stands out in brightness or detail, biggest blob, holes filled. */
export function saliencyMask(rgba: Uint8Array, w: number, h: number): Uint8Array {
	const n = w * h;
	const L = new Float32Array(n);
	let mean = 0;
	for (let i = 0; i < n; i++) {
		L[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) / 255;
		mean += L[i];
	}
	mean /= n;
	const s = new Float32Array(n);
	for (let y = 1; y < h - 1; y++) {
		for (let x = 1; x < w - 1; x++) {
			const i = y * w + x;
			const gx = L[i + 1] - L[i - 1];
			const gy = L[i + w] - L[i - w];
			s[i] = Math.abs(L[i] - mean) + Math.hypot(gx, gy) * 1.5;
		}
	}
	// Blur so detail clumps into areas.
	const b = boxBlur(boxBlur(s, w, h, 2), w, h, 2);
	// Centre bias: subjects tend to sit near the middle.
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const dx = (x / w - 0.5) * 2;
			const dy = (y / h - 0.5) * 2;
			b[y * w + x] *= 1.15 - 0.45 * Math.min(1, dx * dx + dy * dy);
		}
	const sorted = Float32Array.from(b).sort();
	const thr = sorted[Math.floor(n * 0.78)];
	const on = new Uint8Array(n);
	for (let i = 0; i < n; i++) on[i] = b[i] > thr ? 1 : 0;
	const keep = largestBlob(on, w, h);
	fillHoles(keep, w, h);
	const out = new Uint8Array(n);
	for (let i = 0; i < n; i++) out[i] = keep[i] ? 255 : 0;
	return out;
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
	const tmp = new Float32Array(src.length);
	const out = new Float32Array(src.length);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			let a = 0, c = 0;
			for (let k = -r; k <= r; k++) {
				const xx = x + k;
				if (xx >= 0 && xx < w) { a += src[y * w + xx]; c++; }
			}
			tmp[y * w + x] = a / c;
		}
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			let a = 0, c = 0;
			for (let k = -r; k <= r; k++) {
				const yy = y + k;
				if (yy >= 0 && yy < h) { a += tmp[yy * w + x]; c++; }
			}
			out[y * w + x] = a / c;
		}
	return out;
}

function largestBlob(on: Uint8Array, w: number, h: number): Uint8Array {
	const label = new Int32Array(on.length);
	let best = 0, bestSize = 0, next = 0;
	const stack: number[] = [];
	for (let i = 0; i < on.length; i++) {
		if (!on[i] || label[i]) continue;
		next++;
		let size = 0;
		stack.push(i);
		label[i] = next;
		while (stack.length) {
			const p = stack.pop()!;
			size++;
			const x = p % w, y = (p - x) / w;
			const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
			for (const q of nb) if (q >= 0 && on[q] && !label[q]) { label[q] = next; stack.push(q); }
		}
		if (size > bestSize) { bestSize = size; best = next; }
	}
	const out = new Uint8Array(on.length);
	for (let i = 0; i < on.length; i++) out[i] = label[i] === best && best ? 1 : 0;
	return out;
}

function fillHoles(m: Uint8Array, w: number, h: number) {
	// Flood the background from the border; whatever it can't reach is a hole.
	const bg = new Uint8Array(m.length);
	const stack: number[] = [];
	for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
	for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
	while (stack.length) {
		const p = stack.pop()!;
		if (bg[p] || m[p]) continue;
		bg[p] = 1;
		const x = p % w, y = (p - x) / w;
		if (x > 0) stack.push(p - 1);
		if (x < w - 1) stack.push(p + 1);
		if (y > 0) stack.push(p - w);
		if (y < h - 1) stack.push(p + w);
	}
	for (let i = 0; i < m.length; i++) if (!bg[i]) m[i] = 1;
}

/** A cheap fingerprint of a small frame, to cache masks for pictures that repeat. */
export function frameKey(rgba: Uint8Array): string {
	let a = 2166136261;
	for (let i = 0; i < rgba.length; i += 37) a = Math.imul(a ^ rgba[i], 16777619);
	return (a >>> 0).toString(36);
}

type Segmenter = {
	segment: (img: ImageData, cb: (r: { categoryMask?: { getAsUint8Array: () => Uint8Array; close?: () => void } }) => void) => void;
};

let loading: Promise<Segmenter | null> | null = null;
let status: "idle" | "loading" | "ready" | "failed" = "idle";

export function segmenterStatus() {
	return status;
}

function loadSegmenter(): Promise<Segmenter | null> {
	if (loading) return loading;
	status = "loading";
	loading = (async () => {
		try {
			const mp = (await import(/* @vite-ignore */ MP_URL)) as {
				FilesetResolver: { forVisionTasks: (u: string) => Promise<unknown> };
				ImageSegmenter: { createFromOptions: (f: unknown, o: unknown) => Promise<Segmenter> };
			};
			const files = await mp.FilesetResolver.forVisionTasks(MP_WASM);
			const seg = await mp.ImageSegmenter.createFromOptions(files, {
				baseOptions: { modelAssetPath: MP_MODEL, delegate: "CPU" },
				runningMode: "IMAGE",
				outputCategoryMask: true,
				outputConfidenceMasks: false,
			});
			status = "ready";
			return seg;
		} catch (e) {
			console.warn("Subject finder (MediaPipe) unavailable, using the quick guess:", e);
			status = "failed";
			return null;
		}
	})();
	return loading;
}

const cache = new Map<string, Uint8Array>();
const pending = new Set<string>();
const nothing = new Set<string>();
let latest: Uint8Array | null = null;

/** A segmented mask if this frame has one already; otherwise starts segmenting it and returns null. */
export function subjectMaskFor(
	key: string,
	rgba: Uint8Array,
	w: number,
	h: number,
	moving: boolean,
	onReady: (key: string) => void,
): Uint8Array | null {
	const hit = cache.get(key);
	if (hit) return hit;
	// Moving video: one frame at a time through the segmenter, and the newest mask
	// stands in for the frames in between (it trails by a frame or two).
	if (moving && pending.size > 0) return latest;
	if (pending.has(key) || nothing.has(key) || status === "failed" || typeof document === "undefined") return null;
	pending.add(key);
	void loadSegmenter().then((seg) => {
		if (!seg) { pending.delete(key); return; }
		// MediaPipe wants top-down rows; ours are GL order (bottom-up).
		const img = new ImageData(w, h);
		for (let y = 0; y < h; y++) img.data.set(rgba.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
		try {
			seg.segment(img, (r) => {
				const cat = r.categoryMask?.getAsUint8Array();
				if (cat && cat.length === w * h) {
					const out = new Uint8Array(w * h);
					let any = 0;
					for (let y = 0; y < h; y++)
						for (let x = 0; x < w; x++) {
							const v = SUBJECT_CLASSES.has(cat[y * w + x]) ? 255 : 0;
							out[(h - 1 - y) * w + x] = v;
							any += v;
						}
					// Nothing found (no person, animal or object it knows): keep the quick guess.
					if (any > 0) {
						if (cache.size > 300) cache.clear();
						cache.set(key, out);
						latest = out;
					} else nothing.add(key);
				}
				r.categoryMask?.close?.();
			});
		} catch (e) {
			console.warn("Subject finder failed on a frame:", e);
		}
		pending.delete(key);
		onReady(key);
	});
	return moving ? latest : null;
}
