#!/usr/bin/env python3
"""Pictures must cycle in live preview and export (plain, take, template take).
Usage: python3 scripts/cycle_test.py SONG.mp3 PRESET_PARENT_DIR (containing preset/)"""
import subprocess,time,urllib.request,glob,sys,json
from playwright.sync_api import sync_playwright
srv=subprocess.Popen(["bunx","vite","--port","4722","--strictPort","--host","localhost"],cwd=__import__("os").path.dirname(__import__("os").path.dirname(__import__("os").path.abspath(__file__))),stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
S=sys.argv[2]
ok=True
def check(n,c):
  global ok; print(("PASS " if c else "FAIL ")+n); ok=ok and bool(c)
try:
  for _ in range(60):
    try: urllib.request.urlopen("http://localhost:4722/"); break
    except Exception: time.sleep(.5)
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--autoplay-policy=no-user-gesture-required","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
    pg=b.new_page(viewport={"width":1600,"height":1000}); pg.on("dialog",lambda d:d.accept()); pg.on("pageerror",lambda e:print("ERR",e))
    pg.goto("http://localhost:4722/"); pg.wait_for_timeout(800); pg.evaluate("localStorage.clear()"); pg.reload(); pg.wait_for_timeout(2000)
    pg.set_input_files("#audiofile",sys.argv[1])
    pg.wait_for_function("window.__studio && window.__hits && window.__hits().map",timeout=120000)
    print("pics",pg.evaluate("window.__live.pics"), "hits", pg.evaluate("Object.fromEntries(Object.entries(window.__hits().map).map(([k,v])=>[k,v.length]))"))
    def live(a,secs):
      pg.evaluate("window.__picLog=[]"); pg.evaluate(f"window.__seekTo({a})"); pg.wait_for_timeout(secs*1000); l=pg.evaluate("window.__picLog"); pg.evaluate("window.__picLog=undefined; document.querySelector('#stop').click()")
      return sorted({x['pic'] for x in l}), len(l)
    def exp(a,b2):
      pg.evaluate(f"window.__tl.work={{a:{a},b:{b2}}}"); pg.evaluate("window.__picLog=[]")
      pg.evaluate("window.__export({range:0,aspects:[false],fps:30,watermark:false,ending:false})")
      l=pg.evaluate("window.__picLog.filter(x=>x.off)"); pg.evaluate("window.__picLog=undefined"); return sorted({x['pic'] for x in l}), len(l)
    r=live(10,6); print("no take live",r); check("no take: live preview cycles pictures in the riff intro", len(r[0])>=2)
    r=exp(10,16); print(r); check("no take: export cycles (>=3 distinct pictures)", len(r[0])>=3)
    # plain take
    pg.evaluate("window.__seek(10)"); pg.click("#rec"); pg.wait_for_timeout(5000); pg.click("#rec"); pg.wait_for_timeout(300)
    print("take", pg.evaluate("JSON.stringify(window.__studio().take.start)"), pg.evaluate("window.__studio().take.events.length"))
    r=live(10,6); check("plain take: live cycles", len(r[0])>=2); r=exp(10,16); print(r); check("plain take: export >=3 distinct pictures", len(r[0])>=3)
    pg.set_input_files("#tplfile",[glob.glob(S+"/preset/*.json")[0]]+sorted(glob.glob(S+"/preset/cards/*.png"))); pg.wait_for_function("window.__lastImport",timeout=60000); pg.wait_for_timeout(500)
    print("tpl start", pg.evaluate("JSON.stringify(window.__studio().take.start)"), pg.evaluate("JSON.stringify(window.__studio().take.events.filter(e=>e.type==='pic'))"))
    r=live(5,6); check("template take: live cycles in intro", len(r[0])>=2); r=exp(5,15); print(r); check("template take: export intro >=3 distinct pictures", len(r[0])>=3); r=exp(70,80); check("template take: export solo >=3 distinct", len(r[0])>=3)
    b.close()
finally: srv.terminate()
sys.exit(0 if ok else 1)
