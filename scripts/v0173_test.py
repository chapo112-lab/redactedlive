#!/usr/bin/env python3
"""v0.17.3: Static Comb look panel never blocks the bottom-right controls; ✕ / Esc close it, – collapses it,
it drags, and it auto-hides on another look. Chromium + WebKit, a few window sizes."""
import subprocess, sys, time, os, urllib.request
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv = subprocess.Popen(["bunx", "vite", "--port", "4797", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
BLOCKED = """() => { const W = innerWidth, H = innerHeight, bad = [];
  for (let x = W - 320; x < W; x += 16) for (let y = H - 180; y < H; y += 12) { const e = document.elementFromPoint(x, y); if (e && e.closest('#cl-tune')) bad.push([x, y]); }
  return bad.length; }"""
CTRL = """() => [...document.querySelectorAll('button, .tile, [role=button]')].filter(b => { const r = b.getBoundingClientRect(); return r.width && r.right > innerWidth - 320 && r.bottom > innerHeight - 180; })
  .filter(b => { const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e && e.closest('#cl-tune'); }).length"""
vis = "!document.getElementById('cl-tune').hidden"
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4797/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        for bn in ["chromium", "webkit"]:
            b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]) if bn == "chromium" else p.webkit.launch()
            for vw, vh in [(1280, 800), (1024, 640), (1600, 900)]:
                pg = b.new_page(viewport={"width": vw, "height": vh}); errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
                pg.goto("http://localhost:4797/?preset=static-comb"); pg.wait_for_function("window.__live && window.__live.pics >= 1", timeout=60000); pg.wait_for_timeout(500)
                t = f"[{bn} {vw}x{vh}]"
                check(f"{t} panel opens with the look", pg.evaluate(vis))
                check(f"{t} bottom-right corner clickable with panel open", pg.evaluate(BLOCKED) == 0 and pg.evaluate(CTRL) == 0, (pg.evaluate(BLOCKED), pg.evaluate(CTRL)))
                # drag it into the corner: it is pushed back out
                h = pg.locator("#cl-head").bounding_box(); pg.mouse.move(h["x"] + 30, h["y"] + 8); pg.mouse.down(); pg.mouse.move(vw - 5, vh - 5, steps=8); pg.mouse.up()
                check(f"{t} dragging into the corner still leaves the controls clickable", pg.evaluate(BLOCKED) == 0, pg.evaluate(BLOCKED))
                pg.click("#cl-min"); check(f"{t} collapse hides the sliders", not pg.locator("#cl-str").is_visible()); pg.click("#cl-min")
                pg.click("#cl-close"); check(f"{t} ✕ closes it", not pg.evaluate(vis))
                pg.evaluate("window.__setPreset('electric-edge')"); pg.evaluate("window.__setPreset('static-comb')"); check(f"{t} reopens when the look is picked again", pg.evaluate(vis))
                pg.keyboard.press("Escape"); check(f"{t} Esc closes it", not pg.evaluate(vis))
                pg.evaluate("window.__setPreset('electric-edge')"); pg.evaluate("window.__setPreset('static-comb')"); pg.evaluate("window.__setPreset('electric-edge')")
                check(f"{t} auto-hides on another look", not pg.evaluate(vis))
                check(f"{t} no page errors", not errs, errs); pg.close()
            b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
