#!/usr/bin/env python3
"""Light Show preset: loads in Chromium + WebKit, imports all slots/cards, looks follow sections, short export is flash-safe.
Usage: python3 scripts/lightshow_test.py SONG.mp3"""
import subprocess, sys, time, os, urllib.request, base64
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song = sys.argv[1]; NAME = "Light Show — Sugar Daddy remix (feeling lanes)"
srv = subprocess.Popen(["bunx", "vite", "--port", "4771", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4771/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        for bn in ["chromium", "webkit"]:
            b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]) if bn == "chromium" else p.webkit.launch()
            pg = b.new_page(viewport={"width": 1024, "height": 700}); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
            pg.goto("http://localhost:4771/"); pg.wait_for_function("window.__live && window.__live.pics >= 10", timeout=60000); pg.wait_for_timeout(1500)
            pg.evaluate(f"window.__loadPreset({NAME!r})"); pg.wait_for_timeout(1500)
            pg.set_input_files("#audiofile", song)
            try: pg.wait_for_function("window.__studio && window.__studio().take && window.__studio().take.events.length > 100", timeout=300000)
            except Exception: pass
            st = pg.evaluate("(() => { const t = window.__studio().take; return { ev: t ? t.events.length : 0, pics: window.__live.pics } })()")
            check(f"[{bn}] preset + song: slots imported ({st})", st["ev"] >= 140 and st["pics"] >= 55, pg.text_content("#audio-status"))
            pg.evaluate("window.__seek(60)"); pg.wait_for_timeout(2500)
            check(f"[{bn}] drop_1 look is fx-rgb-orbit", pg.evaluate("window.__live.preset") == "fx-rgb-orbit", pg.evaluate("window.__live.preset"))
            check(f"[{bn}] no page errors", not errs, errs[:2])
            if bn == "chromium":
                pg.evaluate("window.__export({ from: 51.4, to: 57.4, aspects: [false], fps: 24, watermark: false, ending: false })")
                b64 = pg.evaluate("(async () => { const b = window.__lastExport; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s); })()")
                open("/workspace/lightshow/app_export_drop1_6s.mp4", "wb").write(base64.b64decode(b64))
                raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", "/workspace/lightshow/app_export_drop1_6s.mp4", "-vf", "scale=64:36,format=gray", "-f", "rawvideo", "-"]); n = 2304
                m = [sum(raw[i:i + n]) / n / 255 for i in range(0, len(raw) - n + 1, n)]; big = [i for i in range(len(m) - 1) if abs(m[i + 1] - m[i]) > 0.1]
                worst = max((sum(1 for j in big if i <= j < i + 24) for i in range(len(m))), default=0)
                check(f"[{bn}] app export of drop_1 (6 s, {len(m)} frames): worst {worst} big luma jumps per 1 s (< 3)", worst < 3 and len(m) > 100)
            b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
