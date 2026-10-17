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
