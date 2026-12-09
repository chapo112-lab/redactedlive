export interface HelpSection { title: string; body: string[] }

export const HELP: HelpSection[] = [
  { title: "Two apps", body: [
    "redactedLive Next sits beside Classic. Classic is unchanged and still opens on port 4703.",
    "Next opens on port 4713. It keeps its own saved work, so it cannot overwrite Classic.",
    "Copy from Classic copies your old projects. It does not move or delete them.",
  ] },
  { title: "Song and stage", body: [
    "Load a song, then press play. Drop pictures, GIFs, or video onto the window. Your original files are never changed.",
    "9:16, 4:5, and 16:9 change the frame. Calm blocks swaps the pictures for flat colors so you can check timing.",
    "Smooth preview draws a smaller picture while you work. Export is still full size.",
    "Empty gaps fill with a random picture from your set, or hold the last lyric. They never show a blank title card.",
  ] },
  { title: "CLEAN and the FX rack", body: [
    "Every effect has its own on/off switch, an Amount slider, and a Reacts to menu.",
    "CLEAN turns every effect off for a clean edit. Flip it back and your settings return.",
    "Pictures, Lyrics, Overlays, Bursts, and Nudges each have their own switch.",
    "One heavy look plays at a time so the picture stays smooth. The others can stay switched on and wait.",
    "Glitch sounds are off. Leave them off unless you really want them.",
    "There is no strobe, no cartoon static, and no TV-shaped CRT. CRT is a flat filter.",
  ] },
  { title: "Timeline", body: [
    "Each layer has a lane, plus Lyrics, FX, and Nudges. Drag a block to move it. Undo and Redo are next to the lanes.",
    "Click or drag on the waveform to drop a hum, vibrate, or pulse.",
    "The timeline draws only what is on screen, so long songs stay easy to scrub.",
  ] },
  { title: "Edit and Live", body: [
    "EDIT and LIVE are the same project. Nothing is lost when you switch.",
    "In Live, the clip matrix is 4 layers by 8 slots. Tap a square, or tap a column number to launch the whole column.",
    "Each layer has On, FX, fade, blend, and a black or white cut-out.",
    "Lock to beat holds a tap until the next beat. REC writes what you do onto the timeline.",
  ] },
  { title: "Beat bar and crossfader", body: [
    "BPM is found from the song. TAP sets it by hand. Half and double fix a bad guess. The four lights follow 1-2-3-4.",
    "Put layers on side A or side B, then slide. Fade, Cut, and Glitch swap never flash white.",
    "Auto bounces A and B on guitar riffs.",
  ] },
  { title: "Export", body: [
    "Export tells you the exact folder, and Open folder opens it.",
    "TikTok is capped at 59 seconds. 4:5 is one of the shapes.",
    "There is no watermark and no end card.",
    "A flash check runs before the file is saved. A hard fail saves nothing.",
    "On Linux, if Chrome records Opus audio, Next converts it to AAC when ffmpeg is installed, so TikTok can take the file.",
  ] },
  { title: "Light show and loops", body: [
    "Light show lanes are kick, snare, bass, guitar, vocals, and calm. Assign a picture, then put the show on the timeline.",
    "Numbered sets stay in order. Patterns walk big to small, corner to corner, or on a diagonal.",
    "Save loop copies the marked part to a small file you can drop back in.",
  ] },
];
