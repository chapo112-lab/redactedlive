# redactedLive — Phase 0 (Ghost Peel live)
Real-time, audio-reactive Ghost Peel in the browser (WebGL2). Shaders ported from openmosh
(`src/lib/gl/ghost-shader.ts` + the Color Peel shader in `src/lib/gl/novel-shaders.ts`; preset values from `src/lib/effects/ghost.ts` "ghost-peel").

## Run (Mac)
First time:
```
cd "/Users/chapo/Desktop/Claude Projects" && git clone https://github.com/chapo112-lab/redactedlive.git redactedlive
```
Every time:
```
cd "/Users/chapo/Desktop/Claude Projects/redactedlive" && git pull && bun install && bun dev
```
Opens http://localhost:8798.

## Use
Drag pictures onto the stage, then hit 🎤 Mic / line-in (or drop a song file).
Keys: Space = burst · Shift+1–9 / P = preset · L = load song · K = play/pause · V = live cam · · ←/→ = prev/next · S = shuffle · C = beat cycle on/off · F = fullscreen · Z = static burst on/off · M = mic · 1–9 = jump to picture · ↑/↓ = Calm↔Mayhem.

## Presets
Pick one with the Preset pads, **Shift+1…9**, or **P** to cycle. A link can open one directly: `?preset=prism-radial-static`.
- **Ghost Peel**: ghosts with Color Peel inside (unchanged from Phase 0).
- **Prism Radial Static**: redactedMosh's favorite. Hue-jumping prism grade, static break-out hits, and a radial burst on each hit. The color-correction, trio-tone, break-out and beat-burst shaders are copied verbatim from openmosh (`src/presets/prism-shaders.ts`). The timing (palette steps, break-out gate, kinds, power, length) follows `next-wave.ts` and `breakout.ts`, driven by live beats instead of a pre-analysed song.

### Add a preset (one file)
1. Copy `src/presets/ghost-peel.ts` to `src/presets/my-look.ts`. Set `id`, `name`, `blurb`, `beatZoom`.
2. In `create(gl)`, compile your shaders with `compile(gl, FRAG)` and make render targets in `resize`.
3. `render(f)` gets the picture (`f.base`) plus live audio (`f.beat`, `f.hit`, `f.bass`, `f.energy`, `f.hi`, `f.burst`, `f.mayhem`) and returns the texture to show. The static layer goes on top automatically.
4. Add one line in `src/presets/index.ts`: import it and add it to `PRESETS`. A pad and a Shift+number key appear automatically.

## Songs
**🎵 Load song** (or drop a file anywhere, or press L): mp3, wav, m4a, aac, flac, ogg, aiff. If the browser can't play a format directly, it is decoded and replayed as WAV. Play/pause (K) and seek bar.

## Live cam
**📷 Live cam** pad (V) uses the webcam as the picture source (asks permission). Press again to go back to pictures.

## How it works
- `src/audio.ts`: Web Audio analyser on its own ~125 Hz clock. Bass = 20–150 Hz level, energy = RMS (both auto-levelled), beat = low-band spectral flux above mean + 1.4σ with a 260 ms gap. BPM from median beat gap.
- `src/main.ts`: picture → cover pass → Color Peel plate → Ghost composite (with previous-frame history) → screen. Beats drive the hit envelope, zoom punch and picture cycling. Bass drives ghost intensity and spread, and energy drives static and drift.
