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
Keys: Space = burst · Shift+1–9 / P = preset · L = load song · K = play/pause · X = freeze · V = live cam · · ←/→ = prev/next · S = shuffle · C = beat cycle on/off · F = fullscreen · Z = static burst on/off · M = mic · 1–9 = jump to picture · ↑/↓ = Calm↔Mayhem.

## Playground layout
Big picture, the **player** (▶/⏸, ⏹, seek, song name, 🎵 Load song, ❄ Freeze), the **picture strip** (✕ removes one, Clear all; click a picture to hold just it, ⌘/Shift-click a second to swap between two, click again to let go), and the **preset board**. Sliders, mic, pads and cam live in the **More** drawer.

## Presets (board)
👍 keeps a preset (it moves to the front), 👎 hides it. Both are saved in this browser, and **Show hidden** brings hidden ones back. Shift+1–9 or P also switch presets, and `?preset=<id>` opens one directly.

| Preset | What it does |
|---|---|
| Ghost Peel | Ghost echoes with Color Peel inside; the subject stays clean |
| Prism Radial Static | Hue-jumping prism color, radial bursts, hard static break-outs |
| Holo Drift | Slow rainbow echoes that drift and snap back on the beat |
| Static Phantom | Long trail of grainy ghosts; static only in the ghosts |
| Neon Echo | Acid neon echoes with hearts bursting inside on beats |
| Hard Contrast Ghost | Black and white hard-edge ghosts over the full-color picture |
| Electric Edge | Outlines become thin wiggly electric lines; guitar range (800 Hz–5 kHz) makes them sizzle. Based on openmosh "Electric veins" |
| Color Peel | Red/blue outlines peel and zap out on every beat |
| Radial Shake Wild | Shake on every hit plus radial bursts and wild break-outs, no color shift |
| Static Meltdown | Prism color + radial static + shake; the heaviest |
| Soft Flash ⭐ | Starred, pinned first. Same energy without strobing: inverts only blend 30–50% (a full one at most every 2 s), brightness held in 0.22–0.78 and slew-limited, ≤3 hard swings per second, complementary color pops at matched brightness. Same limiter as redactedMosh "Soft Flash ⭐" |

### Add a preset (one file)
1. Make `src/presets/my-look.ts`. Copy `color-peel.ts` for the simplest example, or call `makeGhost(...)` / `makeBreakoutLook(...)` with new settings.
2. `render(f)` gets the picture (`f.base`) and live audio (`f.beat`, `f.hit`, `f.bass`, `f.energy`, `f.hi`, `f.burst`, `f.mayhem`) and returns the texture to show. The static layer goes on top automatically.
3. In `src/presets/index.ts`, import it, add it to `PRESETS`, and give it an emoji and two colors in `ICONS`.

## 🎆 Fireworks template
The top board tile turns on Fireworks with Electric Edge. Sprites burst on a dark sky: kicks give big blooms with a launch trail, hats and snares give small pops and clusters, guitar/sustain gives crackle trails, and every 16 kicks a ring, grid or spiral blooms. The active preset runs on top, so its effect shows on the sprite outlines.
Built-in packs (in `public/sprites/`, about 1.5 MB): 40 CHAPO/EMO/ASCII images including the Diogenes ones, plus neon and white shape sets. Your own dropped pictures join in. In **More**: Size mix (small to big), ↔ Alternate L/R (two sprites trade places on beats), and sprite source. `?mode=fireworks` opens it directly.

## Songs
**🎵 Load song** (or drop a file anywhere, or press L): mp3, wav, m4a, aac, flac, ogg, aiff. If the browser can't play a format directly, it is decoded and replayed as WAV. Play/pause (K) and seek bar.

## Live cam
**📷 Live cam** pad (V) uses the webcam as the picture source (asks permission). Press again to go back to pictures.

## How it works
- `src/audio.ts`: Web Audio analyser on its own ~125 Hz clock. Bass = 20–150 Hz level, energy = RMS (both auto-levelled), beat = low-band spectral flux above mean + 1.4σ with a 260 ms gap. BPM from median beat gap.
- `src/main.ts`: picture → cover pass → Color Peel plate → Ghost composite (with previous-frame history) → screen. Beats drive the hit envelope, zoom punch and picture cycling. Bass drives ghost intensity and spread, and energy drives static and drift.

## Bloom (🌸 tile, `?mode=bloom`; `?mode=fireworks` still works)
Pictures gently bloom toward you on the beat: they ease in, glow softly, hold, then fade. There are no sparks or flashes.
- Placement moves through corner, lower, medium, half, full, pairs and trios, with bigger shots on phrases. Every appearance starts on a beat.
- A/B trade sections now and then: two images swap sides on each beat. More → "↔ A/B trade" turns this on all the time.
- Packs (More → Bloom): All / Katakana / White / Black / CHAPO + ASCII / My pictures. All favors detailed katakana and ASCII art.
- Background: Dark / Mid gray / Light.
- 10 default pictures load into the strip. Remove any with ✕ and the app remembers. "Restore defaults" brings them back.

## Phone view
The visual renders inside a phone frame, letterboxed and centered. The 🖥 16:9 / 📱 9:16 button flips the aspect (1920×1080 or 1080×1920 internal). Bloom placements fit every picture inside its cell using the openmosh placeShapes rules (2% / 3% gaps, contain at 94%), so nothing goes off screen.

## Hits on
When a song loads, it's analyzed offline into kick, snare, cymbal and guitar hits. The "Hits on:" button cycles Kick → Snare → Cymbal → Guitar → All → Random and controls what triggers Bloom and preset reactions. The live mic uses the live beat detector.
