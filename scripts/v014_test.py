#!/usr/bin/env python3
"""v0.14: REDACTED heart burst (keypad/key, overlay drawn, poofs in export audio, flash-safe) + Save that moment
(keypad, rolling log → MP4 of the last N s with the moves as performed). Chromium + WebKit. Usage: v014_test.py SONG.mp3"""
import subprocess, sys, time, os, urllib.request, base64, numpy as np
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song = sys.argv[1]; OUT = "/workspace/v014"; os.makedirs(OUT, exist_ok=True)
srv = subprocess.Popen(["bunx", "vite", "--port", "4781", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
def save_blob(pg, path):
    b64 = pg.evaluate("(async () => { const b = window.__lastExport; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s); })()")
    open(path, "wb").write(base64.b64decode(b64))
def play(pg, on=True):
    if pg.evaluate("window.__live.songPaused") == on: pg.click("#play")
    pg.wait_for_function(f"window.__live.songPaused === {'false' if on else 'true'}", timeout=8000)
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4781/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        for bn in os.environ.get("BROWSERS","chromium,webkit").split(","):
            b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]) if bn == "chromium" else p.webkit.launch()
            ctx = b.new_context(viewport={"width": 1024, "height": 700}); pg = ctx.new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
            pg.goto("http://localhost:4781/"); pg.wait_for_function("window.__live && window.__live.pics >= 10", timeout=60000)
            pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_function("window.__live && window.__live.pics >= 10", timeout=60000)
            pg.set_input_files("#audiofile", song); pg.wait_for_function("window.__hits && window.__hits().map", timeout=240000)
            check(f"[{bn}] badge shows v0.14.0", "0.14.0" in pg.content())
            with ctx.expect_page() as pi: pg.click("#kp-pop")
            kp = pi.value; kp.wait_for_load_state(); kp.wait_for_function("window.__kpState", timeout=10000)
            check(f"[{bn}] keypad shows heart + moment buttons", kp.locator("button[data-cmd='heart']").count() == 1 and kp.locator("button[data-cmd='moment']").count() == 1)
            pg.evaluate("window.__seek(0)"); play(pg); pg.wait_for_timeout(1500)
            kp.locator("button[data-cmd='heart']").click(); pg.wait_for_function("window.__heartCount === 1", timeout=5000); pg.wait_for_timeout(700)
            px = pg.evaluate("(() => { const c = document.getElementById('heart-ov'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 16) if (d[i] > 40) n++; return [n, c.width, c.height]; })()")
            check(f"[{bn}] keypad ♥ draws the REDACTED heart burst overlay ({px[0]} lit samples on {px[1]}×{px[2]})", px[0] > 500)
            pg.screenshot(path=f"{OUT}/heart-live-{bn}.png")
            kp.locator("button[data-cmd='nextLook']").click(); pg.wait_for_timeout(900); pg.keyboard.press("h"); pg.wait_for_timeout(1500)
            check(f"[{bn}] H key in the main window fires a heart burst", pg.evaluate("window.__heartCount") == 2)
            pg.wait_for_timeout(2500)  # overlay must clear once bursts end
            clr = pg.evaluate("(() => { const c = document.getElementById('heart-ov'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 64) if (d[i] > 0) n++; return n; })()")
            check(f"[{bn}] overlay clears after the burst (no cost when idle)", clr == 0, clr)
            mt = pg.evaluate("(() => { const m = window.__moment.take(15); return { a: m.a, b: m.b, ev: m.tk.events.map(e => e.type) } })()")
            check(f"[{bn}] rolling log: last 15 s holds the look change + 2 hearts ({mt['ev']})", mt["ev"].count("heart") == 2 and "preset" in mt["ev"])
            if bn == "chromium":
                kp.locator("button[data-cmd='moment']").click()
                pg.wait_for_function("window.__lastMoment", timeout=600000)
                save_blob(pg, f"{OUT}/save_moment_sample.mp4"); lm = pg.evaluate("window.__lastMoment")
                dur = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f"{OUT}/save_moment_sample.mp4"]))
                check(f"[{bn}] keypad 💾 saved the moment: {dur:.1f} s MP4 ({lm['a']:.1f}–{lm['b']:.1f} s song time, {lm['events']} moves)", abs(dur - (lm["b"] - lm["a"])) < 0.6)
                # hearts visible in the export near the first heart (≈1.5 s in)
                raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", f"{OUT}/save_moment_sample.mp4", "-vf", "scale=96:54", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]); n = 96 * 54 * 3
                fr = [np.frombuffer(raw[i:i + n], np.uint8).reshape(54, 96, 3).astype(int) for i in range(0, len(raw) - n + 1, n)]
                pink = [int(((f[..., 0] > 200) & (f[..., 2] > 120) & (f[..., 1] < 140)).sum()) for f in fr]
                m = [f.mean() / 255 for f in fr]; big = [i for i in range(len(m) - 1) if abs(m[i + 1] - m[i]) > 0.1]; worst = max((sum(1 for j in big if i <= j < i + 30) for i in range(len(m))), default=0)
                print("   pink pixels per 0.5 s:", pink[::15])
                check(f"[{bn}] heart burst is in the saved MP4, flash-safe (worst {worst} big jumps / 1 s)", max(pink) > 60 and worst < 3)
                # poofs in the audio: low band (40–200 Hz) energy just after pop times vs the plain song
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", f"{OUT}/save_moment_sample.mp4", "-ac", "1", "-ar", "22050", "-f", "f32le", "/tmp/m.raw"])
                subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(lm["a"]), "-t", str(lm["b"] - lm["a"]), "-i", song, "-ac", "1", "-ar", "22050", "-f", "f32le", "/tmp/s.raw"])
                x = np.fromfile("/tmp/m.raw", np.float32); y = np.fromfile("/tmp/s.raw", np.float32); L = min(len(x), len(y))
                c = np.correlate(x[:L][:22050 * 3], y[:L][:22050 * 3 - 2000], "valid"); sh = int(np.argmax(c))
                res = x[sh:sh + L - 3000] - y[:L - 3000] * (np.dot(x[sh:sh + L - 3000], y[:L - 3000]) / max(1e-9, np.dot(y[:L - 3000], y[:L - 3000])))
                rms = lambda a: float(np.sqrt(np.mean(a ** 2))) if len(a) else 0
                win = [rms(res[int(s * 22050):int(s * 22050) + 3000]) for s in np.arange(0, len(res) / 22050 - 0.2, 0.1)]
                peak, base = max(win), float(np.median(win))
                print(f"   residual (export − song) rms per 0.1 s: peak {peak:.4f} median {base:.4f}")
                check(f"[{bn}] soft poofs are mixed into the export audio (residual peak {peak:.3f} vs median {base:.3f})", peak > 4 * base and peak < 0.25)
            check(f"[{bn}] no page errors", not errs, errs[:2]); kp.close(); ctx.close(); b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
