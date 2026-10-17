#!/usr/bin/env python3
"""Studio smoke test: record a take, scrub, snap, work area. Saves screenshots to /tmp/rl-*.png"""
import subprocess, sys, time, os, urllib.request, json
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song = sys.argv[1]
srv = subprocess.Popen(["bunx", "vite", "--port", "4714", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ok = True
def check(name, cond):
    global ok; print(("PASS " if cond else "FAIL ") + name); ok = ok and bool(cond)
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4714/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        pg = b.new_page(viewport={"width": 1600, "height": 1000}); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type == "error" and "Failed to load resource" not in m.text and errs.append(m.text))
        pg.goto("http://localhost:4714/"); pg.wait_for_timeout(1200)
        pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_timeout(1200)
        pg.set_input_files("#audiofile", song)
        pg.wait_for_function("window.__live && window.__live.songTime > 0.3", timeout=30000)
        pg.wait_for_function("!document.querySelector('#hits-on').classList.contains('busy')", timeout=120000)
        pg.wait_for_timeout(500)
        pg.evaluate("window.__seek(10)"); pg.keyboard.press("r"); pg.wait_for_timeout(300)
        pg.evaluate("window.__setPreset('soft-flash')"); pg.wait_for_timeout(400)
        pg.keyboard.press("Space"); pg.wait_for_timeout(300); pg.keyboard.press("x"); pg.wait_for_timeout(300); pg.keyboard.press("x")
        pg.evaluate("window.__setPreset('electric-edge')"); pg.wait_for_timeout(300)
        pg.keyboard.press("r"); pg.wait_for_timeout(200)
        st = pg.evaluate("(() => { const s = window.__studio(); return { n: s.take && s.take.events.length, types: s.take && s.take.events.map(e => e.type), rec: s.recording } })()")
        print(st); check("take recorded moves", st["n"] and st["n"] >= 4 and not st["rec"])
        # nudge frame-exact
        pg.evaluate("window.__seek(20)"); pg.keyboard.press("k") if False else None
        pg.evaluate("document.activeElement && document.activeElement.blur()")
        t0 = pg.evaluate("window.__live.songTime"); pg.evaluate("audio = null")
        pg.evaluate("(()=>{const el=document.querySelector('audio')})()")
        pg.keyboard.press("ArrowRight"); pg.wait_for_timeout(150)
        t1 = pg.evaluate("window.__tl ? 0 : 0")
        tt = pg.evaluate("(() => { const s = window.__studio(); return null })()")
        pos = pg.evaluate("window.__live.songTime")
        pg.wait_for_timeout(200)
        cur = pg.evaluate("(() => { return window.__seekProbe ? 0 : document.querySelector('#clock').textContent })()")
        print("clock after nudge", cur)
        check("nudge pauses + moves 1 frame", cur.endswith("0:20:01"))
        pg.keyboard.press("Shift+ArrowRight"); pg.wait_for_timeout(700)
        c2 = pg.evaluate("document.querySelector('#clock').textContent"); print("after shift", c2); check("shift = 10 frames", c2.endswith("0:20:11"))
        pg.keyboard.press("Alt+ArrowRight"); pg.wait_for_timeout(700)
        c3 = pg.evaluate("document.querySelector('#clock').textContent"); print("after alt", c3); check("alt = on a beat", "." in c3 and c3.split("·")[0].strip().count(".") == 1)
        # work area drag on strip with snap tooltip screenshot
        box = pg.locator("#timeline").bounding_box()
        x0 = box["x"] + 64 + (box["width"] - 64) * 0.30; x1 = box["x"] + 64 + (box["width"] - 64) * 0.45
        pg.mouse.move(x0, box["y"] + 8); pg.mouse.down(); pg.mouse.move(x1, box["y"] + 8, steps=6)
        pg.screenshot(path="/tmp/rl-snapdrag.png")
        pg.mouse.up(); pg.wait_for_timeout(200)
        w = pg.evaluate("window.__studio().work"); print("work", w); check("work area set", w and w["b"] > w["a"])
        # scrub latency
        lat = [pg.evaluate(f"window.__scrubTest({t})") for t in (5, 30, 60, 15)]; print("scrub ms", lat)
        check("scrub fast", max(lat) < 50)
        pg.screenshot(path="/tmp/rl-studio.png")
        check("no page errors", not errs); [print("ERR", e) for e in errs[:5]]
        b.close()
finally:
    srv.terminate()
sys.exit(0 if ok else 1)
