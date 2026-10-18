#!/usr/bin/env python3
"""v0.17.2: GIFs animate through EVERY import path, detected by bytes (uppercase .GIF, no MIME, animated WebP/APNG
saved as .gif), incl. after a cut-map zip import and after deleting the preset pictures; a GIF that truly can't be
decoded shows a ⚠ badge. Usage: v0172_test.py [CUTMAP.zip] [extra real GIFs...]"""
import subprocess, sys, time, os, urllib.request, json, base64
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); F = root + "/tests/fixtures"
zipf = sys.argv[1] if len(sys.argv) > 1 else None; extra = sys.argv[2:]
srv = subprocess.Popen(["bunx", "vite", "--port", "4796", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
ITEMS = "window.__clips.items().map(i => ({n: i.name, k: i.kind, d: i.dur ?? null, f: i.frames ?? null, bad: i.bad ?? null}))"
def items(pg): return {i["n"]: i for i in pg.evaluate(ITEMS)}
def animated(it, n): return n in it and it[n]["f"] and it[n]["f"] >= 2 and it[n]["d"] and it[n]["d"] > 0
def stage_moves(pg, name):
    pg.evaluate(f"window.__clips.holdKey(window.__clips.items().find(i => i.name === {json.dumps(name)}).key)")
    if pg.evaluate("window.__live.songPaused"): pg.click("#play")
    s = set()
    for _ in range(12): s.add(pg.evaluate("window.__gifFrame()")); pg.wait_for_timeout(250)
    return len(s - {-1}) >= 2
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4796/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        for bn in os.environ.get("BROWSERS", "chromium,webkit").split(","):
            b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--mute-audio", "--autoplay-policy=no-user-gesture-required"]) if bn == "chromium" else p.webkit.launch()
            pg = b.new_page(viewport={"width": 1280, "height": 800}); errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
            pg.goto("http://localhost:4796/"); pg.wait_for_function("window.__live && window.__live.pics >= 1", timeout=60000)
            hasID = pg.evaluate("!!window.ImageDecoder")
            if zipf:
                pg.set_input_files("#tplfile", [zipf]); pg.wait_for_timeout(6000)
                # delete the preset color shapes one by one (✕), like Kevin did
                pg.wait_for_function("window.__live.pics >= 20", timeout=60000); pg.wait_for_timeout(3000)
                for _ in range(200):
                    x = pg.query_selector("#thumbs .x")
                    if not x:
                        pg.wait_for_timeout(1000)
                        if not pg.query_selector("#thumbs .x"): break
                        continue
                    pg.evaluate("document.querySelector('#thumbs .x')?.click()"); pg.wait_for_timeout(30)
                check(f"[{bn}] preset pictures deleted", pg.evaluate("window.__live.pics") == 0, pg.evaluate("window.__live.pics"))
            # 1) file picker, incl. uppercase and real GIFs
            pg.set_input_files("#imgfile", [F + "/UPPER.GIF", F + "/webp_as.gif", F + "/apng_as.gif", F + "/jpeg_as.gif", F + "/anim.webp"] + extra)
            pg.wait_for_function(f"window.__clips.items().length >= {5 + len(extra)}", timeout=180000); pg.wait_for_timeout(1500)
            it = items(pg)
            check(f"[{bn}] picker: uppercase .GIF animates with trim length", animated(it, "UPPER.GIF"), it.get("UPPER.GIF"))
            for e in extra: n = os.path.basename(e); check(f"[{bn}] picker: real GIF {n} animates ({it.get(n, {}).get('f')} frames)", animated(it, n), it.get(n))
            if hasID:
                check(f"[{bn}] animated WebP saved as .gif animates", animated(it, "webp_as.gif"), it.get("webp_as.gif"))
                check(f"[{bn}] animated PNG saved as .gif animates", animated(it, "apng_as.gif"), it.get("apng_as.gif"))
                check(f"[{bn}] animated .webp animates", animated(it, "anim.webp"), it.get("anim.webp"))
            else:
                check(f"[{bn}] no ImageDecoder: WebP-as-GIF shows the ⚠ badge (not silently still)", it.get("webp_as.gif", {}).get("bad"), it.get("webp_as.gif"))
            check(f"[{bn}] JPEG named .gif: ⚠ badge, still", it.get("jpeg_as.gif", {}).get("bad") and not it["jpeg_as.gif"]["f"], it.get("jpeg_as.gif"))
            check(f"[{bn}] stage animates the GIF (not frozen)", stage_moves(pg, "UPPER.GIF"))
            # 2) no MIME type + no-extension-case (bytes only)
            raw = open(F + "/trans_10f.gif", "rb").read()
            pg.set_input_files("#imgfile", files=[{"name": "nomime.gif", "mimeType": "", "buffer": raw}]); pg.wait_for_timeout(1500)
            check(f"[{bn}] GIF with no MIME type animates", animated(items(pg), "nomime.gif"), items(pg).get("nomime.gif"))
            # 3) drag and drop
            b64 = base64.b64encode(open(F + "/ball_24f.gif", "rb").read()).decode()
            pg.evaluate("""(b64) => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); const dt = new DataTransfer();
              dt.items.add(new File([bin], 'dropped.gif', { type: 'application/octet-stream' }));
              document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }""", b64)
            pg.wait_for_timeout(2500)
            check(f"[{bn}] drag-and-drop GIF (odd MIME) animates", animated(items(pg), "dropped.gif"), items(pg).get("dropped.gif"))
            # 4) clip list rows: handles for GIFs
            pg.click("#clip-list-btn"); pg.wait_for_timeout(800)
            check(f"[{bn}] clip list shows trim handles on GIF rows", pg.evaluate("[...document.querySelectorAll('.cp-row')].filter(r => r.querySelector('.cp-h')).map(r => r.dataset.k).length") >= 2)
            check(f"[{bn}] no page errors", not errs, errs); b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
