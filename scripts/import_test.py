#!/usr/bin/env python3
"""Import Template test (browser): pick a lyric preset (template + cards) with Import Template,
check every lyric card shows at its time (pixel-compare frames to the card PNGs), punch-in over
a gap leaves lyrics alone, undo works, video export includes the card, Export Template round-trips.
Usage: python3 scripts/import_test.py SONG.mp3 PRESET_DIR"""
import subprocess, sys, time, os, urllib.request, base64, json, glob, io
from playwright.sync_api import sync_playwright
from PIL import Image, ImageChops, ImageStat
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song, preset = sys.argv[1], sys.argv[2]
tplf = glob.glob(os.path.join(preset, "*.rmtemplate.json"))[0]; tpl = json.load(open(tplf))
lyr = [s for s in tpl["slots"] if s.get("type") == "lyric"]
files = [tplf] + sorted(glob.glob(os.path.join(preset, "cards", "*.png"))) + sorted(glob.glob(os.path.join(preset, "cards-9x16", "*.png")))
srv = subprocess.Popen(["bunx", "vite", "--port", "4718", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ok = True
def check(name, c):
    global ok; print(("PASS " if c else "FAIL ") + name); ok = ok and bool(c)
def canvas(pg):
    return Image.open(io.BytesIO(base64.b64decode(pg.evaluate("document.getElementById('gl').toDataURL('image/png')").split(",")[1]))).convert("RGB")
def diff(a, b):
    b = b.convert("RGBA"); bg = Image.new("RGBA", b.size, (0, 0, 0, 255)); bg.alpha_composite(b)
    return sum(ImageStat.Stat(ImageChops.difference(a.resize((480, 270)), bg.convert("RGB").resize((480, 270)))).mean) / 3
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4718/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        ctx = b.new_context(viewport={"width": 1600, "height": 1000}, accept_downloads=True); pg = ctx.new_page(); errs = []; dialogs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
        pg.goto("http://localhost:4718/"); pg.wait_for_timeout(800); pg.evaluate("localStorage.clear(); localStorage.setItem('redactedlive.aspect','16:9')"); pg.reload(); pg.wait_for_timeout(1500)
        check("Import Template button visible next to Export Template", pg.is_visible("#import-tpl") and pg.is_visible("#export-tpl"))
        pg.set_input_files("#audiofile", song)
        pg.wait_for_function("!document.querySelector('#hits-on').classList.contains('busy') && window.__studio", timeout=120000); pg.wait_for_timeout(500)
        pg.evaluate("document.querySelector('audio')?.pause?.()")
        pg.set_input_files("#tplfile", files)
        pg.wait_for_function("window.__lastImport", timeout=60000)
        li = pg.evaluate("window.__lastImport"); print("import:", {k: v for k, v in li.items() if k != "missing"}, "dialogs:", dialogs)
        check("song name differs but fingerprint matches: no prompt (auto-match)", not any("Import anyway" in d for d in dialogs))
        check(f"{len(lyr)} lyric cards imported with pictures", li["lyrics"] == len(lyr) == 36 and li["cards"] == 36 and not li["missing"])
        st = pg.evaluate("(() => { const s = window.__studio(); return { n: s.take.lyrics.length, locked: s.take.lyricsLocked, name: s.take.name } })()"); print(st)
        check("lyrics locked by default", st["locked"] is True and pg.is_visible("#lyric-lock"))
        pg.evaluate("window.__studio().take && document.querySelector('audio') && 0")
        # pause and spot-check every card
        pg.evaluate("(() => { const a = [...document.querySelectorAll('audio')][0]; })()")
        pg.evaluate("window.__seek(1); window.__tl && 0"); pg.keyboard.press("Escape")
        pg.evaluate("(() => { const el = window.__audioCheck && window.__audioCheck(); })()")
        pg.evaluate("window.__seekTo(1)"); pg.wait_for_timeout(200); pg.keyboard.press("k"); pg.wait_for_timeout(300)
        bad = []; shown = 0; diffs = []
        for i, s in enumerate(lyr):
            t = round((s["start"] + s["end"]) / 2, 3)
            pg.evaluate(f"window.__seek({t})")
            try: pg.wait_for_function("w => window.__studio().lyricShown === w && window.__live.frames > (window.__f0 || 0)", arg=s["words"], timeout=3000)
            except Exception: pass
            pg.evaluate("window.__f0 = window.__live.frames"); pg.wait_for_function("window.__live.frames > window.__f0 + 1", timeout=5000)
            w = pg.evaluate("window.__studio().lyricShown")
            if w == s["words"]: shown += 1
            else: bad.append((s["words"], w, t))
            if i % 5 == 0 or i == len(lyr) - 1:
                d = diff(canvas(pg), Image.open(os.path.join(preset, s["card"]))); diffs.append((s["words"], round(d, 1)))
        print("not shown:", bad); print("pixel diff vs card (0=identical):", diffs)
        check("all 36 lyric cards on screen at their times", shown == 36)
        check("spot-checked frames match the card PNGs", all(d < 12 for _, d in diffs))
        pg.evaluate("window.__seek(20); window.__f0 = window.__live.frames"); pg.wait_for_function("window.__live.frames > window.__f0 + 2", timeout=5000); check("no card in the intro gap", pg.evaluate("window.__studio().lyricShown") is None)
        # 9:16
        pg.evaluate("window.__setAspect(true)"); pg.wait_for_timeout(300); s0 = lyr[3]; pg.evaluate(f"window.__seek({(s0['start']+s0['end'])/2})"); pg.wait_for_timeout(900)
        d9 = diff(canvas(pg).resize((270, 480)).resize((480, 270)), Image.open(os.path.join(preset, "cards-9x16", os.path.basename(s0["card"]).replace(".png", "_9x16.png"))).resize((270, 480)).resize((480, 270)))
        print("9:16 diff", round(d9, 1)); check("9:16 mode uses *_9x16 cards", d9 < 12)
        pg.evaluate("window.__setAspect(false)"); pg.wait_for_timeout(300)
        # punch-in over the solo gap
        n0 = pg.evaluate("window.__studio().take.events.length")
        pg.evaluate("window.__seek(70)"); pg.wait_for_timeout(200); pg.click("#rec"); pg.wait_for_timeout(500)
        pg.evaluate("window.__setPreset('holo-drift')"); pg.wait_for_timeout(800); pg.keyboard.press("Space"); pg.wait_for_timeout(600); pg.click("#rec"); pg.wait_for_timeout(300)
        st2 = pg.evaluate("(() => { const s = window.__studio(); return { ev: s.take.events.length, ly: s.take.lyrics.length } })()"); print("after punch-in", st2)
        check("punch-in recorded moves, lyrics untouched", st2["ev"] > n0 and st2["ly"] == 36)
        pg.keyboard.press("Control+z"); pg.wait_for_timeout(150)
        check("undo removes the punch-in", pg.evaluate("window.__studio().take.events.length") == n0)
        pg.keyboard.press("Control+Shift+z"); pg.wait_for_timeout(150)
        # unlock, delete one, undo
        pg.click("#lyric-lock"); check("unlock toggle", pg.evaluate("window.__studio().take.lyricsLocked") is False)
        pg.evaluate("(() => { const s = window.__studio(); window.__tl.selLyric = s.take.lyrics[0]; })()"); pg.keyboard.press("Delete"); pg.wait_for_timeout(100)
        n35 = pg.evaluate("window.__studio().take.lyrics.length"); pg.keyboard.press("Control+z"); pg.wait_for_timeout(100)
        check("unlocked delete + undo", n35 == 35 and pg.evaluate("window.__studio().take.lyrics.length") == 36)
        pg.keyboard.press("Control+z"); pg.wait_for_timeout(100); check("undo re-locks", pg.evaluate("window.__studio().take.lyricsLocked") is True)
        # screenshot of the timeline with the lyric lane
        pg.evaluate("window.__tl.t0 = 28; window.__tl.t1 = 64; window.__tl.invalidate(); window.__seek(" + str((lyr[0]['start']+lyr[0]['end'])/2) + ")"); pg.wait_for_timeout(400)
        pg.screenshot(path="/workspace/redactedlive-import-timeline.png")
        pg.locator("#studio").screenshot(path="/workspace/redactedlive-import-studio.png")
        # export template round-trip
        with pg.expect_download() as dl: pg.click("#export-tpl")
        dl.value.save_as("/tmp/rl-import-rt.rmtemplate.json"); rt = json.load(open("/tmp/rl-import-rt.rmtemplate.json"))
        rl = [s for s in rt["slots"] if s.get("type") == "lyric"]
        check("Export Template round-trips 36 locked lyric slots", len(rl) == 36 and all(abs(a["start"] - b["start"]) < 1e-3 and a["words"] == b["words"] and a["card"] == b["card"] and a["locked"] for a, b in zip(rl, lyr)))
        # video export over a lyric card
        s5 = lyr[5]; pg.evaluate(f"window.__tl.work = {{ a: {s5['start']}, b: {s5['start'] + 0.5} }}; window.__tl.invalidate()")
        pg.evaluate("window.__export({ range: 0, aspects: [false], fps: 30, watermark: false, ending: false })")
        b64 = pg.evaluate("(async () => { const b = window.__lastExport; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s) })()")
        open("/tmp/rl-import.mp4", "wb").write(base64.b64decode(b64))
        print("errors", errs); check("no page errors", not errs)
        b.close()
finally:
    srv.terminate()
subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "0.2", "-i", "/tmp/rl-import.mp4", "-frames:v", "1", "/tmp/rl-import-frame.png"])
dv = diff(Image.open("/tmp/rl-import-frame.png").convert("RGB"), Image.open(os.path.join(preset, lyr[5]["card"])))
print("exported frame diff", round(dv, 1)); check("exported MP4 shows the lyric card", dv < 14)
sys.exit(0 if ok else 1)
