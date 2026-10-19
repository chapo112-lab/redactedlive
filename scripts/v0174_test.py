#!/usr/bin/env python3
"""v0.17.4: picture changes land on the song clock with the beat (live cycle, quantized keypad, imported cut map).
Usage: v0174_test.py SONG.mp3 [TEMPLATE.zip]
"""
import os, subprocess, sys, time, urllib.request
from PIL import Image
from playwright.sync_api import sync_playwright

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
song, zipf = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "")
D = "/tmp/v0174t"; os.makedirs(D, exist_ok=True)
stills = []
for i, c in enumerate(["#dc2230", "#1e5adc", "#1eb446", "#e6c828", "#a028c8", "#f0f0f0"]):
    p = f"{D}/s{i}.png"; Image.new("RGB", (640, 480), c).save(p); stills.append(p)
frames = [Image.new("RGB", (480, 854), c) for c in ["#ff0050", "#00c8ff", "#ffdc00", "#00ff78"]]
webp = f"{D}/clip.webp"
frames[0].save(webp, save_all=True, append_images=frames[1:], duration=100, loop=0, format="WEBP")
srv = subprocess.Popen(["bunx", "vite", "--port", "4796", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ok = True
def check(n, c, info=""):
    global ok
    print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True)
    ok = ok and bool(c)
def changed_cuts(cuts, switches, a, b):
    out, prev = [], None
    for c in cuts:
        ch = prev is None or c["pic"] != prev; prev = c["pic"]
        if not ch or not (a < c["t"] < b): continue
        hit = next((s for s in switches if s["pic"] == c["pic"] and s["t"] >= c["t"] - 0.02), None)
        out.append(None if not hit else round(hit["t"] - c["t"], 4))
    return out
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4796/"); break
        except Exception: time.sleep(0.4)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--mute-audio"])
        pg = b.new_page(viewport={"width": 1280, "height": 800}); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
        pg.goto("http://localhost:4796/"); pg.wait_for_function("window.__live && window.__live.pics >= 1", timeout=60000)
        check("version is v0.17.4", pg.inner_text("#app-version").strip() == "v0.17.4", pg.inner_text("#app-version"))
        pg.click("#clear-pics"); pg.set_input_files("#imgfile", stills + [webp]); pg.set_input_files("#audiofile", song)
        pg.wait_for_function("window.__hits && window.__hits().grid && window.__hits().map.kick.length > 10", timeout=180000)
        pg.wait_for_function("window.__live.pics >= 6", timeout=30000)
        thumbs = pg.evaluate("[...document.querySelectorAll('#thumbs .thumb img')].map(i => i.src.slice(0, 15))")
        check("strip thumbs are small jpeg previews", all(s.startswith("data:image/jpeg") for s in thumbs), thumbs[:2])
        pg.evaluate("""() => { const mh = document.getElementById('mayhem'); mh.value = '100'; mh.dispatchEvent(new Event('input')); window.__setPreset('fx-vignette-pulse'); window.__picLog = []; }""")
        pg.evaluate("window.__seek(23.4)");
        if pg.evaluate("window.__live.songPaused"): pg.click("#play")
        pg.wait_for_timeout(7000)
        rows = pg.evaluate("""() => {
          const log = window.__picLog || [], sw = [];
          for (let i = 1; i < log.length; i++) if (log[i].pic !== log[i-1].pic && log[i].t > 23.6 && log[i].t < 31) sw.push(log[i]);
          const g = window.__hits().grid, P = g.period, kicks = window.__hits().map.kick.filter(t => t < 40), steps = [], pts = [0, ...kicks, 40];
          for (let i = 0; i + 1 < pts.length; i++) { const a = pts[i], b = pts[i+1]; if (i > 0) steps.push(a);
            if (b - a > 2 * P) { let k = Math.ceil((a + 0.75 * P - g.offset) / P); for (let t = g.offset + k * P; t < b - 0.75 * P; t = g.offset + ++k * P) if (t >= 0) steps.push(Math.round(t * 1000) / 1000); } }
          return sw.map(s => { let lag = 9, step = null; for (const st of steps) { const d = s.t - st; if (d >= -0.03 && d < lag) { lag = d; step = st; } } return { lag: +lag.toFixed(4), beat: !!s.beat, kick: kicks.some(k => Math.abs(k - step) < 0.03) }; });
        }""")
        print("LIVE", rows, flush=True)
        lags = [r["lag"] for r in rows]
        check(f"live pictures step on the beat ({len(rows)})", len(rows) >= 6, rows)
        if lags:
            med = sorted(lags)[len(lags)//2]
            tight = sum(1 for x in lags if x < 0.04)
            # One slow SwiftShader frame can hitch; the cut must not sit a beat late.
            check(f"live lag median {med*1000:.0f} ms worst {max(lags)*1000:.0f} ms ({tight}/{len(lags)} under 40 ms)", med < 0.04 and tight >= len(lags) - 1 and max(lags) < 0.25, rows)
            kr = [r for r in rows if r["kick"]]
            check("kick steps share the beat present", len(kr) >= 2 and sum(1 for r in kr if r["beat"]) >= len(kr) - 1, kr)
        pg.evaluate("""() => { const c = document.getElementById('pad-cycle'); if (c.classList.contains('on')) window.__actions.cycle();
          const kicks = window.__hits().map.kick; let k = null; for (let i = 0; i < kicks.length - 1; i++) if (kicks[i] > 35 && kicks[i+1] - kicks[i] < 1.3) { k = kicks[i]; break; }
          window.__seek(k + 0.1); window.__picLog = []; }""")
        if pg.evaluate("window.__live.songPaused"): pg.click("#play")
        pg.wait_for_timeout(200)
        before = pg.evaluate("(window.__picLog.at(-1) || {}).pic"); pg.evaluate("window.__actions.next()"); pg.wait_for_timeout(70)
        mid = pg.evaluate("(window.__picLog.at(-1) || {}).pic")
        check("quantize on: picture waits for the beat", mid == before, {"before": before, "mid": mid})
        pg.wait_for_function("window.__keypad.step === 0", timeout=4000)
        step = pg.evaluate("""() => { const log = window.__picLog || []; const sw = log.find((r, i) => i && r.pic !== log[i-1].pic); if (!sw) return null;
          let lag = 9; for (const k of window.__hits().map.kick) { const d = sw.t - k; if (d >= -0.02 && d < lag) lag = d; } return { beat: !!sw.beat, lag }; }""")
        print("KEYPAD", step, flush=True)
        check("quantize on: picture lands on the beat", step and step["beat"] and 0 <= step["lag"] < 0.08, step)
        pg.evaluate("window.__keypad.kpCmd.quantize()"); pg.wait_for_timeout(40)
        pg.evaluate("window.__picLog = []"); pg.wait_for_timeout(60)
        b2 = pg.evaluate("(window.__picLog.at(-1) || {}).pic"); pg.evaluate("window.__actions.next()"); pg.wait_for_timeout(100)
        check("quantize off: picture changes immediately", pg.evaluate("(window.__picLog.at(-1) || {}).pic") != b2)
        if zipf:
            pg.evaluate("window.__keypad.kpCmd.quantize()")
            pg.set_input_files("#tplfile", zipf)
            pg.wait_for_function("window.__lastImport && window.__lastImport.lyrics >= 1", timeout=300000)
            imp = pg.evaluate("({ pics: window.__live.pics, preset: window.__live.preset, cycle: document.getElementById('pad-cycle').classList.contains('on'), missing: window.__lastImport.missing })")
            check("template imported", imp["pics"] >= 80 and imp["missing"] == [] and imp["preset"] == "fx-vignette-pulse" and not imp["cycle"], imp)
            for label, a, b_, ms in (("intro", 3.6, 8.9, 5500), ("webp", 82.2, 90.8, 9000)):
                pg.evaluate("window.__picLog = []"); pg.evaluate(f"window.__seek({a})")
                if pg.evaluate("window.__live.songPaused"): pg.click("#play")
                pg.wait_for_timeout(ms)
                pack = pg.evaluate("""() => { const log = window.__picLog || [], sw = []; for (let i = 1; i < log.length; i++) if (log[i].pic !== log[i-1].pic) sw.push(log[i]);
                  const cuts = window.__studio().take.events.filter(e => e.type === 'pic').map(e => ({ t: e.t, pic: e.v }));
                  const beats = []; for (let i = 1; i < log.length; i++) if (log[i].beat && !log[i-1].beat) beats.push(log[i].t);
                  let rate = 0; for (const t0 of beats) rate = Math.max(rate, beats.filter(t => t >= t0 && t < t0 + 1).length);
                  return { sw, cuts, rate, p95: window.__live.frameP95 }; }""")
                lags = changed_cuts(pack["cuts"], pack["sw"], a + 0.15, b_)
                print(label.upper(), lags, "p95", pack["p95"], "flash", pack["rate"], flush=True)
                check(f"{label} cuts presented", lags and all(x is not None for x in lags), lags)
                if lags and all(x is not None for x in lags):
                    med = sorted(lags)[len(lags)//2]
                    check(f"{label} lag median {med*1000:.0f} ms worst {max(lags)*1000:.0f} ms", med < 0.04 and max(lags) < 0.08, lags)
                check(f"{label} under 3 flashes/s", pack["rate"] <= 3, pack["rate"])
        check("no page errors", not errs, errs[:4])
        b.close()
finally:
    srv.terminate()
sys.exit(0 if ok else 1)
