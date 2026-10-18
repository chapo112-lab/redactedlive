#!/usr/bin/env python3
"""v0.11 test: export part (custom range length), combos + comfort glitches render, compact board at 1024 px.
Chromium + WebKit. Sample clips to /workspace/samples/<id>.mp4 (Chromium, WebCodecs).
Usage: python3 scripts/v011_test.py SONG.mp3"""
import subprocess, sys, time, os, urllib.request, base64, json
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song = sys.argv[1]
NEW = ["combo-phantom-edge", "combo-holo-ghost", "micro-chroma", "scan-breathe", "grain-shimmer", "edge-peel-drift", "vocal-swell"]
os.makedirs("/workspace/samples", exist_ok=True)
srv = subprocess.Popen(["bunx", "vite", "--port", "4727", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
def dur(path): return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]).decode().strip())
def save_blob(pg, path):
    b64 = pg.evaluate("(async () => { const b = window.__lastExport; const buf = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode(...buf.subarray(i, i + 32768)); return btoa(s); })()")
    open(path, "wb").write(base64.b64decode(b64))
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4727/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        for bn in os.environ.get("BROWSERS", "chromium,webkit").split(","):
            b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]) if bn == "chromium" else p.webkit.launch()
            pg = b.new_context(viewport={"width": 1024, "height": 700}).new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
            pg.goto("http://localhost:4727/"); pg.wait_for_function("window.__live && window.__live.pics >= 10", timeout=60000)
            pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_function("window.__live && window.__live.pics >= 10", timeout=60000)
            pg.set_input_files("#audiofile", song); pg.wait_for_function("window.__hits && window.__hits().map", timeout=180000)
            # compact board
            tiles = pg.evaluate("[...document.querySelectorAll('#board .tile')].map(t => { const r = t.getBoundingClientRect(); return [r.width, r.height, r.right]; })")
            check(f"[{bn}] compact board: {len(tiles)} tiles, all ≤ 110 px tall and inside 1024 px", tiles and all(h <= 110 and r <= 1024 for w, h, r in tiles), tiles[:3])
            check(f"[{bn}] all 7 new looks on the board", pg.evaluate("(() => { const n = [...document.querySelectorAll('#board .tile .name')].map(x => x.textContent); return ['Static Phantom + Electric Edge','Holo Drift + Ghost Peel','Micro Chroma','Scanline Breathe','Grain Shimmer','Edge Peel Drift','Vocal Swell'].every(w => n.some(x => x.startsWith(w))) })()"))
            pg.evaluate("window.__seek && window.__seek(40)"); pg.click("#play"); pg.wait_for_timeout(500)
            pg.screenshot(path=f"/workspace/v011-board-{bn}.png")
            for id in NEW:
                f0 = pg.evaluate("window.__live.frames"); pg.evaluate(f"window.__setPreset('{id}')"); pg.wait_for_timeout(3000)
                f1 = pg.evaluate("window.__live.frames")
                check(f"[{bn}] {id} renders (frames {f1 - f0}), no errors", f1 - f0 >= 3 and not errs, errs[:2])
                if id in ("combo-phantom-edge", "micro-chroma"): pg.screenshot(path=f"/workspace/v011-{id}-{bn}.png")
            pg.click("#play")
            # export dialog: options + custom range
            pg.click("#export"); pg.wait_for_timeout(300)
            opts = pg.evaluate("[...document.querySelectorAll('#exp-range option')].map(o => o.textContent)")
            check(f"[{bn}] 'All or part' has options incl. Custom and playhead parts ({len(opts)})", len(opts) >= 5 and any("Custom" in o for o in opts), opts)
            pg.select_option("#exp-range", label="Custom… (type From / To below)")
            pg.fill("#exp-from", "0:30.00"); pg.fill("#exp-to", "0:38.50")
            check(f"[{bn}] custom range shows length 8.50 s", "8.50" in pg.text_content("#exp-len"), pg.text_content("#exp-len"))
            pg.screenshot(path=f"/workspace/v011-export-{bn}.png")
            if bn == "chromium":
                pg.evaluate("window.__setPreset('ghost-peel')")
                pg.click("#exp-go"); pg.wait_for_function("document.querySelector('#exp-label').textContent.startsWith('Saved') || document.querySelector('#exp-label').textContent.startsWith('Export failed')", timeout=600000)
                save_blob(pg, "/workspace/samples/partial-0m30-0m38.5.mp4"); d = dur("/workspace/samples/partial-0m30-0m38.5.mp4")
                check(f"[{bn}] partial export file is 8.5 s (got {d:.2f} s)", abs(d - 8.5) < 0.15)
                pg.click("#exp-cancel")
                for id in NEW:
                    if id == "vocal-swell": pass
                    pg.evaluate(f"window.__setPreset('{id}')")
                    pg.evaluate("window.__export({ from: 40, to: 46, aspects: [false], fps: 30, watermark: false, ending: false })")
                    out = f"/workspace/samples/{id}.mp4"; save_blob(pg, out)
                    d = dur(out)
                    # comfort: frame-to-frame mean luma change (flash proxy)
                    lum = subprocess.check_output(["ffmpeg", "-v", "error", "-i", out, "-vf", "scale=64:36,format=gray", "-f", "rawvideo", "-"])
                    n = 64 * 36; means = [sum(lum[i:i + n]) / n / 255 for i in range(0, len(lum) - n + 1, n)]
                    big = [i for i, (a, c) in enumerate(zip(means, means[1:])) if abs(c - a) > 0.1]
                    worst = max((sum(1 for j in big if i <= j < i + 30) for i in range(len(means))), default=0)
                    print(f"   sample {out}: {d:.2f} s, >10% luma jumps: {len(big)} at frames {big}, worst in any 1 s: {worst}")
                    check(f"[{bn}] sample {id} is 6 s", abs(d - 6) < 0.15)
                    if id not in ("combo-phantom-edge", "combo-holo-ghost"): check(f"[{bn}] {id}: under 3 flash-sized luma changes in any 1 s (WCAG 2.3.1)", worst < 3)
            check(f"[{bn}] no page errors", not errs, errs[:3])
            b.close()
finally:
    srv.terminate()
sys.exit(0 if ok else 1)
