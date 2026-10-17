#!/usr/bin/env python3
"""Import flows: (1) preset .zip via Import Template, (2) json alone -> 'pick the cards folder' dialog -> folder.
Usage: python3 scripts/import_flows_test.py SONG.mp3 PRESET.zip PRESET_DIR"""
import subprocess, sys, time, os, urllib.request, glob
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song, zp, pdir = sys.argv[1:4]
srv = subprocess.Popen(["bunx", "vite", "--port", "4719", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ok = True
def check(n, c):
    global ok; print(("PASS " if c else "FAIL ") + n); ok = ok and bool(c)
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4719/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for flow in ["zip", "json+folder"]:
            ctx = b.new_context(viewport={"width": 1600, "height": 1000}); pg = ctx.new_page(); errs = []; alerts = []
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.on("dialog", lambda d: (alerts.append(d.message), d.accept()))
            if flow != "zip":  # no matching preset, so the manual cards dialog path is exercised
                pg.route("**/__presets", lambda r: r.fulfill(status=200, content_type="application/json", body="[]")); pg.route("**/presets/index.json", lambda r: r.fulfill(status=200, content_type="application/json", body="[]"))
            pg.goto("http://localhost:4719/"); pg.wait_for_timeout(800); pg.evaluate("localStorage.clear(); indexedDB.deleteDatabase('redactedlive-cards')"); pg.reload(); pg.wait_for_timeout(1500)
            pg.set_input_files("#audiofile", song)
            pg.wait_for_function("!document.querySelector('#hits-on').classList.contains('busy') && window.__studio", timeout=120000)
            with pg.expect_file_chooser() as fc: pg.click("#import-tpl")
            fc.value.set_files(zp if flow == "zip" else glob.glob(os.path.join(pdir, "*.rmtemplate.json"))[0])
            pg.wait_for_function("window.__lastImport", timeout=60000); pg.wait_for_timeout(300)
            li = pg.evaluate("window.__lastImport")
            if flow == "zip":
                check("zip: 36 lyrics, 36 cards, nothing missing, no folder dialog", li["lyrics"] == 36 and li["cards"] == 36 and not li["missing"] and not pg.is_visible("#cards-dlg"))
            else:
                check("json alone: no dead-end alert, cards dialog shown", li["cards"] == 0 and not any("weren't" in a for a in alerts) and pg.is_visible("#cards-folder"))
                pg.screenshot(path="/workspace/redactedlive-cards-dialog.png")
                with pg.expect_file_chooser() as fc2: pg.click("#cards-folder")
                check("folder picker is a directory picker", pg.evaluate("document.getElementById('cardsdir').webkitdirectory"))
                fc2.value.set_files(os.path.join(pdir, "cards"))  # a directory
                pg.wait_for_function("window.__lastImport.missing.length === 0", timeout=60000); pg.wait_for_timeout(300)
                check("folder: all 36 cards matched by file name, dialog closed", pg.evaluate("window.__lastImport.cards") == 36 and not pg.is_visible("#cards-dlg"))
            s = pg.evaluate("window.__studio().take.lyrics[5]"); pg.evaluate(f"window.__seek({(s['start']+s['end'])/2}); window.__f0 = window.__live.frames")
            try: pg.wait_for_function("w => window.__studio().lyricShown === w", arg=s["words"], timeout=5000)
            except Exception: print("shown:", pg.evaluate("window.__studio().lyricShown"), "t", pg.evaluate("window.__live.songTime"), s)
            check(f"{flow}: card shows on screen", pg.evaluate("window.__studio().lyricShown") == s["words"])
            print(flow, "alerts", alerts, "errors", errs); check(f"{flow}: no page errors", not errs)
            ctx.close()
        b.close()
finally:
    srv.terminate()
sys.exit(0 if ok else 1)
