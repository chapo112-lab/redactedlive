#!/usr/bin/env python3
"""Export test: records a short take, exports the work area (16:9 + 9:16, watermark, ending) twice and checks they match frame-for-frame."""
import subprocess, sys, time, os, urllib.request, base64, hashlib, json
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song = sys.argv[1]
srv = subprocess.Popen(["bunx", "vite", "--port", "4716", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
out = []
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4716/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        ctx = b.new_context(viewport={"width": 1600, "height": 1000}, accept_downloads=True); pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto("http://localhost:4716/"); pg.wait_for_timeout(800); pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_timeout(1200)
        pg.set_input_files("#audiofile", song)
        pg.wait_for_function("!document.querySelector('#hits-on').classList.contains('busy') && window.__studio", timeout=120000); pg.wait_for_timeout(500)
        pg.evaluate("window.__seek(30)"); pg.keyboard.press("r"); pg.wait_for_timeout(500)
        pg.evaluate("window.__setPreset('soft-flash')"); pg.wait_for_timeout(700); pg.keyboard.press("Space"); pg.wait_for_timeout(500)
        pg.evaluate("window.__setPreset('color-peel')") ; pg.wait_for_timeout(500); pg.keyboard.press("r")
        pg.evaluate("window.__tl.work = { a: 30, b: 33 }; window.__tl.invalidate()")
        print("dbg", pg.evaluate("({ve: typeof VideoEncoder, ex: window.__export.toString().slice(0,80), st: JSON.stringify(window.__studio().work)})"))
        pg.on("dialog", lambda d: (print("DIALOG", d.message), d.dismiss()))
        pg.on("console", lambda m: print("CONSOLE", m.text) if m.type in ("error","warning") else None)
        print("try", pg.evaluate("window.__export({range:0,aspects:[false],fps:30}).then(() => ({l: document.querySelector('#exp-label').textContent, b: !!window.__lastExport})).catch(e => 'ERR ' + e.message + e.stack)"))
        for run in range(2):
            for v in (False, True):
                pg.evaluate(f"window.__export({{ range: 0, aspects: [{'true' if v else 'false'}], fps: 30, watermark: true, ending: {'true' if v else 'false'} }})")
                print("label:", pg.evaluate("document.querySelector('#exp-label').textContent"), errs)
                b64 = pg.evaluate("(async () => { const b = window.__lastExport; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s) })()")
                path = f"/tmp/rl-export-{run}-{'v' if v else 'w'}.mp4"; open(path, "wb").write(base64.b64decode(b64)); out.append(path)
                print("label:", pg.evaluate("document.querySelector('#exp-label').textContent"))
        print("errors", errs)
        b.close()
finally:
    srv.terminate()
ok = True
for v in ("w", "v"):
    a, c = f"/tmp/rl-export-0-{v}.mp4", f"/tmp/rl-export-1-{v}.mp4"
    probe = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height,r_frame_rate,duration", "-of", "json", a], capture_output=True, text=True).stdout)
    print(v, probe["streams"])
    fm = lambda f: subprocess.run(["ffmpeg", "-v", "error", "-i", f, "-map", "0:v", "-f", "framemd5", "-"], capture_output=True, text=True).stdout.splitlines()
    A, C = [l for l in fm(a) if not l.startswith("#")], [l for l in fm(c) if not l.startswith("#")]
    same = A == C; print(v, "frames", len(A), "identical across runs:", same); ok = ok and same and len(A) > 0
sys.exit(0 if ok else 1)
