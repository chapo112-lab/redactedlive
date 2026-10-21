#!/usr/bin/env python3
"""v0.22.1 regression: importing a template whose slots are video clips must not replace the song with a clip
(the clip looped every ~0.5 s and Play/Stop could not stop it). Song must play forward continuously; Stop stops."""
import subprocess, sys, time, os, urllib.request, json
from playwright.sync_api import sync_playwright
root="/workspace/redactedlive"; z=sys.argv[1]  # a template zip with clips/*.mp4 slots, e.g. BlackBetty_redactedLive_template.zip
srv=subprocess.Popen(["bunx","vite","--port","4718","--strictPort","--host","localhost"],cwd=root,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
  for _ in range(60):
    try: urllib.request.urlopen("http://localhost:4718/"); break
    except Exception: time.sleep(0.5)
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--autoplay-policy=no-user-gesture-required","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
    pg=b.new_page(viewport={"width":1600,"height":1000}); errs=[]; pg.on("pageerror",lambda e:errs.append(str(e)))
    pg.add_init_script(path=os.path.join(root,"scripts","v0221_probe.js")); pg.goto("http://localhost:4718/"); pg.wait_for_timeout(800); pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_timeout(1500)
    pg.set_input_files("#tplfile", z)
    pg.wait_for_selector("#toggles-dlg",timeout=180000); pg.click("#toggles-dlg button[data-a=ok]")
    def sample(n,label):
      out=[]
      for i in range(n):
        out.append(pg.evaluate("(()=>{const a=window.__studio&&document.querySelector('audio');return 0})()") if False else pg.evaluate("window.__rlProbe ? window.__rlProbe() : null")); pg.wait_for_timeout(250)
      print(label,out); return out
    sample(16,"after import")
    pg.keyboard.press("Space"); pl=sample(24,"after play")
    pg.click("#stop"); st=sample(8,"after stop")
    ts=[x[0] for x in pl if x]; dur=pl[-1][2] if pl[-1] else 0
    ok = dur > 60 and all(b>=a for a,b in zip(ts,ts[1:])) and ts[-1]-ts[0] > 4 and all(x[1] for x in st[2:])
    print("PASS" if ok and not errs else "FAIL"); sys.exit(0 if ok and not errs else 1)
    print("events",len(pg.evaluate("window.__ev")),json.dumps(pg.evaluate("window.__ev.slice(0,30)"),indent=0)); print("status",pg.evaluate("document.querySelector('#status')?.textContent"),"errs",errs)
    b.close()
finally: srv.terminate()
