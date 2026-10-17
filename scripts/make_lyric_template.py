#!/usr/bin/env python3
"""Make a lyric preset (redacted.liveTemplate v1) outside the apps.

lyrics.csv rows: start,end,words[,card]   (seconds; card = file name in --cards; if blank,
the first card file whose name contains the slugged words is used, else NNN-<slug>.png).
Gaps between lyrics become open picture slots. Writes <out>/<song>.rmtemplate.json and
copies the used cards into <out>/cards/. Spec: docs/live-template.md
"""
import argparse, csv, json, os, re, shutil, datetime

def slug(s): return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40] or "x"

def bar_beat(t, bpm, offset, per_bar=4):
    b = (t - offset) / (60 / bpm); n = int(b // 1); frac = b - n
    bar, beat = n // per_bar + 1, n % per_bar + 1
    return f"{bar}.{beat}" if frac < 0.005 else f"{bar}.{beat}.{min(99, int(frac * 100)):02d}"

def onset_envelope_b64(path, sr=44100):
    """100 Hz onset envelope, same math as src/align.ts onsetEnvelope()."""
    import subprocess, base64, math, array
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    x = array.array("f"); x.frombytes(raw)
    try:
        import numpy as np
        x = np.frombuffer(raw, np.float32).astype(np.float64); hop = sr / 100; win = round(hop * 2); n = int(len(x) // hop)
        c = np.concatenate([[0.0], np.cumsum(x * x)]); a0 = np.round(np.arange(n) * hop).astype(int); b0 = np.minimum(len(x), a0 + win)
        e = np.log10(np.sqrt((c[b0] - c[a0]) / np.maximum(1, b0 - a0)) + 1e-4)
        d = np.maximum(0, e - np.concatenate([[-4.0], e[:-1]])); out = np.minimum(255, np.round(d * 510)).astype(np.uint8).tobytes()
    except ImportError:
        hop = sr / 100; win = round(hop * 2); n = int(len(x) // hop); prev = -4; out = bytearray()
        for i in range(n):
            a0 = round(i * hop); b0 = min(len(x), a0 + win); s = sum(v * v for v in x[a0:b0])
            e = math.log10(math.sqrt(s / max(1, b0 - a0)) + 1e-4); out.append(min(255, round(max(0, e - prev) * 510))); prev = e
        out = bytes(out)
    return base64.b64encode(out).decode()

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--song", required=True); ap.add_argument("--duration", type=float, required=True)
    ap.add_argument("--bpm", type=float, default=120); ap.add_argument("--offset", type=float, default=0)
    ap.add_argument("--lyrics", required=True); ap.add_argument("--cards", default="")
    ap.add_argument("--out", required=True); ap.add_argument("--unlocked", action="store_true")
    ap.add_argument("--background", default="")
    ap.add_argument("--audio", default="", help="song file: stores an onset envelope so Live can auto-align a different render")
    a = ap.parse_args()
    cards = sorted(os.listdir(a.cards)) if a.cards and os.path.isdir(a.cards) else []
    rows = []
    with open(a.lyrics, newline="") as f:
        for r in csv.reader(f):
            if not r or r[0].strip().lower() in ("start", "#") or r[0].startswith("#"): continue
            rows.append((round(float(r[0]), 3), round(float(r[1]), 3), r[2].strip(), (r[3].strip() if len(r) > 3 else "")))
    rows.sort()
    os.makedirs(os.path.join(a.out, "cards"), exist_ok=True)
    slots, t, D = [], 0.0, round(a.duration, 3)
    def add(start, end, **kw):
        if end - start < 0.02: return
        s = {"n": len(slots) + 1, "start": start, "end": end, "length": round(end - start, 3),
             "startBar": bar_beat(start, a.bpm, a.offset), "endBar": bar_beat(end, a.bpm, a.offset), "pic": -1}
        s.update(kw); slots.append(s)
    for i, (s0, e0, words, card) in enumerate(rows):
        s0, e0 = max(s0, t), min(e0, D)
        if s0 > t: add(t, s0, type="picture")
        if not card:
            card = next((c for c in cards if slug(words) in slug(c)), f"{i + 1:03d}-{slug(words)}.png")
        src = os.path.join(a.cards, card) if a.cards else ""
        if src and os.path.isfile(src): shutil.copy2(src, os.path.join(a.out, "cards", card))
        else: print(f"warning: card not found yet: {card} (render it into {a.out}/cards/)")
        kw = dict(type="lyric", words=words, card=f"cards/{card}", locked=not a.unlocked)
        if a.background: kw["background"] = a.background
        add(s0, e0, **kw); t = e0
    if t < D: add(t, D, type="picture")
    tpl = {"format": "redacted.liveTemplate", "version": 1,
           "app": {"name": "make_lyric_template", "version": "1"},
           "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
           "song": {"name": a.song, "duration": D, "bpm": a.bpm, "grid": {"bpm": a.bpm, "offset": a.offset, "period": 60 / a.bpm, "perBar": 4}},
           "take": {"name": "Lyrics", "seed": 1}, "fps": 30, "pictures": {"count": 0, "names": []},
           "slots": slots, "looks": [], "effects": []}
    if a.audio:
        tpl["align"] = {"rate": 100, "env": onset_envelope_b64(a.audio)}
    path = os.path.join(a.out, slug(a.song) + ".rmtemplate.json")
    json.dump(tpl, open(path, "w"), indent=1)
    print(f"wrote {path}: {len(slots)} slots ({sum(1 for s in slots if s['type'] == 'lyric')} lyric)")

if __name__ == "__main__": main()
