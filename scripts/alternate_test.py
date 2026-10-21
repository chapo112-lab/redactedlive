#!/usr/bin/env python3
"""v0.21.0: ⇄ Alternate — photos trade places on guitar/riff hits, never 3 changes a second.
Usage: alternate_test.py SONG.mp3 [PHOTO ...]   (4 colored stills are made when no photos are given)
"""
import os, subprocess, sys, time, urllib.request
from PIL import Image
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
song, photos = sys.argv[1], sys.argv[2:]
D = "/tmp/alttest"; os.makedirs(D, exist_ok=True)
if not photos:
    for i, c in enumerate(["#dc2230", "#1e5adc", "#1eb446", "#e6c828"]):
        p = f"{D}/a{i}.png"; Image.new("RGB", (640, 640), c).save(p); photos.append(p)
srv = subprocess.Popen(["bunx", "vite", "--port", "4797", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ok = True
def check(n, c, info=""):
    global ok
    print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4797/"); break
        except Exception: time.sleep(0.4)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--mute-audio"])
        pg = b.new_page(viewport={"width": 1280, "height": 800}); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
        pg.goto("http://localhost:4797/"); pg.wait_for_function("window.__live && window.__live.pics >= 1", timeout=60000)
        check("Alternate button exists", pg.is_visible("#alt-btn"))
        pg.click("#alt-btn"); check("Alternate window opens and asks for 4 photos", pg.is_visible("#alt-pop") and "Add 4 photos" in pg.inner_text("#alt-add-label"), pg.inner_text("#alt-add-label"))
        pg.set_input_files("#audiofile", song)
        pg.wait_for_function("window.__hits && window.__hits().grid && window.__hits().map.guitar.length > 5", timeout=180000)
        pg.set_input_files("#altfile", photos); pg.wait_for_function("window.__alt.state().pics >= 4", timeout=20000)
        st = pg.evaluate("window.__alt.state()"); print("AUTO", {k: st[k] for k in ("ranges", "max", "on")}, "hits", len(st["hits"]), flush=True)
        print("guitar onsets", len(pg.evaluate("window.__hits().map.guitar")), "strums", st["strums"], flush=True)
        check("auto-detect finds riff sections", len(st["ranges"]) >= 1, st["ranges"])
        check("turns on after 4 photos", st["on"])
        check("fewer than 3 changes per second (auto)", st["max"] < 3, st["max"])
        pg.check("#alt-half"); h = pg.evaluate("window.__alt.state()"); check("half-time: fewer hits, still < 3/s", len(h["hits"]) <= len(st["hits"]) and h["max"] < 3, (len(h["hits"]), h["max"])); pg.uncheck("#alt-half")
        pg.evaluate("window.__alt.set({ where: 'marked', marked: { a: 86.9, b: 96.8 } })")
        m = pg.evaluate("window.__alt.state()"); print("MARKED", len(m["hits"]), m["max"], flush=True)
        check("marked section 86.9–96.8 has hits, < 3/s", len(m["hits"]) >= 4 and m["max"] < 3, m)
        check("info line reports hits + max per second", "changes a second" in pg.inner_text("#alt-info") or "change a second" in pg.inner_text("#alt-info"), pg.inner_text("#alt-info"))
        pg.evaluate("window.__seek(88)")
        if pg.evaluate("window.__live.songPaused"): pg.click("#play")
        seen = []
        for i in range(40):
            pg.wait_for_timeout(150); seen.append(pg.evaluate("[window.__live.songTime, window.__live.alt]"))
            if i in (10, 25): pg.screenshot(path=f"{D}/alt_{i}.png")
        ks = [k for _, k in seen if k is not None]
        check("picture follows the hits while playing", len(set(ks)) >= 3, seen[:8])
        v = [pg.evaluate(f"window.__alt.view({t})")["active"] for t in [m["hits"][0] + 0.01, m["hits"][1] + 0.01, m["hits"][2] + 0.01]]
        check("split trades sides L/R/L", v == ["L", "R", "L"], v)
        check("no page errors", not errs, errs)
        b.close()
finally:
    srv.terminate()
print("ALL PASS" if ok else "SOME FAILED"); sys.exit(0 if ok else 1)
