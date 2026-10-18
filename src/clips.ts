/** Clip list (v0.13): virtualized list of pictures/clips with type, duration and per-clip trim handles. */
export interface ClipItem { name: string; kind: "image" | "gif" | "video" | "audio"; dur?: number; url: string; key: string; thumb?: string; frames?: number; bad?: string }
export interface Trim { a: number; b: number }
const TRIM_KEY = "redactedlive.trims";
let trims: Record<string, Trim> = {};
try { trims = JSON.parse(localStorage.getItem(TRIM_KEY) || "{}"); } catch { trims = {}; }
export function getTrim(key: string, dur: number): Trim { const t = trims[key]; return t && t.b > t.a ? { a: Math.max(0, t.a), b: Math.min(dur, t.b) } : { a: 0, b: dur }; }
export function setTrim(key: string, t: Trim) { trims[key] = { a: +t.a.toFixed(3), b: +t.b.toFixed(3) }; localStorage.setItem(TRIM_KEY, JSON.stringify(trims)); }
const ICON = { image: "🖼", gif: "🎞", video: "🎬", audio: "🎵" };
const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const ROW = 68;

export function mountClipList(opts: { items: () => ClipItem[]; thumb: (it: ClipItem) => Promise<string | undefined>; strip?: (it: ClipItem) => string | undefined; onTrim?: (it: ClipItem, t: Trim) => void }) {
  const scroll = document.getElementById("cp-scroll")!, spacer = document.getElementById("cp-spacer")!;
  const zoom: Record<string, number> = {};
  const thumbs = new Map<string, string>(); const pendingThumb = new Set<string>();
  let raf = 0;
  const render = () => {
    raf = 0;
    const items = opts.items(); spacer.style.height = items.length * ROW + "px";
    document.getElementById("cp-count")!.textContent = `${items.length} item${items.length === 1 ? "" : "s"}`;
    const maxDur = Math.max(1, ...items.map((i) => i.dur || 0));
    const first = Math.max(0, Math.floor(scroll.scrollTop / ROW) - 3), last = Math.min(items.length, Math.ceil((scroll.scrollTop + scroll.clientHeight) / ROW) + 3);
    for (const el of [...spacer.children] as HTMLElement[]) { const i = +el.dataset.i!; if (i < first || i >= last || el.dataset.k !== items[i]?.key) el.remove(); }
    const have = new Set([...spacer.children].map((e) => (e as HTMLElement).dataset.i));
    for (let i = first; i < last; i++) {
      if (have.has(String(i))) continue;
      const it = items[i]!, row = document.createElement("div"); row.className = "cp-row"; row.dataset.i = String(i); row.dataset.k = it.key; row.style.top = i * ROW + "px";
      const th = thumbs.get(it.key);
      const timed = it.dur !== undefined && (it.kind === "video" || it.kind === "audio" || it.kind === "gif");
      const film = timed && it.kind === "gif" ? opts.strip?.(it) : undefined;
      row.innerHTML = `<div class="cp-th">${th ? `<img src="${th}" loading="lazy">` : `<span>${ICON[it.kind]}</span>`}</div>
        <div class="cp-meta"><div class="cp-name" title="${it.name}">${ICON[it.kind]} ${it.name}</div><div class="dim small">${it.kind.toUpperCase()} · ${timed ? fmt(it.dur!) + (it.frames ? ` · ${it.frames} frames` : "") : it.kind === "gif" ? (it.bad ? `<span class="cp-bad" title="${it.bad}">⚠ GIF didn't decode: still</span>` : "GIF (shown as a still)") : "still"} <span class="cp-trim"></span></div></div>
        <div class="cp-strip-wrap">${timed ? `<div class="cp-rel" style="width:${Math.max(4, (it.dur! / maxDur) * 100)}%"></div><div class="cp-strip-scroll"><div class="cp-strip"${film ? ` style="background:url(${film}) no-repeat;background-size:100% 100%"` : ""}><div class="cp-sel"></div><i class="cp-h a"></i><i class="cp-h b"></i></div></div>` : ""}</div>
        ${timed ? `<div class="cp-zoom"><button class="ghost zi" title="Zoom in">🔍+</button><button class="ghost zo" title="Zoom out">−</button></div>` : ""}`;
      spacer.appendChild(row);
      if (timed) wireStrip(row, it);
      if (!th && !pendingThumb.has(it.key) && (it.kind === "image" || it.kind === "gif" || it.kind === "video")) {
        pendingThumb.add(it.key);
        void opts.thumb(it).then((u) => { if (u) { thumbs.set(it.key, u); const r = spacer.querySelector(`[data-k="${CSS.escape(it.key)}"] .cp-th`); if (r) r.innerHTML = `<img src="${u}">`; } });
      }
    }
  };
  const wireStrip = (row: HTMLElement, it: ClipItem) => {
    const dur = it.dur!, strip = row.querySelector(".cp-strip") as HTMLElement, sel = row.querySelector(".cp-sel") as HTMLElement, lab = row.querySelector(".cp-trim") as HTMLElement;
    let t = getTrim(it.key, dur);
    const z = zoom[it.key] ?? (dur > 120 ? Math.min(40, dur / 60) : 1);
    strip.style.width = z * 100 + "%";
    const paint = () => { sel.style.left = (t.a / dur) * 100 + "%"; sel.style.width = ((t.b - t.a) / dur) * 100 + "%";
      (row.querySelector(".cp-h.a") as HTMLElement).style.left = (t.a / dur) * 100 + "%"; (row.querySelector(".cp-h.b") as HTMLElement).style.left = (t.b / dur) * 100 + "%";
      lab.textContent = t.a > 0 || t.b < dur ? `· trim ${fmt(t.a)} → ${fmt(t.b)} (${(t.b - t.a).toFixed(1)} s)` : ""; };
    paint();
    for (const side of ["a", "b"] as const) {
      const h = row.querySelector(`.cp-h.${side}`) as HTMLElement;
      h.onpointerdown = (e) => { h.setPointerCapture(e.pointerId); e.preventDefault(); };
      h.onpointermove = (e) => { if (!h.hasPointerCapture(e.pointerId)) return; const r = strip.getBoundingClientRect(); const v = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur;
        if (side === "a") t.a = Math.min(v, t.b - 0.1); else t.b = Math.max(v, t.a + 0.1); paint(); };
      h.onpointerup = () => { setTrim(it.key, t); opts.onTrim?.(it, t); };
    }
    (row.querySelector(".zi") as HTMLElement).onclick = () => { zoom[it.key] = Math.min(200, (zoom[it.key] ?? z) * 2); strip.style.width = zoom[it.key]! * 100 + "%"; };
    (row.querySelector(".zo") as HTMLElement).onclick = () => { zoom[it.key] = Math.max(1, (zoom[it.key] ?? z) / 2); strip.style.width = zoom[it.key]! * 100 + "%"; };
  };
  scroll.addEventListener("scroll", () => { if (!raf) raf = requestAnimationFrame(render); }, { passive: true });
  return { refresh: () => { spacer.innerHTML = ""; render(); }, render, rows: () => spacer.children.length };
}
