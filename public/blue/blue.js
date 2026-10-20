/* redacted Blue: Lighting (Blue Depth + LED Hum) and buttery UI sounds. Plain script, no build step.
   <script src="/blue/blue.js" data-host=".top" data-before=".help" data-clicks="1"></script>
   data-host: element the Lighting strip goes into (else it floats top-center)
   data-clicks: play the sample clicks directly (apps without their own sound engine)
   The app's own sound engine (ui-sound.ts) asks window.__blueSound to play its cues as samples. */
(() => {
  const me = document.currentScript;
  const base = (me && me.src ? me.src.replace(/[^/]*$/, "") : "/blue/");
  const ds = (me && me.dataset) || {};
  const LS = "redacted.lighting";
  let st = { depth: 35, hum: 40, sound: true };
  try { Object.assign(st, JSON.parse(localStorage.getItem(LS) || "{}")); } catch {}
  const q = new URLSearchParams(location.search);
  if (q.has("depth")) st.depth = +q.get("depth");
  if (q.has("hum")) st.hum = +q.get("hum");
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(st)); } catch {} };

  // ---- sounds (HTMLAudio on the speakers only; never touches an export graph)
  const NAMES = ["click", "tick", "thunk", "chime", "woodtap", "bell"];
  const SND = {};
  const load = () => { if (SND.click) return; for (const n of NAMES) { const a = new Audio(base + "sounds/" + n + ".wav"); a.preload = "auto"; SND[n] = a; } };
  const play = (n, vol) => {
    if (!st.sound) return false; load();
    const a = SND[n]; if (!a) return false;
    try { const c = a.cloneNode(); c.volume = Math.max(0, Math.min(1, vol == null ? .35 : vol)); c.play().catch(() => {}); } catch {}
    return true;
  };
  const CUE = { nav: "click", select: "woodtap", snap: "woodtap", fill: "tick", undo: "thunk", build: "bell", done: "chime" };
  window.__blueSound = {
    get on() { return !!st.sound; },
    /** returns true when it handled the cue (error cues stay on the synth). */
    play(cue, vol) { const n = CUE[cue]; if (!n || !st.sound) return false; return play(n, .2 + .5 * (vol == null ? .5 : vol)); },
  };
  if (ds.clicks === "1") {
    document.addEventListener("click", (e) => {
      const t = e.target; if (!(t instanceof Element) || t.closest(".blue-light")) return;
      const b = t.closest("button,.tile,.thumb,summary,[role=button]"); if (!b) return;
      if (b.matches("#export,#exp-go,.export")) play("chime", .3);
      else if (b.matches(".tile,.thumb")) play("woodtap", .3);
      else play("click", .3);
    }, true);
    let last = -1;
    document.addEventListener("input", (e) => { const t = e.target; if (t && t.type === "range" && !t.closest(".blue-light")) { const s = Math.round((+t.value - +t.min) / ((+t.max - +t.min) || 1) * 20); if (s !== last) { last = s; play("tick", .18); } } }, true);
  }

  // ---- lighting
  const hex = (a, b, t) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.substr(i, 2), 16) * (1 - t) + parseInt(b.substr(i, 2), 16) * t).toString(16).padStart(2, "0")).join("");
  const P = { abyss: ["#0B1628", "#010204"], night: ["#13243E", "#03060C"], deep: ["#1A2F4E", "#060B14"], panel: ["#22395C", "#0A111D"], line: ["#2E4A70", "#162338"], haze: ["#1A4A70", "#06131F"] };
  const L = document.createElement("div");
  L.className = "blue-light"; L.setAttribute("data-blue", "lighting");
  L.innerHTML = '<span class="blue-pilot"></span><span class="t">LIGHTING</span>' +
    '<label title="How deep the blue goes: lighter midnight to near-black">' + '<span>BLUE DEPTH<b class="dv"></b></span><input type="range" class="dS" min="0" max="100" aria-label="Blue Depth"></label>' +
    '<label title="Dust of light around lit controls. Never dims anything.">' + '<span>LED HUM<b class="hv"></b></span><input type="range" class="hS" min="0" max="100" aria-label="LED Hum"></label>' +
    '<button type="button" class="snd" title="Buttery UI sounds on/off">♪</button>';
  const dS = L.querySelector(".dS"), hS = L.querySelector(".hS"), dv = L.querySelector(".dv"), hv = L.querySelector(".hv"), snd = L.querySelector(".snd");
  dS.value = st.depth; hS.value = st.hum;
  const dust = document.createElement("div"); dust.id = "blue-dust";
  const GLOW = ds.glow || "[data-blue-glow],button.on,button.active,.tile.on,input[type=range]";
  function apply() {
    const d = st.depth / 100, h = st.hum / 100, r = document.documentElement.style;
    for (const k in P) r.setProperty("--b-" + k, hex(P[k][0], P[k][1], d));
    r.setProperty("--b-bloom", `0 0 2px rgba(234,246,255,${(.6 + .35 * h).toFixed(2)}),0 0 ${(5 + 4 * h).toFixed(1)}px rgba(127,227,255,${(.45 + .3 * h).toFixed(2)}),0 0 ${(22 - 8 * h).toFixed(1)}px rgba(60,200,240,${(.26 * (1 - .55 * h)).toFixed(2)})`);
    dv.textContent = st.depth; hv.textContent = st.hum;
    dS.style.setProperty("--v", st.depth + "%"); hS.style.setProperty("--v", st.hum + "%");
    snd.classList.toggle("on", !!st.sound);
    save(); schedule();
  }
  let tmr = 0;
  function schedule() { clearTimeout(tmr); tmr = setTimeout(build, 60); }
  function build() {
    dust.innerHTML = ""; const h = st.hum / 100; if (h < .02 || document.hidden) return;
    let n = 0; const W = innerWidth, H = innerHeight;
    for (const el of document.querySelectorAll(GLOW)) {
      if (n >= 70) break;
      const b = el.getBoundingClientRect();
      if (b.width < 2 || b.height < 2 || b.width > 420 || b.height > 140 || b.right < 0 || b.bottom < 0 || b.left > W || b.top > H) continue;
      if (el.closest("dialog:not([open]),[hidden]")) continue;
      const ember = el.matches("[data-blue-ember],.rec,#rec.on");
      const col = ember ? "#FF7A66" : "#9BEBFF";
      const R = Math.round(5 + 16 * h);
      for (const [c, rr0, op] of [["f", R * .5, .45 * h], ["s", R, .5 * h]]) {
        const rr = Math.round(rr0), i = document.createElement("i"); i.className = c;
        Object.assign(i.style, { left: b.left - rr + "px", top: b.top - rr + "px", width: b.width + 2 * rr + "px", height: b.height + 2 * rr + "px", background: col, opacity: op });
        const fx = `linear-gradient(90deg,transparent,#000 ${rr * .75}px,#000 calc(100% - ${rr * .75}px),transparent)`, fy = fx.replace("90deg", "180deg");
        const m = `url(${base}dust_${c === "f" ? "fine" : "sparse"}.png),${fx},${fy}`;
        i.style.webkitMaskImage = m; i.style.maskImage = m;
        i.style.animationDelay = (-Math.random() * 9).toFixed(2) + "s"; dust.appendChild(i);
      }
      n++;
    }
  }
  let lt = -1;
  const tick = (v) => { const s = Math.round(v / 5); if (s !== lt) { lt = s; play("tick", .2); } };
  dS.addEventListener("input", () => { st.depth = +dS.value; tick(st.depth); apply(); });
  hS.addEventListener("input", () => { st.hum = +hS.value; tick(st.hum); apply(); });
  snd.addEventListener("click", () => { st.sound = !st.sound; apply(); if (st.sound) play("thunk", .3); });
  function mount() {
    if (!document.body) return;
    if (!dust.isConnected) document.body.appendChild(dust);
    // The host can change as the app switches screens (Svelte re-renders the header).
    const host = ds.host ? document.querySelector(ds.host) : null;
    if (host) {
      if (L.parentElement !== host) {
        const before = ds.before ? host.querySelector(ds.before) : null;
        L.classList.remove("floating");
        before && before !== L ? host.insertBefore(L, before) : host.appendChild(L);
        schedule();
      }
    } else if (!L.isConnected && (!ds.host || mount.tries > 12)) {
      L.classList.add("floating"); document.body.appendChild(L);
    } else if (L.classList.contains("floating") === false && !L.isConnected) { /* wait for the host */ }
  }
  mount.tries = 0;
  // Svelte apps render after this script; keep the strip mounted across re-renders.
  const keep = setInterval(() => { mount.tries++; mount(); }, 250);
  addEventListener("resize", schedule);
  addEventListener("scroll", schedule, true);
  document.addEventListener("click", () => setTimeout(build, 40));
  document.addEventListener("visibilitychange", schedule);
  window.__blueLighting = { get state() { return { ...st }; }, rebuild: build };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { mount(); apply(); }); else { mount(); apply(); }
})();
