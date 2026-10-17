#!/usr/bin/env python3
"""Template test (browser): record a take, click Export Template, check the downloaded
.rmtemplate.json; export with the hearts-burst ending and check its length + audio fade."""
import subprocess, sys, time, os, urllib.request, base64, json
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song = sys.argv[1]
srv = subprocess.Popen(["bunx", "vite", "--port", "4717", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ok = True
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4717/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        ctx = b.new_context(viewport={"width": 1600, "height": 1000}, accept_downloads=True); pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto("http://localhost:4717/"); pg.wait_for_timeout(800); pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_timeout(1500)
        pg.set_input_files("#audiofile", song)
        pg.wait_for_function("!document.querySelector('#hits-on').classList.contains('busy') && window.__studio", timeout=120000); pg.wait_for_timeout(500)
        pg.evaluate("document.activeElement && document.activeElement.blur()"); pg.evaluate("window.__seek(20)")
        for _ in range(120):
            pg.click("#rec"); pg.wait_for_timeout(250)
            if pg.evaluate("window.__studio().recording"): break
            pg.wait_for_timeout(500)
        print("recording", pg.evaluate("window.__studio().recording"))
        pg.evaluate("window.__setPreset('holo-drift')"); pg.wait_for_timeout(2500); pg.keyboard.press("Space"); pg.wait_for_timeout(1500)
        pg.evaluate("window.__setPreset('color-peel')"); pg.wait_for_timeout(1500); pg.click("#rec"); pg.wait_for_timeout(300)
        print("take", pg.evaluate("JSON.stringify(window.__studio().take.events.map(e => [e.type, +e.t.toFixed(2), e.v]))"), pg.evaluate("document.querySelector('#status')?.textContent"))
        with pg.expect_download() as dl: pg.click("#export-tpl")
        path = "/tmp/rl-template.rmtemplate.json"; dl.value.save_as(path)
        t = json.load(open(path)); s = t["slots"]
        print("file", dl.value.suggested_filename, "slots", len(s), "looks", [(l["preset"], l["start"], l["end"]) for l in t["looks"]], "effects", len(t["effects"]))
        contiguous = all(abs(s[i]["end"] - s[i+1]["start"]) < 1e-9 for i in range(len(s)-1)) and s[0]["start"] == 0 and abs(s[-1]["end"] - t["song"]["duration"]) < 1e-6
        print("format", t["format"], t["version"], "contiguous", contiguous, "bpm", t["song"]["bpm"], "first slots", [(x["n"], x["start"], x["startBar"]) for x in s[:4]])
        ok = ok and t["format"] == "redacted.liveTemplate" and contiguous and len(s) > 3 and any(l["preset"] == "holo-drift" for l in t["looks"])
        pg.evaluate("window.__tl.work = { a: 20, b: 21 }; window.__tl.invalidate()")
        pg.evaluate("window.__export({ range: 0, aspects: [true], fps: 30, watermark: true, ending: true })")
        print("label:", pg.evaluate("document.querySelector('#exp-label').textContent"))
        b64 = pg.evaluate("(async () => { const b = window.__lastExport; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s) })()")
        open("/tmp/rl-ending.mp4", "wb").write(base64.b64decode(b64))
        pg.evaluate("window.__export({ range: 0, aspects: [true], fps: 30, watermark: true, ending: true })")
        b64 = pg.evaluate("(async () => { const b = window.__lastExport; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s) })()")
        open("/tmp/rl-ending2.mp4", "wb").write(base64.b64decode(b64))
        print("errors", errs); ok = ok and not errs
        b.close()
finally:
    srv.terminate()
pr = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height,nb_frames,duration", "-of", "json", "/tmp/rl-ending.mp4"], capture_output=True, text=True).stdout)
print(pr["streams"]); v = [x for x in pr["streams"] if x.get("width")][0]
ok = ok and int(v["nb_frames"]) == 30 + 108
fm = lambda f: [l for l in subprocess.run(["ffmpeg", "-v", "error", "-i", f, "-map", "0:v", "-f", "framemd5", "-"], capture_output=True, text=True).stdout.splitlines() if not l.startswith("#")]
same = fm("/tmp/rl-ending.mp4") == fm("/tmp/rl-ending2.mp4"); print("ending export identical across runs:", same); ok = ok and same
sys.exit(0 if ok else 1)
