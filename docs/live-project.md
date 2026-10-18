# Live → Mosh project ("redacted.liveProject" v1)

**Send to Mosh** (📦 next to Export Template, or in the Export dialog) saves `<song>__<take>.rmproject.zip`:

```
project.json        format "redacted.liveProject", version 1
media/NN-<name>     the ORIGINAL picture / GIF / video files, NN = Live picture index + 1
song/<name>         the song file you loaded (demo songs have no file and are left out)
cards/<name>        lyric card pictures, if the take has lyric slots
```

`project.json`:
- `template`: the usual `redacted.liveTemplate` (see live-template.md); each picture slot also gets
  `media` (path of its original file in the zip) and `picName`.
- `take`: the full take (cuts, looks, bursts, hearts, motion, nudges, lyric slots) for reference.
- `media[]`: `{ i, file, name, kind: image|gif|video, w, h, dur, trim? {a,b} }`. Trims are the Clip
  List in/out points (videos and animated GIFs); Mosh uses `trim.a` as each slot's in-point.
- `song`: `{ name, file?, duration }`.

redactedMosh › Timeline › More › **Open Live project…** reads the zip in one step: loads the song,
adds the media, lays the cuts down at the exact times, relinks every slot to its file by name, and
applies the trims. The plain `.rmtemplate.json` import is unchanged.
