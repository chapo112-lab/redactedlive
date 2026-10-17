#!/usr/bin/env python3
"""Stale-state test: an old (v0.8) lyric import + cards added as Pictures, then the new preset zip.
The fresh import must replace the old take, cards must leave Pictures for the LYRICS lane, and real
playback must show the right card at 0:15 (none), 0:33, 1:01, 1:47. Screenshots in /workspace/rl-stale-*.png.
Usage: python3 scripts/stale_state_test.py SONG.mp3 NEW_PRESET.zip OLD_PRESET_DIR"""
import subprocess, sys, time, os, urllib.request, glob, csv, json
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song, zp, old = sys.argv[1:4]
srv = subprocess.Popen(["bunx", "vite", "--port", "4723", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ok = True
def check(n, c):
    global ok; print(("PASS " if c else "FAIL ") + n); ok = ok and bool(c)
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4723/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        ctx = b.new_context(viewport={"width": 1600, "height": 1000}); pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
        pg.goto("http://localhost:4723/"); pg.wait_for_timeout(800); pg.evaluate("localStorage.clear(); indexedDB.deleteDatabase('redactedlive-cards'); localStorage.setItem('redactedlive.aspect','16:9')"); pg.reload(); pg.wait_for_timeout(1500)
        pg.set_input_files("#audiofile", song); pg.wait_for_function("window.__studio && window.__hits && window.__hits().map", timeout=120000); pg.wait_for_timeout(500)
        # 1) old preset json alone (like v0.8.x), skip the cards dialog, then cards added via Add pictures
        pg.set_input_files("#tplfile", glob.glob(old + "/*.rmtemplate.json")); pg.wait_for_function("window.__lastImport", timeout=60000); pg.wait_for_timeout(300)
        if pg.is_visible("#cards-skip"): pg.click("#cards-skip")
        pg.evaluate("window.__lastImport = null")
        pg.set_input_files("#imgfile", sorted(glob.glob(old + "/cards/*.png"))); pg.wait_for_timeout(4000)
        st = pg.evaluate("({ pics: window.__live.pics, cardsAsPics: window.__cardsRaw ? 0 : 0, first: window.__studio().take.lyrics[0].start, takes: window.__studio().takes })")
        print("after old import + cards via Add pictures:", st)
        check("cards added via Add pictures go to the LYRICS lane, not Pictures (pictures stay 10)", st["pics"] == 10)
        # 2) reload (state saved in browser), then import the new zip
        pg.reload(); pg.wait_for_timeout(1500); pg.set_input_files("#audiofile", song); pg.wait_for_function("window.__studio && window.__studio().take && window.__hits().map", timeout=120000); pg.wait_for_timeout(800)
        print("old take after reload:", pg.evaluate("window.__studio().take.name"), pg.evaluate("window.__studio().take.lyrics[0].start"), pg.evaluate("document.querySelector('#audio-status').textContent"))
        pg.set_input_files("#tplfile", zp); pg.wait_for_function("window.__lastImport", timeout=60000); pg.wait_for_timeout(800)
        s = pg.evaluate("(() => { const s = window.__studio(); return { takes: s.takes, name: s.take.name, align: !!s.take.align, L: s.take.lyrics.map(l => [l.words, l.start, l.end]) } })()")
        rows = [r for r in csv.DictReader(open(os.path.join(os.path.dirname(zp), "lyrics.csv")))]
        print("takes", s["takes"], "first", s["L"][0], "instead", [l for l in s["L"] if l[0] == "instead"], "mama", [l for l in s["L"] if l[0] == "Mama's"])
        check("fresh import replaces the old imported take (1 take)", s["takes"] == 1)
        check("new take has the song fingerprint (Auto-align enabled)", s["align"] and pg.is_enabled("#lyr-auto"))
        check("times match lyrics.csv exactly", len(s["L"]) == len(rows) and all(abs(l[1] - float(r["start"])) < 0.002 and l[0] == r["words"] for l, r in zip(s["L"], rows)))
        check("Smokestack ~32.8 s, instead ~61.1 s, Mama's ~107.3 s", abs(s["L"][0][1] - 32.8) < 0.05 and any(l[0] == "instead" and abs(l[1] - 61.138) < 0.05 for l in s["L"]) and any(l[0] == "Mama's" and abs(l[1] - 107.253) < 0.05 for l in s["L"]))
        check("no lyric cards missing", not pg.evaluate("window.__lastImport.missing.length"))
        # 3) real playback screenshots
        def at(t, label):
            pg.evaluate("window.__lyrLog = []"); pg.evaluate(f"window.__seekTo({t - 1.2})"); pg.wait_for_timeout(1500)
            log = pg.evaluate("window.__lyrLog"); pg.evaluate("window.__lyrLog = undefined")
            pg.screenshot(path=f"/workspace/rl-stale-{label}.png")
            L = pg.evaluate("window.__studio().take.lyrics")
            exp = lambda tt: next((l["words"] for l in L if l["start"] <= tt < l["end"]), None)
            bad = [x for x in log if x["w"] != exp(x["t"])]
            last = log[-1] if log else None
            print(label, "frames", len(log), "last", last and (round(last["t"], 2), last["w"]), "mismatches", len(bad))
            return log, bad
        for t, label, want in [(15.2, "0m15", None), (33.3, "0m33", "Smokestack"), (61.5, "1m01", "instead"), (107.6, "1m47", "old")]:
            log, bad = at(t, label)
            check(f"{label}: every playback frame shows the lyrics.csv card for its time (last = {log[-1]["w"] if log else None})", bool(log) and not bad)
        pg.evaluate("document.querySelector('#stop').click()")
        thumbs = pg.evaluate("[...document.querySelectorAll('#thumbs .thumb img')].map(i => i.src).filter(s => s.startsWith('blob:')).length")
        check("no card pictures left in the Pictures strip", thumbs == 0)
        print("errors", errs); check("no page errors", not errs)
        b.close()
finally:
    srv.terminate()
sys.exit(0 if ok else 1)
