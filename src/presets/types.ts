import type { Target } from "../gl";

/** Everything a preset gets each frame. Values are 0..1 unless noted. */
export interface FrameIn {
  gl: WebGL2RenderingContext;
  W: number; H: number;
  time: number;        // seconds since start
  dt: number;          // seconds since last frame
  base: Target;        // the current picture, already cover-fitted
  mayhem: number;      // Calm (0) ↔ Mayhem (1)
  beat: boolean;       // a beat landed this frame
  beatIndex: number;   // running beat count
  hit: number;         // beat envelope (1 on the beat, decays)
  burst: number;       // "Burst" pad envelope
  burstFired: boolean; // the Burst pad was pressed this frame
  bass: number; energy: number; hi: number;
  mid: number;         // 800 Hz–5 kHz (guitars), smoothed
}

export interface PresetInstance {
  resize(W: number, H: number): void;
  /** Draw the look and return the texture to show (static layer goes on top). */
  render(f: FrameIn): WebGLTexture;
}

export interface Preset {
  id: string;
  name: string;
  blurb: string;
  /** Zoom-punch the picture on beats before the look runs. */
  beatZoom: boolean;
  /** No look and no always-on static (bursts and the static pad still punch in). */
  clean?: boolean;
  create(gl: WebGL2RenderingContext): PresetInstance;
}
