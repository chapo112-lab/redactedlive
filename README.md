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
Keys: Space = peel burst · ←/→ = prev/next · S = shuffle · C = beat cycle on/off · F = fullscreen · Z = static burst on/off · M = mic · 1–9 = jump to picture · ↑/↓ = Calm↔Mayhem.

## How it works
- `src/audio.ts`: Web Audio analyser on its own ~125 Hz clock. Bass = 20–150 Hz level, energy = RMS (both auto-levelled), beat = low-band spectral flux above mean + 1.4σ with a 260 ms gap. BPM from median beat gap.
- `src/main.ts`: picture → cover pass → Color Peel plate → Ghost composite (with previous-frame history) → screen. Beats drive the hit envelope, zoom punch and picture cycling. Bass drives ghost intensity and spread, and energy drives static and drift.
