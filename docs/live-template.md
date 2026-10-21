# Live → Mosh template (`redacted.liveTemplate`, version 1)

**Export Template** (toolbar, or inside the Export dialog) saves the current take as
`<song>_<take>.rmtemplate.json`. It holds the *timing and looks* you performed, not the
pictures: each cut becomes a numbered slot. redactedMosh › Timeline › More ›
**Import Live template** lays out the same slots, empty, at the exact same times.

Times are seconds on the song clock, rounded to the millisecond. `bar.beat` labels are
1-based on the song's beat grid (`3.2` = bar 3, beat 2; `3.2.50` = halfway to the next beat).

```jsonc
{
  "format": "redacted.liveTemplate",   // always this
  "version": 1,                        // bump on breaking changes; readers refuse newer majors
  "app": { "name": "redactedLive", "version": "0.7.0" },
  "createdAt": "2026-10-17T15:00:00.000Z",
  "song": {
    "name": "Rust Belt Halo",          // file name without extension, as shown in Live
    "duration": 182.416,
    "bpm": 118,
    "grid": { "bpm": 118, "offset": 0.412, "period": 0.5085, "perBar": 4 }
  },
  "take": { "name": "Take 2", "seed": 123456 },
  "fps": 30,                           // export frame rate when saved (for reference)
  "pictures": { "count": 12, "names": ["a.jpg", "..."] },
  "slots": [                           // contiguous: slots[i].end == slots[i+1].start, last ends at song.duration
    { "n": 1, "start": 0, "end": 1.937, "length": 1.937, "startBar": "0.1.19", "endBar": "1.4", "pic": 0, "picName": "a.jpg" }
  ],
  "looks": [                           // spans of one Live preset
    { "preset": "ghost-peel", "name": "Ghost Peel", "start": 0, "end": 32.5, "startBar": "0.1.19" }
  ],
  "effects": [                         // instants (burst), spans (freeze/static/bloom have "until"), values (mayhem, hits, cycle)
    { "type": "burst", "t": 12.207, "bar": "6.3" },
    { "type": "freeze", "t": 40, "bar": "20.2", "until": 42.1 },
    { "type": "mayhem", "t": 50, "bar": "25.1", "v": 0.9 }
  ]
}
```

## Lyric slots (locked cards)
A slot can be a lyric card instead of an open picture slot. Extra fields (all optional for
picture slots, so this is still version 1):

```jsonc
{ "n": 7, "start": 12.207, "end": 13.95, "length": 1.743, "startBar": "6.3", "endBar": "7.2", "pic": -1,
  "type": "lyric",                  // "picture" (default) | "lyric"
  "words": "hold on",               // the lyric shown on the card
  "card": "cards/007-hold-on.png",  // relative to the template file; PNG, GIF, MP4 or WebM
  "locked": true,                   // lyric slots default to locked
  "background": "#000000" }         // color behind the card (optional)
```

In redactedMosh, pick the template **and** its card files together (Import Live template
accepts several files). Lyric cards go in pre-filled, show 🔒, keep their order and timing,
and are skipped by Fill / protected from drag-replace. Timeline › More › **Unlock lyric
slots** turns that off (and back on). Other slots stay open for filling.

### Making a lyric preset outside the apps
A lyric preset is just a folder:

```
my-song-lyrics/
  my-song.rmtemplate.json
  cards/001-intro-words.png
  cards/002-hold-on.gif
  ...
```

`scripts/make_lyric_template.py` builds one from a timed lyric list (CSV
`start,end,words[,card]`, times in seconds) and an optional cards folder; slots not
covered by a lyric become open picture slots. Cards are matched by file name, so any
tool (Glyph/Card Maker, ffmpeg, a script) can render them as long as the names match the
`card` paths. Example:

```
python3 scripts/make_lyric_template.py --song "My Song" --duration 182.4 --bpm 118 \
  --lyrics lyrics.csv --cards cards/ --out my-song-lyrics/
```

## How slots are made
A slot starts wherever the picture on screen changes: a beat-cycle step (on the song's
kick/snare/… hits, every N hits by the Calm↔Mayhem setting), a picked picture, or a hold.
`pic` is the Live picture index (0-based) for reference only; Mosh fills slots with
whatever you choose.

## How Mosh maps looks
| Live | redactedMosh |
|---|---|
| Ghost Peel, Holo Drift, Static Phantom, Neon Echo, Hard Contrast Ghost | Same-named Ghost look over that span |
| Lyric cards | Pinned and locked on their slot (🔒) |
| Everything else (Color Peel, Soft Flash, Electric Edge, Prism Radial Static, Radial Shake Wild, Static Meltdown), bursts, freeze, static, bloom, mayhem | Listed as "not mapped" in the import note (times kept in the file) |

## Compatibility
Readers must check `format` and accept `version` 1. Extra fields are ignored, so
adding fields is not a breaking change. Removing or renaming one bumps `version`.

## Import Template (in redactedLive)
**📥 Import Template** (studio bar, next to Export Template) loads a template as a new take.
Pick the preset `.zip` (as sent), or the `.json` alone — Live then shows **Now pick the cards folder** (folder picker; cards match by file name, any path). Or multi-select json + cards, or drop the whole
preset folder or a `.zip` anywhere on the window. If the song file is in the pick/zip it
loads first; otherwise Live asks for the song and imports when it's analyzed. A song name or
length mismatch shows a warning; you can import anyway.

- Lyric slots → locked lyric cards, drawn full-frame over the look from `start` to `end`
  (contain-fit; `background` paints behind the card, otherwise transparent cards sit over
  the look). They show on the **LYRICS** lane with 🔒. In 9:16, `name_9x16.png` is used
  when it was picked. Cards are kept in the browser (IndexedDB) so they survive a reload.
- **🔒 Lyrics locked** button toggles the lock. Unlocked: drag a card on the LYRICS lane
  (snaps like moves) or select it and press Delete. Everything is undoable.
- Looks → Look changes; effects → bursts / freeze / static / bloom / mayhem / hits;
  picture slots with a picture number → picture cuts (beat cycle off so cuts land exactly).
- REC (punch-in) only replaces moves, never lyric cards. Video export draws the cards;
  Export Template writes them back as lyric slots (picture slots are cut around them).

Test: `python3 scripts/import_test.py SONG.mp3 PRESET_DIR`.

## Auto-align and Lyrics offset (v0.9)
Templates can carry `"align": { "rate": 100, "env": "<base64 bytes>" }`: a 100 Hz onset envelope
of the song they were timed on (`make_lyric_template.py --audio song.mp3`; Live's Export Template adds it
automatically). On import, Live cross-correlates it with the loaded song (±10 s) and shifts the cards
(and moves) by the best match when the match score is ≥ 20 % — so a different render, a WAV vs MP3, or a
file with leading silence still lines up. The status line says e.g. "Auto-aligned +1.50 s (match 99%)".

Next to 🔒 Lyrics locked: **−1f / −10ms / Lyrics ±x.xxx s / +10ms / +1f / 🎯 Auto-align**, and
**Shift-drag the LYRICS lane** to slide all cards. All undoable.

Open slots: seeded random pictures from your loaded pictures (same every import), beat cycle on.
With no pictures loaded the previous lyric card holds (black before the first) — the redactedLive
placeholder never shows in a lyric take.

Tests: `python3 scripts/realtime_test.py SONG PRESET_DIR LEAD_SONG LEAD_SECONDS` (real playback, not seeking).

## Toggles (v0.22): everything on, anything off
Any slot, look or effect may carry `id` (stable key), `group` and `enabled` (absent = on).
A top-level `toggles` map labels the groups and can hold defaults:

```jsonc
"toggles": {
  "base":  { "label": "Base clip layer", "enabled": true },
  "words": { "label": "Word graphics", "enabled": true },
  "grade": { "label": "Warm regrade", "enabled": true, "on": "_warm.", "off": "_raw." }  // off swaps media names
}
```

Default groups when `group` is missing: picture slots → `base`, lyric slots → `words`, looks → `looks`,
bursts → `bursts`, other effects → `settings`. On import, redactedLive shows a **Template toggles**
checklist (only when the file has any of these fields): untick a group, or open it and untick single
items. A group with `on`/`off` strings swaps those substrings in `picName`/`media` when it is off
(used for graded vs ungraded clips). Older apps ignore all of this and import everything.
