#!/usr/bin/env python3
"""Load-order / picker / preset test in Chromium AND WebKit.
Every flow must end with all lyric cards on the LYRICS lane, 0 missing, the cards dialog closed, the user's own
2 extra pictures kept (10 defaults + 2) and no card in Pictures.
Usage: python3 scripts/load_order_test.py SONG.mp3 PRESET_DIR PRESET.zip EXTRA_PICS_DIR"""
import subprocess, sys, time, os, urllib.request, glob
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song, pdir, zp, extra = sys.argv[1:5]
tpl = glob.glob(pdir + "/*.rmtemplate.json"); cards = sorted(glob.glob(pdir + "/cards/*.png")); extras = sorted(glob.glob(extra + "/*.png"))
srv = subprocess.Popen(["bunx", "vite", "--port", "4724", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}")); ok = ok and bool(c)
DROP_JS = """async (urls) => { const dt = new DataTransfer();
  for (const u of urls) { const b = await (await fetch(u)).blob(); dt.items.add(new File([b], decodeURIComponent(u.split('/').pop()), { type: b.type })); }
  document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }"""
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4724/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        for bname in ["chromium", "webkit"]:
            if bname == "chromium": b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
            else: b = p.webkit.launch()
            def fresh():
                ctx = b.new_context(viewport={"width": 1500, "height": 950}); pg = ctx.new_page(); errs = []
                pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
                pg.goto("http://localhost:4724/"); pg.wait_for_function("window.__cardState && window.__live && window.__live.pics >= 10", timeout=60000); pg.wait_for_timeout(500)
                return ctx, pg, errs
            def song_in(pg): pg.set_input_files("#audiofile", song); pg.wait_for_function("window.__studio && window.__hits && window.__hits().map", timeout=180000); pg.wait_for_timeout(500)
            def tpl_json(pg): pg.set_input_files("#tplfile", tpl); pg.wait_for_timeout(1500)
            def settle(pg): pg.wait_for_function("(() => { const s = window.__cardState(); const t = document.querySelector('#audio-status').textContent; return s.dlg || /ready|Kept|Imported|Loaded|Moved/.test(t) })()", timeout=180000)
            def pics_in(pg): pg.set_input_files("#imgfile", extras + cards); pg.wait_for_timeout(2500)
            def folder_in(pg): pg.set_input_files("#cardsdir", pdir + "/cards"); pg.wait_for_timeout(3000)
            def zip_in(pg): pg.set_input_files("#cardsfiles", zp); pg.wait_for_timeout(4000)
            def preset(pg): pg.select_option("#preset-sel", label="Rust Belt Halo"); pg.wait_for_timeout(5000)
            def drop_folder(pg):
                urls = ["/presets/rust-belt-halo/cards/" + os.path.basename(c) for c in cards]
                pg.evaluate(DROP_JS, urls); pg.wait_for_timeout(3000)
            def drop_all(pg):
                pg.evaluate(DROP_JS, ["/presets/rust-belt-halo/rust-belt-halo.rmtemplate.json"] + ["/presets/rust-belt-halo/cards/" + os.path.basename(c) for c in cards]); pg.wait_for_timeout(4000)
            def extras_in(pg): pg.set_input_files("#imgfile", extras); pg.wait_for_timeout(1000)
            flows = {
                "preset → song": [preset, settle, song_in, extras_in],
                "song → preset": [song_in, preset, extras_in],
                "pictures+cards → song → template json": [pics_in, settle, song_in, tpl_json],
                "template json → song → pick cards FOLDER": [extras_in, tpl_json, song_in, folder_in],
                "song → template json → pick preset ZIP": [extras_in, song_in, tpl_json, zip_in],
                "song → drop cards folder → template json": [extras_in, song_in, drop_folder, settle, tpl_json],
                "song → template json → drop cards": [extras_in, song_in, tpl_json, drop_folder],
                "pictures → drop template+cards → song": [extras_in, drop_all, settle, song_in],
            }
            for name, steps in flows.items():
                ctx, pg, errs = fresh()
                pg.evaluate("localStorage.clear(); indexedDB.deleteDatabase('redactedlive-cards'); localStorage.setItem('redactedlive.aspect','16:9')"); pg.reload()
                pg.wait_for_function("window.__cardState && window.__live && window.__live.pics >= 10", timeout=60000); pg.wait_for_timeout(500)
                for st in steps: st(pg)
                try: pg.wait_for_function("(() => { const s = window.__cardState(); return s.lyrics === 36 && s.missing === 0 && !s.dlg })()", timeout=240000)
                except Exception: pass
                pg.wait_for_timeout(1000)
                s = pg.evaluate("window.__cardState()")
                good = s["lyrics"] == 36 and s["missing"] == 0 and not s["dlg"] and s["pics"] == 12 and not any(n[:3].isdigit() for n in s["picNames"]) and not errs
                check(f"[{bname}] {name}", good, {k: s[k] for k in ("lyrics", "missing", "dlg", "pics", "tex")} | {"errs": errs[:2], "status": pg.text_content("#audio-status")})
                if name == "song → preset": pg.screenshot(path=f"/workspace/rl-preset-{bname}.png")
                ctx.close()
            b.close()
finally:
    srv.terminate()
sys.exit(0 if ok else 1)
