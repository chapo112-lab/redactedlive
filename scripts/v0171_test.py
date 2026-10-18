#!/usr/bin/env python3
"""v0.17.1 regression: loaded stills cut on the beat by default (like v0.15); Static Comb in the 〽 Motion popup
must not leave Motion Path stuck on (it hid the full-screen beat cuts); Static Comb look exists in the board.
Usage: v0171_test.py SONG.mp3"""
import subprocess, sys, time, os, urllib.request
from PIL import Image
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song = sys.argv[1]; D = "/tmp/v0171"; os.makedirs(D, exist_ok=True)
stills = []
for i, c in enumerate(["red", "blue", "green", "yellow", "purple", "white"]): pth = f"{D}/s{i}.png"; Image.new("RGB", (400, 400), c).save(pth); stills.append(pth)
srv = subprocess.Popen(["bunx", "vite", "--port", "4793", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4793/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--mute-audio"])
        pg = b.new_page(viewport={"width": 1280, "height": 800}); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto("http://localhost:4793/"); pg.wait_for_function("window.__live && window.__live.pics >= 1", timeout=60000)
        pg.click("#clear-pics"); pg.set_input_files("#imgfile", stills)
        pg.set_input_files("#audiofile", song); pg.wait_for_function("window.__hits && window.__hits().map", timeout=240000); pg.wait_for_timeout(1000)
        pg.evaluate("window.__picLog=[]")
        if pg.evaluate("window.__live.songPaused"): pg.click("#play")
        pg.wait_for_timeout(10000)
        log = pg.evaluate("window.__picLog"); sw = [l["t"] for a, l in zip(log, log[1:]) if a["pic"] != l["pic"]]
        check(f"stills auto-cut on the beat with no setup ({len(sw)} cuts in ~10 s)", len(sw) >= 3, sw)
        check("Motion Path off by default", not pg.evaluate("document.getElementById('motion-btn').classList.contains('on')"))
        pg.evaluate("window.__comb.set({on:true})")
        check("Static Comb (popup) turns Motion Path on", pg.evaluate("document.getElementById('motion-btn').classList.contains('on')"))
        pg.evaluate("window.__comb.set({on:false})")
        check("unticking Static Comb turns Motion Path back off (beat cuts visible again)", not pg.evaluate("document.getElementById('motion-btn').classList.contains('on')"))
        pg.evaluate("window.__setPreset('static-comb')")
        check("Static Comb look selectable + tuning panel shows", pg.evaluate("!document.getElementById('cl-tune').hidden && document.getElementById('brand-preset').textContent === 'Static Comb'"))
        for m in ["outline", "shape", "peel-line", "peel"]: pg.evaluate(f"window.__combLook.set({{mask:'{m}'}})"); pg.wait_for_timeout(400)
        pg.screenshot(path=f"{D}/comb_look.png")
        check("no page errors", not errs, errs)
        b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
