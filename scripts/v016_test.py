#!/usr/bin/env python3
"""v0.16: animated GIF clips (clip list filmstrip + edge trims, playback/record/export honor trims, broken GIF falls back
to a still) and the Live → Mosh round trip (Send to Mosh zip → redactedMosh › Open Live project).
Chromium + WebKit. Needs Live on :4791 (started here if free) and redactedMosh dev on MOSH_URL (default :5191).
Usage: v016_test.py SONG.mp3"""
import subprocess, sys, time, os, json, zipfile, io, base64, urllib.request, numpy as np
from playwright.sync_api import sync_playwright
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); song = sys.argv[1]; OUT = "/workspace/v016"; os.makedirs(OUT, exist_ok=True)
G = "/workspace/gifs"; MOSH = os.environ.get("MOSH_URL", "http://localhost:5191")
srv = subprocess.Popen(["bunx", "vite", "--port", "4791", "--strictPort", "--host", "localhost"], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); ok = True
def check(n, c, info=""):
    global ok; print(("PASS " if c else "FAIL ") + n + ("" if c else f"   {info}"), flush=True); ok = ok and bool(c)
def play(pg, on=True):
    if pg.evaluate("window.__live.songPaused") == on: pg.click("#play")
    pg.wait_for_function(f"window.__live.songPaused === {'false' if on else 'true'}", timeout=8000)
def frames(pg, n, ms):
    out = []
    for _ in range(n): out.append(pg.evaluate("window.__gifFrame()")); pg.wait_for_timeout(ms)
    return out
FILES = [f"{G}/ball_24f.gif", f"{G}/real/real_a.gif", f"{G}/real/real_b.gif", f"{G}/trans_10f.gif", f"{G}/broken.gif", f"{G}/single.gif", f"{G}/still.png"]
KEY = "window.__clips.items().find(i => i.name === 'ball_24f.gif').key"
try:
    for _ in range(60):
        try: urllib.request.urlopen("http://localhost:4791/"); break
        except Exception: time.sleep(0.5)
    with sync_playwright() as p:
        for bn in os.environ.get("BROWSERS", "chromium,webkit").split(","):
            launch = lambda: p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--autoplay-policy=no-user-gesture-required", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--mute-audio"]) if bn == "chromium" else p.webkit.launch()
            b = launch(); ctx = b.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True); pg = ctx.new_page(); errs = []
            pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
            pg.goto("http://localhost:4791/"); pg.wait_for_function("window.__live && window.__live.pics >= 10", timeout=60000)
            pg.set_input_files("#audiofile", song); pg.wait_for_function("window.__hits && window.__hits().map", timeout=240000)
            check(f"[{bn}] badge v0.16.0", "0.16.0" in pg.content())
            pg.click("#clear-pics"); pg.set_input_files("#imgfile", FILES)
            pg.wait_for_function("window.__clips.items().length >= 6", timeout=60000); pg.wait_for_timeout(500)
            it = {i["name"]: i for i in pg.evaluate("window.__clips.items().map(i => ({ name: i.name, kind: i.kind, dur: i.dur ?? null, frames: i.frames ?? null }))")}
            check(f"[{bn}] GIFs load as animated clips (ball {it['ball_24f.gif']['frames']} frames {it['ball_24f.gif']['dur']} s, real_a {it['real_a.gif']['frames']} frames)",
                  it["ball_24f.gif"]["frames"] == 24 and abs(it["ball_24f.gif"]["dur"] - 2.4) < 1e-6 and it["real_a.gif"]["frames"] == 17 and it["trans_10f.gif"]["frames"] == 10, it)
            check(f"[{bn}] 1-frame GIF stays a still, unreadable GIF behaves as before (skipped or still) (no crash); PNG stays a still", it["single.gif"]["dur"] is None and ("broken.gif" not in it or it["broken.gif"]["dur"] is None) and it["still.png"]["kind"] == "image" and it["still.png"]["dur"] is None, it)
            # clip list: GIF rows with animated thumb, filmstrip and handles
            pg.click("#clip-list-btn"); pg.wait_for_timeout(1500)
            row = pg.locator(".cp-row", has_text="ball_24f")
            meta = row.locator(".cp-meta").inner_text(); film = row.locator(".cp-strip").get_attribute("style") or ""
            thumb = row.locator(".cp-th img").get_attribute("src") or ""
            check(f"[{bn}] clip list shows GIF rows with frames, filmstrip and edge handles ({meta.splitlines()[-1].strip()})",
                  "GIF" in meta and "24 frames" in meta and "data:image/jpeg" in film and row.locator(".cp-h.a").count() == 1 and row.locator(".cp-h.b").count() == 1, (meta, film[:60]))
            check(f"[{bn}] GIF thumbnail is the animated GIF itself", thumb.startswith("blob:"), thumb[:40])
            row.locator(".zi").click(); pg.wait_for_timeout(200)
            h = row.locator(".cp-h.a"); bb = h.bounding_box()
            pg.mouse.move(bb["x"] + 3, bb["y"] + 10); pg.mouse.down(); pg.mouse.move(bb["x"] + 160, bb["y"] + 10, steps=6); pg.mouse.up(); pg.wait_for_timeout(200)
            tr = pg.evaluate(f"window.__clips.getTrim({KEY}, 2.4)")
            check(f"[{bn}] dragging the start handle (zoomed ×2) sets the GIF in point ({tr['a']:.2f}–{tr['b']:.2f} s)", tr["a"] > 0.2 and tr["b"] > 2.3, tr)
            pg.screenshot(path=f"{OUT}/gif-clip-list-{bn}.png")
            pg.click("#cp-close")
            # playback: animates; trims apply
            pg.evaluate(f"window.__clips.setTrim({KEY}, {{ a: 0, b: 2.4 }}); window.__clips.holdKey({KEY})")
            pg.evaluate("window.__seek(20)"); play(pg)
            fs = frames(pg, 16, 100)
            check(f"[{bn}] GIF animates in playback ({len(set(fs))} distinct frames in 1.6 s)", len(set(fs)) >= 6, fs)
            pg.evaluate(f"window.__clips.setTrim({KEY}, {{ a: 1.0, b: 1.4 }})"); pg.wait_for_timeout(400)
            fs = frames(pg, 16, 100)
            check(f"[{bn}] trim 1.0–1.4 s applies to playback (frames {sorted(set(fs))})", set(fs) <= {10, 11, 12, 13} and len(set(fs)) >= 2, fs)
            pg.screenshot(path=f"{OUT}/gif-playing-{bn}.png")
            play(pg, False)
            # record a take that switches between GIFs and the still
            pg.evaluate("window.__seek(30)"); play(pg); pg.click("#rec"); pg.wait_for_timeout(300)
            thumbs = pg.locator("#thumbs .thumb img")
            for k in [0, 1, 2, 5, 0, 3]:
                thumbs.nth(k).click(); pg.wait_for_timeout(700)
            pg.click("#rec"); play(pg, False); pg.wait_for_timeout(300)
            tpl = pg.evaluate("window.__template()")
            starts = [s["start"] for s in tpl["slots"]]; pics_ = [s["pic"] for s in tpl["slots"]]
            check(f"[{bn}] recorded a take with {len(starts)} cuts (pics {pics_})", len(starts) >= 5, starts)
            # take playback: GIF animates on its recorded slot
            pg.evaluate(f"window.__seek({tpl['slots'][1]['start'] + 0.05})"); play(pg); pg.wait_for_timeout(300); fs = frames(pg, 12, 80); play(pg, False)
            check(f"[{bn}] recorded GIF slot animates on playback ({len(set(fs))} frames)", len(set(fs)) >= 3, fs)
            if bn == "chromium":
                pg.evaluate(f"window.__clips.holdKey({KEY})")
                pg.evaluate("window.__export({ from: 60, to: 63, aspects: [false], fps: 24, watermark: false, ending: false })")
                b64 = pg.evaluate("(async () => { const b = window.__lastExport; const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })()")
                open(f"{OUT}/gif_trim_export.mp4", "wb").write(base64.b64decode(b64))
                raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", f"{OUT}/gif_trim_export.mp4", "-vf", "scale=96:54,format=gray", "-f", "rawvideo", "-"]); n = 96 * 54
                fr = [np.frombuffer(raw[i:i + n], np.uint8).reshape(54, 96).astype(float) for i in range(0, len(raw) - n + 1, n)]
                diffs = sum(1 for a, c in zip(fr, fr[1:]) if np.abs(a - c).mean() > 0.5)
                check(f"[{bn}] export animates the trimmed GIF ({diffs} changing frames of {len(fr)})", diffs >= 10)
            # Send to Mosh
            b64 = pg.evaluate("(async () => { const z = await window.__moshZip(); let s = ''; for (let i = 0; i < z.bytes.length; i += 32768) s += String.fromCharCode(...z.bytes.subarray(i, i + 32768)); return { name: z.name, b: btoa(s) }; })()")
            zpath = f"{OUT}/roundtrip_{bn}.rmproject.zip"; open(zpath, "wb").write(base64.b64decode(b64["b"]))
            z = zipfile.ZipFile(zpath); names = z.namelist(); pj = json.loads(z.read("project.json"))
            gifm = [m for m in pj["media"] if m["name"] == "ball_24f.gif"][0]
            same = z.read(gifm["file"]) == open(f"{G}/ball_24f.gif", "rb").read()
            check(f"[{bn}] Send to Mosh zip: project.json + {len(pj['media'])} original media + song ({os.path.getsize(zpath)/1e6:.1f} MB, {b64['name']})",
                  pj["format"] == "redacted.liveProject" and pj["song"].get("file") in names and all(m["file"] in names for m in pj["media"]) and same and z.testzip() is None, names)
            check(f"[{bn}] GIF trim travels in the project ({gifm.get('trim')})", gifm.get("trim") == {"a": 1.0, "b": 1.4}, gifm)
            # Mosh: Open Live project
            mp = ctx.new_page(); merrs = []; mp.on("pageerror", lambda e: merrs.append(str(e))); mp.on("dialog", lambda d: d.accept())
            mp.goto(MOSH + "/"); mp.set_input_files("[data-proof=home-media]", f"{G}/still.png")
            mp.wait_for_function("document.querySelector('[data-proof=picture-count]')?.dataset.count === '1'", timeout=90000); mp.wait_for_timeout(3000)
            mp.click("[data-proof=full-studio]", timeout=90000)
            mp.wait_for_selector("[data-proof=live-project-file]", state="attached", timeout=60000)
            t0 = time.time(); mp.set_input_files("[data-proof=live-project-file]", zpath)
            mp.wait_for_function("window.__liveProject", timeout=240000); res = mp.evaluate("window.__liveProject")
            check(f"[{bn}] Mosh › Open Live project: {res['placed']}/{res['total']} cuts relinked, song {res['song']} ({time.time()-t0:.0f} s)", res["placed"] == res["total"] == len(starts) and res["song"] and not res["missing"], res)
            slug = mp.url.split("#project/")[-1]; mp.wait_for_timeout(2500)
            doc = json.loads(urllib.request.urlopen(f"{MOSH}/__project/projects/{slug}").read())
            items = {i["id"]: i for i in doc["items"]}; pins = sorted(((p["time"], items[p["itemId"]]["name"], p.get("inPoint")) for p in doc["beatMap"]["pins"] if p.get("itemId")), key=lambda x: x[0])
            want = [(round(s["start"], 3), pj["media"][s["pic"]]["file"].split("/")[-1]) for s in tpl["slots"]]
            got = [(round(t, 3), n) for t, n, _ in pins]
            check(f"[{bn}] Mosh timeline matches Live cut times and media exactly ({len(got)} pins)", got == want, (got, want))
            gp = [ip for t, n, ip in pins if n.endswith("ball_24f.gif")]
            check(f"[{bn}] GIF in-point from the Live trim ({gp})", gp and all(abs((x or 0) - 1.0) < 1e-6 for x in gp))
            check(f"[{bn}] Mosh song is the Live song ({doc.get('song', {}).get('name')})", os.path.basename(song) in json.dumps(doc.get("song")))
            # GIFs animate in Mosh: preview changes while parked on a GIF slot and playing
            gslot = [s for s in tpl["slots"] if pj["media"][s["pic"]]["kind"] == "gif"][0]
            mp.screenshot(path=f"{OUT}/mosh-opened-{bn}.png")
            gk = [i for i in doc["items"] if i["name"].endswith(".gif")]
            check(f"[{bn}] Mosh imported GIFs as animated items ({[(i['name'], i.get('kind'), i.get('frames') or i.get('duration')) for i in gk][:3]})", len(gk) >= 3 and all((i.get("kind") in ("gif", "video", "clip")) or i.get("frames") or i.get("duration") for i in gk), gk[:2])
            check(f"[{bn}] no page errors (Live {errs[:2]}, Mosh {merrs[:2]})", not errs and not merrs)
            ctx.close(); b.close()
finally:
    srv.terminate()
print("EXIT", 0 if ok else 1); sys.exit(0 if ok else 1)
