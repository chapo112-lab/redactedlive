#!/usr/bin/env python3
"""Speed check for redactedLive Classic. Starts vite on :4721 (Next owns :4713),
loads a song in headless Chrome, measures frame time (p95 / avg) while playing and
scrub latency, compares to perf/baseline.json.
Usage: python3 scripts/perf.py SONG.mp3 [--save-baseline]"""
import json, subprocess, sys, time, os, statistics, urllib.request
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
song = sys.argv[1]; save = "--save-baseline" in sys.argv
srv = subprocess.Popen(["bunx", "vite", "--port", "4721", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4721/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        pg = b.new_page(viewport={"width": 1600, "height": 900})
        errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto("http://localhost:4721/?preset=electric-edge"); pg.wait_for_timeout(1500)
        pg.set_input_files("#audiofile", song)
        pg.wait_for_function("window.__live && window.__live.songTime > 0.5", timeout=30000)
        pg.wait_for_function("!document.querySelector('#hits-on').classList.contains('busy')", timeout=120000)
        pg.evaluate("window.__perf.reset()"); pg.wait_for_timeout(6000)
        st = pg.evaluate("({p95: window.__perf.p95(), avg: window.__perf.avg(), fps: window.__live.fps})")
        scr = [pg.evaluate(f"window.__scrubTest({t})") for t in [5, 40, 12, 80, 3, 60, 25, 90, 1, 50]]
        st["scrubMedian"] = statistics.median(scr); st["scrubMax"] = max(scr)
        st["errors"] = len(errs)
        for e in errs[:5]: print("PAGE ERROR:", e)
        b.close()
finally:
    srv.terminate()
st = {k: round(v, 2) for k, v in st.items()}
print(json.dumps(st))
bp = os.path.join(root, "perf", "baseline.json")
if save or not os.path.exists(bp):
    json.dump(st, open(bp, "w"), indent=1); print("baseline saved"); sys.exit(0)
base = json.load(open(bp)); bad = []
if st.get("errors"): bad.append(f"{st['errors']} page errors")
if st["p95"] > base["p95"] * 1.10 + 0.5: bad.append(f"frame p95 {st['p95']} ms vs baseline {base['p95']}")
if st["fps"] < base["fps"] * 0.9 - 1: bad.append(f"fps {st['fps']} vs baseline {base['fps']}")
if st["scrubMedian"] > max(50, base["scrubMedian"] * 1.25): bad.append(f"scrub {st['scrubMedian']} ms vs {base['scrubMedian']}")
print("PASS" if not bad else "FAIL: " + "; ".join(bad), "| baseline", json.dumps(base)); sys.exit(1 if bad else 0)
