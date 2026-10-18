#!/usr/bin/env python3
"""v0.13 test: keypad across windows (pop-out + floating), numpad, new looks + flash check, clip list (100 items,
10-min clip, trim honored in export), quiet-part auto-gain + nudge regions on a drum-less a cappella intro.
Chromium + WebKit at 1024 px and 1920 px. Usage: python3 scripts/v013_test.py SONG.mp3 ASSET_DIR"""
import subprocess, sys, time, os, urllib.request, base64, glob, json
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song, A = sys.argv[1:3]
OUT = "/workspace/v013"; os.makedirs(OUT + "/samples", exist_ok=True)
NEW = ["fx-bass-breathe", "fx-hue-drift", "fx-poster-pulse", "fx-slit-echo", "fx-rgb-orbit", "fx-snare-bloom", "fx-pixel-sliver", "fx-dither-shimmer", "fx-vignette-pulse", "fx-ghost-trail", "nest-soft-lens", "nest-retro-tv", "nest-bar-tour", "nest-bar-pulse"]
srv = subprocess.Popen(["bunx", "vite", "--port", "4731", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
URL = "http://localhost:4731/"; ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
def save_blob(pg, path):
    b64 = pg.evaluate("(async () => { const b = window.__lastExport; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s); })()")
    open(path, "wb").write(base64.b64decode(b64))
def lumas(path, w=64, h=36):
    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", path, "-vf", f"scale={w}:{h},format=gray", "-f", "rawvideo", "-"]); n = w * h
    return [raw[i:i + n] for i in range(0, len(raw) - n + 1, n)]
def flash_stats(path):
    fr = lumas(path); m = [sum(f) / len(f) / 255 for f in fr]
    big = [i for i in range(len(m) - 1) if abs(m[i + 1] - m[i]) > 0.1]
    worst = max((sum(1 for j in big if i <= j < i + 30) for i in range(len(m))), default=0)
    motion = sum(sum(abs(a - b) for a, b in zip(fr[i], fr[i + 1])) / len(fr[i]) for i in range(len(fr) - 1)) / max(1, len(fr) - 1)
    return len(big), worst, motion
def waitlook(pg, slot, ms=4000):
    try: pg.wait_for_function(f"window.__live.preset === window.__presetIds[window.__keypad.slotLooks()[{slot}]]", timeout=ms); return True
    except Exception: return False
def play(pg, on=True):
    if pg.evaluate("window.__live.songPaused") == on: pg.click("#play")
    pg.wait_for_function(f"window.__live.songPaused === {'false' if on else 'true'}", timeout=8000)
def boot(pg, songfile):
    pg.goto(URL); pg.wait_for_function("window.__live && window.__live.pics >= 10", timeout=60000)
    pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_function("window.__live && window.__live.pics >= 10", timeout=60000)
    pg.set_input_files("#audiofile", songfile); pg.wait_for_function("window.__hits && window.__hits().map", timeout=240000)
try:
    for _ in range(60):
        try: urllib.request.urlopen(URL); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        for bn in os.environ.get("BROWSERS", "chromium,webkit").split(","):
            b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]) if bn == "chromium" else p.webkit.launch()
            for vw, vh in [(1024, 700), (1920, 1080)]:
                ctx = b.new_context(viewport={"width": vw, "height": vh}); pg = ctx.new_page(); errs = []
                pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
                boot(pg, song); tag = f"[{bn} {vw}]"
                # --- keypad: pop-out window via the button, then a second window controlling the main one
                with ctx.expect_page() as popi: pg.click("#kp-pop")
                kp = popi.value; kp.wait_for_load_state(); kp.wait_for_function("window.__kpState", timeout=10000)
                check(f"{tag} pop-out keypad opens and connects", kp.evaluate("window.__kpState.slots.length") == 9)
                pg.evaluate("window.__keypad.kpCmd.quantize()") if pg.evaluate("window.__keypad.quantize") else None
                kp.click("button[data-slot='3']")
                check(f"{tag} keypad slot 3 (quantize off) switches the main window's look", waitlook(pg, 2), pg.evaluate("[window.__live.preset, window.__presetIds]"))
                kp.keyboard.press("Numpad5")
                check(f"{tag} numpad 5 in the keypad window works", waitlook(pg, 4))
                kp.click("button[data-cmd='quantize']"); pg.wait_for_function("window.__keypad.quantize"); play(pg)
                kp.click("button[data-slot='1']")
                try: pg.wait_for_function("window.__keypad.pending !== null", polling="raf", timeout=3000); pend = True
                except Exception: pend = None
                dbg = pg.evaluate("[window.__keypad.quantize, window.__live.songPaused]")
                check(f"{tag} quantize on: look waits for the next beat, then switches", pend is not None and waitlook(pg, 0, 8000), dbg)
                f0 = pg.evaluate("window.__live.preset"); pg.keyboard.press("Numpad0"); kp.click("button[data-cmd='nextLook']"); pg.wait_for_timeout(400)
                check(f"{tag} Burst + next-look from keypad", pg.evaluate("window.__live.preset") != f0)
                kp.screenshot(path=f"{OUT}/keypad-popout-{bn}.png"); kp.close()
                # main-window number key, also fullscreen
                pg.keyboard.press("Digit2")
                check(f"{tag} number key 2 in the main window (quantized while playing)", waitlook(pg, 1, 8000))
                # floating keypad
                pg.click("#kp-float-btn"); fr = pg.frame_locator("#kp-float iframe"); fr.locator("button[data-slot='4']").click()
                check(f"{tag} floating keypad (in-page, draggable) controls the look", waitlook(pg, 3, 8000))
                pg.screenshot(path=f"{OUT}/main-keypad-float-{bn}-{vw}.png"); pg.click("#kp-close"); check(f"{tag} floating keypad closes", pg.locator("#kp-float").count() == 0)
                if vw == 1920:
                    try:
                        pg.keyboard.press("f"); pg.wait_for_timeout(800); fs = pg.evaluate("!!document.fullscreenElement")
                        pg.keyboard.press("Numpad6")
                        check(f"{tag} numpad works while the preview is fullscreen (fullscreen={fs})", waitlook(pg, 5, 8000))
                        pg.screenshot(path=f"{OUT}/fullscreen-{bn}.png")
                        if fs: pg.evaluate("document.exitFullscreen()")
                    except Exception as e: check(f"{tag} fullscreen keys", False, str(e)[:100])
                # tooltips + all new looks render
                tips = pg.evaluate("[...document.querySelectorAll('#board .tile')].map(t => t.title).filter(t => t.includes('Comfort:')).length")
                check(f"{tag} comfort rating in tooltips ({tips} tiles)", tips >= 19)
                play(pg); pg.wait_for_timeout(500)
                for id in NEW:
                    f0 = pg.evaluate("window.__live.frames"); pg.evaluate(f"window.__setPreset('{id}')"); pg.wait_for_timeout(1500)
                    if pg.evaluate("window.__live.frames") - f0 < 2: check(f"{tag} {id} renders", False)
                check(f"{tag} all 14 new looks render, no errors", not errs, errs[:2]); play(pg, False)
                pg.screenshot(path=f"{OUT}/board-{bn}-{vw}.png")
                # --- clip list: 97 pictures + 2 videos + 1 audio (+10 defaults)
                files = sorted(glob.glob(A + "/imgs/*.png")) + [A + "/redclock_20s.mp4", A + "/long_10min.mp4", A + "/clip_tone_30s.mp3"]
                pg.click("#clip-list-btn"); pg.set_input_files("#clipfile", files); pg.wait_for_function("window.__clips.items().length >= 110", timeout=120000); pg.wait_for_timeout(800)
                items = pg.evaluate("window.__clips.items().map(i => [i.kind, i.dur])")
                kinds = {k for k, d in items}
                check(f"{tag} clip list holds {len(items)} items incl. video+audio with durations", len(items) >= 110 and {"video", "audio", "image"} <= kinds and any(k == "video" and d and d > 590 for k, d in items))
                t0 = time.time()
                for y in range(0, 8000, 400): pg.evaluate(f"document.getElementById('cp-scroll').scrollTop = {y}"); pg.wait_for_timeout(30)
                rows = pg.evaluate("window.__clips.rows()")
                check(f"{tag} virtualized: {rows} rows in the DOM after scrolling 110 items ({time.time() - t0:.1f} s)", rows < 30)
                pg.screenshot(path=f"{OUT}/clip-list-{bn}-{vw}.png")
                # drag the 10-min clip's end handle
                pg.evaluate("document.getElementById('cp-scroll').scrollTop = window.__clips.items().findIndex(i => i.name === 'long_10min.mp4') * 68"); pg.wait_for_timeout(400)
                row = pg.locator(".cp-row", has_text="long_10min"); row.locator(".zi").click()
                row.locator(".cp-strip-scroll").evaluate("e => e.scrollLeft = e.scrollWidth"); pg.wait_for_timeout(200)
                h = row.locator(".cp-h.b"); bb = h.bounding_box(); sb = row.locator(".cp-strip-scroll").bounding_box()
                pg.mouse.move(bb["x"] + 5, bb["y"] + 10); pg.mouse.down(); pg.mouse.move(bb["x"] - 120, bb["y"] + 10, steps=6); pg.mouse.up(); pg.wait_for_timeout(200)
                tr = pg.evaluate("window.__clips.getTrim(window.__clips.items().find(i => i.name === 'long_10min.mp4').key, 600)")
                check(f"{tag} drag-trim on the zoomed 10-min clip saved ({tr['a']:.1f}–{tr['b']:.1f} s)", tr["b"] < 599)
                pg.click("#cp-close")
                if bn == "chromium" and vw == 1024:
                    # trim honored in export: red channel encodes clip time (12/s); trim 10–12 s
                    pg.evaluate("(() => { const it = window.__clips.items().find(i => i.name === 'redclock_20s.mp4'); window.__clips.setTrim(it.key, { a: 10, b: 12 }); window.__clips.holdKey(it.key); window.__setPreset('fx-hue-drift'); })()")
                    pg.evaluate("window.__export({ from: 30, to: 33, aspects: [false], fps: 30, watermark: false, ending: false })"); save_blob(pg, f"{OUT}/trim_export.mp4")
                    raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", f"{OUT}/trim_export.mp4", "-vf", "crop=8:8:iw/2-4:ih/2-4,scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])
                    reds = [raw[i] for i in range(0, len(raw), 3)]; ts = [r / 12 for r in reds]
                    print("   clip time per exported frame (from red):", [round(x, 1) for x in ts[::10]])
                    check(f"{tag} export honors the 10–12 s trim (clip time {min(ts):.1f}–{max(ts):.1f} s)", min(ts) > 9.0 and max(ts) < 13.0)
                    # new-look samples + flash check on a held single picture
                    pg.evaluate("window.__clips.holdKey(window.__clips.items().find(i => i.kind === 'image' && !i.name.startsWith('pic_')).key)")
                    for id in NEW:
                        pg.evaluate(f"window.__setPreset('{id}')"); pg.evaluate("window.__export({ from: 40, to: 46, aspects: [false], fps: 30, watermark: false, ending: false })")
                        out = f"{OUT}/samples/{id}.mp4"; save_blob(pg, out); nb, worst, mo = flash_stats(out)
                        check(f"{tag} {id}: {nb} >10% luma jumps, worst {worst} in any 1 s (WCAG < 3)", worst < 3)
                ctx.close()
            # --- quiet intro: auto-gain + nudge (once per browser)
            ctx = b.new_context(viewport={"width": 1024, "height": 700}); pg = ctx.new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
            boot(pg, A + "/acapella_intro_test.mp3"); pg.evaluate("window.__setPreset('fx-vignette-pulse')")
            pg.evaluate("window.__seek(2)"); play(pg); pg.wait_for_timeout(4000)
            q = pg.evaluate("window.__live.quietMid"); play(pg, False)
            check(f"[{bn}] auto-gain reacts during the drum-less intro (quietMid {q})", q is not None and q > 0.02)
            pg.click("#nudge-btn"); pg.evaluate("window.__seek(0.5)"); pg.select_option("#ng-fx", "breathe"); pg.fill("#ng-amt", "0.8")
            pg.evaluate("window.__studio().work"); pg.evaluate("(() => { const t = window.__studio(); })()")
            pg.click("#ng-add"); pg.wait_for_timeout(300)
            ns = pg.evaluate("window.__nudge.list()")
            check(f"[{bn}] nudge region added from the playhead ({ns[0]['a']:.1f}–{ns[0]['b']:.1f} s, {ns[0]['fx']})" if ns else f"[{bn}] nudge added", len(ns) == 1)
            pg.screenshot(path=f"{OUT}/nudge-{bn}.png")
            pg.evaluate("window.__seek(1.5)"); play(pg); pg.wait_for_timeout(1500)
            check(f"[{bn}] nudge active in preview", pg.evaluate("window.__live.nudge") == "breathe"); play(pg, False)
            pg.reload(); pg.wait_for_function("window.__live", timeout=60000); pg.set_input_files("#audiofile", A + "/acapella_intro_test.mp3"); pg.wait_for_function("window.__hits && window.__hits().map && window.__studio().take", timeout=240000)
            check(f"[{bn}] nudge saved with the take (after reload)", len(pg.evaluate("window.__nudge.list()")) == 1)
            if bn == "chromium":
                pg.evaluate("window.__setPreset('fx-vignette-pulse')"); pg.evaluate("window.__clips.holdKey(window.__clips.items()[0].key)")
                pg.evaluate("window.__export({ from: 0, to: 8, aspects: [false], fps: 30, watermark: false, ending: false })"); save_blob(pg, f"{OUT}/samples/quiet_intro_autogain_nudge.mp4")
                pg.evaluate("window.__nudge.setAutoGain(false); window.__studio().take.nudges.forEach(n => n.on = false)")
                pg.evaluate("window.__export({ from: 0, to: 8, aspects: [false], fps: 30, watermark: false, ending: false })"); save_blob(pg, f"{OUT}/quiet_intro_before.mp4")
                _, w1, _ = flash_stats(f"{OUT}/samples/quiet_intro_autogain_nudge.mp4")
                def region_motion(path):  # mean frame diff inside the nudge region (0.6–4.4 s), picture cuts excluded
                    fr = lumas(path); d = [sum(abs(a - b) for a, b in zip(fr[i], fr[i + 1])) / len(fr[i]) for i in range(18, 132)]
                    d = [x for x in d if x < 2.0]; return sum(d) / max(1, len(d))
                m1 = region_motion(f"{OUT}/samples/quiet_intro_autogain_nudge.mp4"); m0 = region_motion(f"{OUT}/quiet_intro_before.mp4")
                print(f"   intro motion inside the nudge region (mean abs frame diff, cuts excluded): before {m0:.3f}  with auto-gain+nudge {m1:.3f}")
                check(f"[{bn}] export: visible motion appears in the quiet intro ({m0:.3f} → {m1:.3f}), still comfortable (worst {w1}/s)", m1 > m0 * 1.25 and w1 < 3)
            check(f"[{bn}] quiet test: no page errors", not errs, errs[:2]); ctx.close(); b.close()
finally:
    srv.terminate()
sys.exit(0 if ok else 1)
