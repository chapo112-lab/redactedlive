/** Player window: the stage pops out into its own window inside the page that you can
 * drag by its title bar and resize from any edge or corner (like redactedMosh's preview).
 * The stage's ResizeObserver refits the canvas, so effects and export are untouched
 * (export renders offline at 1080p, never from this window's size). */
const KEY = "redactedlive.playerwin.v1";
type Rect = { x: number; y: number; w: number; h: number; on: boolean };

export function mountPlayerWindow(): { toggle(on?: boolean): void } {
  const stage = document.getElementById("stage")!;
  const app = document.getElementById("app")!;
  let st: Rect = { x: 0, y: 0, w: 0, h: 0, on: false };
  try { Object.assign(st, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { /* fresh */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* private mode */ } };

  const bar = document.createElement("div");
  bar.id = "stage-bar";
  bar.innerHTML = '<span class="blue-pilot"></span><b>PLAYER</b><span class="sp"></span>' +
    '<button type="button" id="pw-size" class="ghost" title="Snap to half the screen">½</button>' +
    '<button type="button" id="pw-dock" class="ghost" title="Put the player back in the layout (double-click the bar too)">Dock</button>';
  stage.prepend(bar);
  const edges = ["n", "s", "e", "w", "ne", "nw", "se", "sw"].map((d) => {
    const h = document.createElement("i"); h.className = "pw-edge pw-" + d; h.dataset.dir = d; stage.appendChild(h); return h;
  });

  const MIN_W = 260, MIN_H = 170, BUMP = 28;
  function clamp() {
    const vw = innerWidth, vh = innerHeight - BUMP;
    st.w = Math.max(MIN_W, Math.min(st.w || vw * 0.5, vw - 16));
    st.h = Math.max(MIN_H, Math.min(st.h || vh * 0.5, vh - 16));
    st.x = Math.max(8 - st.w + 120, Math.min(st.x, vw - 120));
    st.y = Math.max(0, Math.min(st.y, vh - 36));
  }
  function place() {
    if (!st.on) { stage.style.left = stage.style.top = stage.style.width = stage.style.height = ""; return; }
    clamp();
    Object.assign(stage.style, { left: st.x + "px", top: st.y + "px", width: st.w + "px", height: st.h + "px" });
  }
  function toggle(on = !st.on) {
    if (on && !st.on && !st.w) {
      const r = stage.getBoundingClientRect();
      st.w = Math.round(r.width * 0.62); st.h = Math.round(r.height * 0.86); st.x = Math.round(r.left + 24); st.y = Math.round(r.top + 24);
    }
    st.on = on;
    stage.classList.toggle("floating", on);
    app.classList.toggle("player-floating", on);
    const b = document.getElementById("pw-float");
    if (b) { b.classList.toggle("on", on); b.textContent = on ? "⧉ Docked view" : "⧉ Float player"; }
    place(); save();
  }

  // drag by the bar
  bar.addEventListener("pointerdown", (e) => {
    if ((e.target as Element).closest("button") || !st.on) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, ox = st.x, oy = st.y;
    bar.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => { st.x = ox + ev.clientX - sx; st.y = oy + ev.clientY - sy; place(); };
    const up = () => { bar.removeEventListener("pointermove", mv); bar.removeEventListener("pointerup", up); bar.removeEventListener("pointercancel", up); save(); };
    bar.addEventListener("pointermove", mv); bar.addEventListener("pointerup", up); bar.addEventListener("pointercancel", up);
  });
  bar.addEventListener("dblclick", (e) => { if (!(e.target as Element).closest("button")) toggle(false); });
  // resize from edges / corners
  for (const h of edges) {
    h.addEventListener("pointerdown", (e) => {
      if (!st.on) return;
      e.preventDefault(); e.stopPropagation();
      const d = h.dataset.dir!, sx = e.clientX, sy = e.clientY, o = { ...st };
      h.setPointerCapture(e.pointerId);
      const mv = (ev: PointerEvent) => {
        const dx = ev.clientX - sx, dy = ev.clientY - sy;
        if (d.includes("e")) st.w = Math.max(MIN_W, o.w + dx);
        if (d.includes("s")) st.h = Math.max(MIN_H, o.h + dy);
        if (d.includes("w")) { const w = Math.max(MIN_W, o.w - dx); st.x = o.x + (o.w - w); st.w = w; }
        if (d.includes("n")) { const hh = Math.max(MIN_H, o.h - dy); st.y = o.y + (o.h - hh); st.h = hh; }
        place();
      };
      const up = () => { h.removeEventListener("pointermove", mv); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); save(); };
      h.addEventListener("pointermove", mv); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
    });
  }
  bar.querySelector("#pw-dock")!.addEventListener("click", () => toggle(false));
  bar.querySelector("#pw-size")!.addEventListener("click", () => {
    st.w = Math.round(innerWidth / 2); st.h = Math.round((innerHeight - BUMP) / 2); st.x = innerWidth - st.w - 12; st.y = 12; place(); save();
  });
  addEventListener("resize", () => place());

  // the toggle button lives in the player row
  const btn = document.createElement("button");
  btn.id = "pw-float"; btn.className = "ghost"; btn.type = "button";
  btn.title = "Pop the player out into its own window you can drag and resize (W)";
  btn.onclick = () => toggle();
  const freeze = document.getElementById("freeze");
  if (freeze?.parentElement) freeze.parentElement.insertBefore(btn, freeze.nextSibling);
  addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "w" || e.key === "W")) { e.preventDefault(); toggle(); }
  });
  toggle(st.on);
  return { toggle };
}
