# redactedLive Next

Next is a second app in this same folder. Classic is still here and still works the way it did.

## Install (once)

You need [Bun](https://bun.sh). On a Mac or on Zorin:

```
git clone https://github.com/chapo112-lab/redactedlive.git
cd redactedlive
```

The launchers run `bun install` for you.

## Open Next on a Mac

Double-click `launch/redactedLive Next.command`.

The first time, macOS may block it. Right-click the file, choose Open, then Open again. After that, a double-click is enough.

Next opens at http://localhost:4713/next.html

## Open Next on Zorin (Linux)

Double-click `launch/start-next.sh`. If the file manager asks, allow it to run.

Or, one time, run `launch/install-linux.sh`. Next and Classic then show up in the app menu.

## Open Classic

Double-click `launch/redactedLive Classic.command` on a Mac, or `launch/start-classic.sh` on Linux. Classic opens at http://localhost:4703. It does not use Next's saves, and Next does not use Classic's saves.

## Copy old projects

In Next, open Help and click **Copy from Classic**. Classic has to be running (its launcher). The copy page reads your old projects and sends a copy. It does not move or delete them. You can also download a backup file from that page and use **Load a backup file** in Next.

## Where exports go

Next writes MP4s to **Movies/redactedLive** on a Mac and **Videos/redactedLive** on Linux. The export window shows the exact file path and has an **Open folder** button. Install `ffmpeg` if you want Linux Chrome's Opus audio turned into AAC for TikTok.

A printable guide is in `docs/next-guide.html`. Open it in Chrome and use Print, then Save as PDF.

---

# redactedLive Classic — Phase 0 (Ghost Peel live)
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
Opens http://localhost:4703.

v0.26.0: **Change picture on real hits.** New **Change picture on** selector under the Pads (Kick / Snare / Hi-hat / Any hit / Every beat / Every bar) with Sensitivity + Min gap. Hit modes cut on detected onsets only — no metronome fill between sparse kicks. Live and export share the same cut timeline. HUD counter stays visible whenever Beat cycle is on (`Kick · pic N · ×count`; click to toggle the stage flash). Edge Glitch beat-sync has the same hit choices.

v0.25.0: **GIF beat cuts land instantly.** Animated GIFs in the picture pool are decoded and fully warmed onto the GPU up front (frame 0 at load, the rest in the background). Beat cycle swaps by index — no reload on the cut — and each GIF keeps animating. HUD shows a brief stage flash + `pic N · ×count` on every cut (click the counter to toggle). Pad: **🔁 Beat cycle**.

v0.24.0: **⬛ REDACTED Glitch** (Signature). Edge Spark streaks stay as they were; on top sit ~5 short thick horizontal RGB-split bars (18–40 px @1080, never full-width) with a soft flicker (≤2.5 Hz) and a faint hidden "REDACTED" clipped inside the bar bands. Live dials: amount, bar count, bar length, RGB offset, flicker, beat sync, edges vs anywhere, hidden-word strength, reveal. Board tile **REDACTED Glitch ⭐** (and the Signature button) apply the approved look. Edge Glitch panel is retitled REDACTED Glitch.

v0.21.0: **⇄ Alternate** (studio bar, next to 〰 Nudge). The window says **Add 4 photos** (set any number, 2–12). Photos trade places on back-and-forth guitar strums and riff hits: **Left / right split** puts the first half of your photos on the left and the rest on the right, and each hit hands the light to the other side, which moves on to its next photo. **Set order** shows them full-frame in order. Hits come from a fast guitar/mid band (250–1200 Hz). **Auto-detect riffs** finds dense, loud strumming. **Marked section** uses the WORK-strip selection, else I→O, else 8 s from the playhead. Changes closer than 0.5 s are merged, so it's never more than 2 a second, and **Half-time** keeps every other hit. The light side glides over in about 0.14 s and the other side settles to 62%, so nothing flashes. The older ↔ A/B trade in Fireworks (and Bloom's A/B trades) is unchanged. Test: `python3 scripts/alternate_test.py SONG [PHOTOS…]`.

v0.18.0: **Blue look** (deep ice-blue, brushed metal, one red accent, compact controls, buttery UI sounds) with **Lighting** at the top of the right panel: Blue Depth and LED Hum (a dust of light around lit controls; it never dims anything). **⧉ Float player** (or W) pops the player out into its own window: drag it by the PLAYER bar, resize from any edge or corner, ½ snaps it to half the screen, Dock (or double-click the bar) puts it back. Size and spot are remembered. A bottom bumper keeps the bottom-right corner clear. **📖 Story (clean)** switches to the new Clean (Story) look: no effects and no always-on static, so a story edit starts clean and you punch looks, Burst (Space) and static (Z) in live while recording.

v0.17.4: picture changes land on the beat with the effects. Photos and animated clips are warmed ahead of the cut, and a late display frame no longer holds the previous picture past the beat.

## Live → Mosh template
Record a take, then hit **Export Template** (toolbar or Export dialog). You get a small
`.rmtemplate.json` with every cut as a numbered slot (start/end in seconds and bar.beat),
plus looks and effects with their times. In redactedMosh: Timeline › More › **Import Live
template**, then fill the slots. Format: [docs/live-template.md](docs/live-template.md).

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
| Soft Flash ⭐ | Starred, pinned first. Same energy without strobing: no inverts (just gentle color pops), brightness held in 0.22–0.78 and slew-limited, ≤3 hard swings per second, complementary color pops at matched brightness. Same limiter as redactedMosh "Soft Flash ⭐" |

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

## Grok Bot Static fit (the standard)
All packs are refit to Kevin's Grok Bot Static framing: the subject's longest side is 0.59 of the canvas's short side, centered horizontally, with its center at 47% height. Pictures you drop in are refit the same way when they load (full-bleed photos are left as they are). The **Grok Bot Static** pack is the default and makes up the 10 default pictures. **CHAPO/REDACTED (GB style)** holds the CHAPO/REDACTED art restyled onto the GB palettes (plates, code rain, neon grid, cosmic).

## Word Shapes
More → Bloom → type 1–3 words. They become big letter shapes built from tiny copies of the words, in the GB palette and fit, and bloom on the beat (about half of appearances). Pick "Word Shapes only" to show just the words.

## Speed check
`python3 scripts/perf.py path/to/song.mp3` measures frame time (p95/avg), fps and scrub (seek) latency in headless Chrome and fails if anything regresses more than 10% vs `perf/baseline.json`. The on-screen HUD shows `fps · p95 ms per frame`.

## Studio (v0.6)
- **● REC (R)** records your moves (looks, pictures, bursts, freezes, static, mayhem) as a take on the song clock. Takes replay identically; **🎲 Re-roll** gives a new random variation.
- **Timeline:** click/drag to scrub (instant). Moves snap to beats > hits > frames (hold Alt/Option to drag freely). ←/→ = 1 frame, Shift = 10 frames, Alt/Option = 1 beat. Wheel zooms, − Fit + buttons.
- **Edit:** click a move to select it, drag or nudge it, Delete removes it. With a take loaded (not recording), clicking a look inserts it at the playhead. ⌘/Ctrl-Z undo, ⇧⌘Z / Ctrl-Y redo.
- **WORK strip:** drag across the top strip to set a part; stretch its ends, drag to move, double-click clears. ⟲ Loop plays just that part. Export defaults to it.
- **I / O** set in/out marks (Alt+I / Alt+O clear).
- **Export (⌘/Ctrl-E):** offline, frame-exact MP4, 1080p, 30 fps (60 optional), 16:9, 9:16 or both. Watermark (cat logo, bottom-left) on by default; "Add ending" appends the CHAPO + hearts ending. Chrome required. On Linux Chrome has no AAC encoder, so audio is Opus there.
- Tests: `python3 scripts/perf.py SONG`, `python3 scripts/smoke.py SONG`, `python3 scripts/export_test.py SONG`, `python3 scripts/import_test.py SONG PRESET_DIR`.
- **Import Template**: see docs/live-template.md.

## v0.19.0
- **💓 Lyric Pulse** (player row): lyric cards swell about 3.5% and brighten about 18% on each kick, easing out over about 0.12 s. Kicks come from the song (30–150 Hz), with the beat grid as fallback, spaced at least 0.5 s apart (no more than 2 per second). Strength slider. Saved, carried in templates, works in Story (clean), and appears in exports.
- **✦ Lyric FX**: Ctrl/⌘-click lyric cards or titles on the LYRICS lane, pick a look, then Apply. Only those cards get the look; the background keeps its own look. Looks are created only when used, and they're saved in the take and the template.
- **Export** sits right next to ● REC as "⬇ Export MP4", and the toolbar wraps so it stays on screen. New shortcut: **Shift+E** (Ctrl-E is taken by Chrome on Windows).

## v0.20.0
- **Dither Shimmer is gone.** In its place is **Glow**, a gentle soft bloom (Gentle comfort, no flashing). Saved takes and templates that used Dither Shimmer switch to Glow automatically.
- **New right-side control surface:** compact pill keys in groups (Favorites, Signature, Combos, Gentle, Single FX, Stacks & Chains, Clean). The active look's LED glows green, and off keys stay dim. ▸ MORE / ▴ LESS expanders open the rest of a group, and ▾ folds a whole group. Fold state is remembered.
- **"Archive terminal" skin:** near-black rounded panels, thin teal borders with a soft glow, a glowing cyan top bar, tiny uppercase cyan labels, an outlined display header, and green-to-red meters.
