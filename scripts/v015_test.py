#!/usr/bin/env python3
"""v0.15 Motion Path: keypad on/off, steps on beats, free play switches sets, numpad spots on the next beat,
call-up groups, back to path, bots vs own pictures, export honors it. Chromium + WebKit. Usage: v015_test.py SONG.mp3"""
import subprocess, sys, time, os, urllib.request, base64, numpy as np
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song = sys.argv[1]; OUT = "/workspace/v015"; os.makedirs(OUT, exist_ok=True)
srv = subprocess.Popen(["bunx", "vite", "--port", "4791", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
def play(pg, on=True):
    if pg.evaluate("window.__live.songPaused") == on: pg.click("#play")
    pg.wait_for_function(f"window.__live.songPaused === {'false' if on else 'true'}", timeout=8000)
def samples(pg, n, ms):
    out = []
    for _ in range(n): out.append(pg.evaluate("window.__motionNow ? {...window.__motionNow} : null")); pg.wait_for_timeout(ms)
    return [o for o in out if o]
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4791/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        for bn in os.environ.get("BROWSERS", "chromium,webkit").split(","):
            b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]) if bn == "chromium" else p.webkit.launch()
            ctx = b.new_context(viewport={"width": 1024, "height": 700}); pg = ctx.new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
            pg.goto("http://localhost:4791/"); pg.wait_for_function("window.__live && window.__live.pics >= 10", timeout=60000)
            pg.set_input_files("#audiofile", song); pg.wait_for_function("window.__hits && window.__hits().map", timeout=240000)
            check(f"[{bn}] badge v0.15.0", "0.15.0" in pg.content())
            with ctx.expect_page() as pi: pg.click("#kp-pop")
            kp = pi.value; kp.wait_for_load_state(); kp.wait_for_function("window.__kpState", timeout=10000)
            pg.evaluate("window.__seek(20)"); play(pg)
            kp.locator("button[data-cmd='motion']").click(); pg.wait_for_function("window.__motion.get().on", timeout=5000)
            pg.evaluate("window.__motion.set({ free: false, set: 'orbit', rate: 1 })")
            s = samples(pg, 10, 300); pos = {(round(o["x"], 2), round(o["y"], 2)) for o in s}
            check(f"[{bn}] keypad 〽 turns Motion on; orbit steps on the beat ({len(pos)} positions in 3 s)", len(pos) >= 3 and all(o["set"] == "orbit" for o in s), s[:3])
            pg.screenshot(path=f"{OUT}/motion-orbit-{bn}.png")
            pg.evaluate("window.__motion.set({ free: true, bars: 1 })"); s = samples(pg, 16, 500); sets = {o["set"] for o in s}
            check(f"[{bn}] free play switches path sets every bar ({sorted(sets)})", len(sets) >= 2)
            kp.keyboard.press("Numpad7"); pend = pg.evaluate("window.__motion.pending()")
            pg.wait_for_function("window.__motionNow && window.__motionNow.set === 'spots'", timeout=5000); m = pg.evaluate("window.__motionNow")
            check(f"[{bn}] numpad 7 places the picture top-left on the next beat (pending first: {pend is not None})", abs(m["x"] - 0.18) < 0.01 and abs(m["y"] - 0.2) < 0.01 and m["n"] == 1)
            kp.locator("button[data-cmd='group']").click(); kp.locator("button[data-cmd='group']").click()
            pg.wait_for_function("window.__motionNow && window.__motionNow.n === 3", timeout=5000)
            check(f"[{bn}] call-up key: 2nd group lights 3 spots (triangle)", True)
            pg.screenshot(path=f"{OUT}/motion-callup-{bn}.png")
            kp.keyboard.press("KeyJ"); pg.wait_for_function("window.__motionNow && window.__motionNow.set !== 'spots'", timeout=5000)
            check(f"[{bn}] J returns to the path", True)
            pg.evaluate("window.__motion.set({ src: 'bot', free: false, set: 'duo_orbit' })"); pg.wait_for_timeout(800)
            lit = pg.evaluate("(() => { const c = document.getElementById('motion-ov'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 64) if (d[i] + d[i+1] + d[i+2] > 200) n++; return n; })()")
            check(f"[{bn}] Grok bot source draws two bots (duo_orbit), {lit} lit samples", lit > 200 and pg.evaluate("window.__motionNow.n") == 2)
            pg.screenshot(path=f"{OUT}/motion-bots-{bn}.png")
            pg.evaluate("window.__motion.set({ src: 'pics', free: true, bars: 2 })")
            if bn == "chromium":
                play(pg, False)
                pg.evaluate("window.__export({ from: 51.4, to: 61.4, aspects: [false], fps: 24, watermark: false, ending: false })")
                b64 = pg.evaluate("(async () => { const b = window.__lastExport; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s); })()")
                open(f"{OUT}/motion_app_export_10s.mp4", "wb").write(base64.b64decode(b64))
                raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", f"{OUT}/motion_app_export_10s.mp4", "-vf", "scale=96:54,format=gray", "-f", "rawvideo", "-"]); n = 96 * 54
                fr = [np.frombuffer(raw[i:i + n], np.uint8).reshape(54, 96).astype(float) for i in range(0, len(raw) - n + 1, n)]
                cents = []
                for f in fr[::6]:
                    ys, xs = np.nonzero(f > 40); cents.append((round(xs.mean() / 96, 2), round(ys.mean() / 54, 2)) if len(xs) else None)
                dark = np.mean([(f < 20).mean() for f in fr])
                m = [f.mean() / 255 for f in fr]; big = [i for i in range(len(m) - 1) if abs(m[i + 1] - m[i]) > 0.1]; worst = max((sum(1 for j in big if i <= j < i + 24) for i in range(len(m))), default=0)
                print("   picture centroid every 0.25 s:", cents[:16])
                check(f"[{bn}] export: picture moves around a dark field ({len(set(c for c in cents if c))} positions, {dark:.0%} dark), worst {worst} big jumps / 1 s", len(set(c for c in cents if c)) >= 6 and dark > 0.5 and worst < 3)
            check(f"[{bn}] no page errors", not errs, errs[:2]); kp.close(); ctx.close(); b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
