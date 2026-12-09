#!/usr/bin/env python3
"""Speed check for redactedLive Next. Measures the live frame cost and a big-project scrub.
Usage: python3 scripts/perf-next.py"""
import json, os, statistics, subprocess, time, urllib.request
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv = subprocess.Popen(["bunx", "vite", "--port", "4713", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4713/next.html"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        pg = b.new_page(viewport={"width": 1440, "height": 900})
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto("http://localhost:4713/next.html")
        pg.wait_for_function("window.__nextReady", timeout=30000)
        pg.wait_for_timeout(1500)
        pg.evaluate("window.__nextPerf.reset()")
        pg.wait_for_timeout(4000)
        st = pg.evaluate("({p95: window.__nextPerf.p95(), avg: window.__nextPerf.avg()})")
        bench = pg.evaluate("window.__nextBench()")
        scr = [pg.evaluate(f"window.__scrubTest({t})") for t in [1, 8, 3, 20, 5, 12, 2, 15]]
        st["scrubMedian"] = statistics.median(scr)
        st["scrubMax"] = max(scr)
        st["benchScrubMedian"] = bench["scrubMedian"]
        st["benchScrubMax"] = bench["scrubMax"]
        st["errors"] = errs
        b.close()
finally:
    srv.terminate()
print(json.dumps(st, indent=1))
base = json.load(open(os.path.join(root, "perf", "baseline.json")))
bad = []
if st.get("errors"): bad.append("page errors: " + "; ".join(st["errors"][:3]))
if st["p95"] > base["p95"] * 1.10 + 0.5: bad.append(f"frame p95 {st['p95']} ms vs baseline {base['p95']}")
if st["benchScrubMedian"] > 16: bad.append(f"big scrub {st['benchScrubMedian']} ms")
print("PASS" if not bad else "FAIL: " + "; ".join(bad))
raise SystemExit(1 if bad else 0)
