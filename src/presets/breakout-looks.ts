/**
 * Prism Radial Static, from redactedMosh.
 * Source settings (openmosh favorite / grokbot-static build): kind mosh, level 6,
 * chaos 0.55, breakout 0.7, breakoutOften 0.6, breakoutPattern auto,
 * burstShapes [radial], wave.color on, colorFrequency medium, colorFlash 0.6.
 *
 * Ported pieces (shaders verbatim, timing logic re-implemented for live audio):
 *  - Prism color: PALETTES + colorGradeValues + flash envelope/cap from
 *    src/lib/project/next-wave.ts → color-correction + trio-tone passes.
 *  - Static break-outs: breakoutPlan gate/kinds/power/duration from
 *    src/lib/project/breakout.ts → break-out shader (driven mode).
 *  - Radial burst on every break-out hit (clip-render.ts) → beat-burst shape 0.
 */
import { COLOR_CORRECTION, TRIO_TONE, BREAK_OUT, BEAT_BURST } from "./mosh-shaders";
import { compile, target, freeTargets, pass, draw, hex3, type Target } from "../gl";
import type { Preset } from "./types";

const PALETTES = [
  { hue: -28, saturation: 0.45, contrast: 0.28, dark: "#071018", mid: "#00d5ee", bright: "#ff3d9a" },
  { hue: 22, saturation: 0.28, contrast: 0.34, dark: "#140800", mid: "#ff8a00", bright: "#ffe3a3" },
  { hue: 78, saturation: 0.5, contrast: 0.24, dark: "#07140a", mid: "#c6ff3a", bright: "#f4fff0" },
  { hue: 168, saturation: 0.2, contrast: 0.4, dark: "#060818", mid: "#3a6bff", bright: "#ff3355" },
  { hue: 0, saturation: -0.45, contrast: 0.5, dark: "#161616", mid: "#8a8a8a", bright: "#f3f0e8" },
  { hue: -48, saturation: 0.42, contrast: 0.3, dark: "#1a0520", mid: "#ff4d6d", bright: "#ffd166" },
];
const COLOR_FLASH_HOLD = 0.085, COLOR_FLASH_TAIL = 0.04, COLOR_FLASH_CAP = 3, GAP_MEDIUM = 1.5;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
function gradeValues(stop: (typeof PALETTES)[number], age: number, flash: number, allowed: boolean) {
  const amount = clamp(flash, 0, 1);
  let burst = 0;
  if (allowed && amount > 0.01) burst = age < COLOR_FLASH_HOLD ? amount : age < COLOR_FLASH_HOLD + COLOR_FLASH_TAIL ? amount * (1 - (age - COLOR_FLASH_HOLD) / COLOR_FLASH_TAIL) : 0;
  const pop = age < 0.07 ? 1.15 : 1;
  return {
    hue: clamp(stop.hue * (1 + amount * 0.7), -180, 180),
    saturation: clamp(stop.saturation * pop * (1 + amount * 0.35) + burst * 0.12, -1, 1),
    contrast: Math.min(0.08 + amount * 0.1, stop.contrast * (0.16 + amount * 0.2)),
    brightness: 0.04 + amount * 0.08 + burst * (0.55 + amount * 0.22),
    intensity: 0.28 + amount * 0.26 + burst * 0.16,
  };
}

const KINDS = ["tear", "slice", "block", "scan", "jolt", "stutter", "invert", "poster", "zoom"];
const BIT: Record<string, number> = { tear: 1, slice: 2, block: 4, scan: 8, jolt: 16, stutter: 32, invert: 64, poster: 128, zoom: 256 };
const FLASH = new Set(["invert", "poster"]);
function pickKinds(pool: string[], prevKey: string, chaos: number): string[] {
  const span = Math.min(pool.length, chaos < 0.35 ? 1 : chaos < 0.7 ? 2 : 3);
  for (let spin = 0; spin < pool.length * 2; spin++) {
    const count = 1 + Math.floor(Math.random() * span);
    const start = Math.floor(Math.random() * pool.length);
    const step = 1 + Math.floor(Math.random() * (pool.length - 1));
    const picked: string[] = [];
    for (let k = 0; k < pool.length && picked.length < count; k++) {
      const kind = pool[(start + k * step) % pool.length]!;
      if (!picked.includes(kind)) picked.push(kind);
    }
    if (picked.length && [...picked].sort().join("+") !== prevKey) return picked;
  }
  return [pool[0]!];
}
// "auto" pattern: pair, then every third, then a short run, then a calm.
const autoOn = (i: number, hot: boolean) => { const p = i % 14; return [0, 1, 4, 7, 8, 9, 10].includes(p) || (hot && p === 12); };
// Burst palettes by hit kind (beat-burst.ts PALETTE).
const TINT = {
  kick: [[255, 42, 42], [255, 176, 32]], snare: [[244, 241, 234], [126, 200, 255]],
  hat: [[214, 255, 74], [57, 230, 197]], drop: [[200, 75, 255], [255, 61, 138]],
} as const;

/** Counters for tests and the HUD. */
export const dbg = { colorSteps: 0, breakouts: 0 };
(globalThis as any).__prism = dbg;

/** Settings from a redactedMosh build (look-preset fields). */
export interface BreakoutCfg { level: number; chaos: number; breakout: number; often: number; color: boolean; shake: boolean }

/** Shake on hits: the classic jitter from beat-burst's shaken(), on its own. */
const SHAKE = `#version 300 es
precision highp float;
uniform sampler2D u_texture;
uniform float u_time;
uniform float u_power;
in vec2 v_uv;
out vec4 outColor;
void main() {
  float wob = u_power * (0.008 + 0.62 * 0.03);
  vec2 uv = v_uv + vec2(sin(u_time * 37.0), cos(u_time * 29.0)) * wob;
  outColor = texture(u_texture, clamp(uv, 0.001, 0.999));
}`;

export function makeBreakoutLook(id: string, name: string, blurb: string, cfg: BreakoutCfg): Preset { return {
  id, name, blurb,
  beatZoom: false,
  create(gl) {
    const CC = compile(gl, COLOR_CORRECTION), TT = compile(gl, TRIO_TONE), BO = compile(gl, BREAK_OUT), BB = compile(gl, BEAT_BURST), SK = compile(gl, SHAKE);
    let shakeEnv = 0;
    let a: Target, b: Target;
    // Prism color state
    let palIndex = 0, palAt = -10, lastStep = -10, prevKey = "", flashTimes: number[] = [];
    const energyHist: { t: number; v: number }[] = [];
    // Break-out state
    let hit: null | { start: number; seconds: number; mask: number; power: number; dir: number; salt: number; kind: keyof typeof TINT } = null;
    let prevDir = 1, prevPrevDir = -1, beatLen = 0.5, lastBeatT = -1;
    return {
      resize(W, H) { freeTargets(gl, [a, b]); a = target(gl, W, H); b = target(gl, W, H); },
      render(f) {
        const t = f.time, m = f.mayhem;
        // Calm↔Mayhem around the saved look (45 ≈ level 6, chaos 0.55).
        const level = clamp(Math.round(cfg.level + (m - 0.45) * 8.9), 1, 10), levelMix = (level - 1) / 9;
        const chaos = clamp(cfg.chaos + (m - 0.45) * 0.7, 0, 1), amount = cfg.breakout, often = cfg.often;
        // --- Prism color hits (live stand-ins for sections / drops / energy jumps) ---
        energyHist.push({ t, v: f.energy });
        while (energyHist.length && energyHist[0]!.t < t - 1) energyHist.shift();
        const jump = f.energy - (energyHist[0]?.v ?? f.energy) >= 0.35;
        const section = f.beat && f.beatIndex % 16 === 0;
        const drop = f.burstFired;
        const strong = section || drop;
        if ((jump || strong || (f.beat && f.energy > 0.85)) && t - lastStep >= (strong ? 0.4 : GAP_MEDIUM)) {
          palIndex++; palAt = t; lastStep = t; flashTimes.push(t);
          dbg.colorSteps++;
        }
        flashTimes = flashTimes.filter((x) => t - x < 1);
        const g = gradeValues(PALETTES[palIndex % PALETTES.length]!, t - palAt, 0.6, flashTimes.length <= COLOR_FLASH_CAP);
        const stop = PALETTES[palIndex % PALETTES.length]!;
        // --- Break-out hits on beats ---
        if (f.beat) {
          if (lastBeatT > 0) { const gap = t - lastBeatT; if (gap > 0.25 && gap < 1.2) beatLen = beatLen * 0.7 + gap * 0.3; }
          lastBeatT = t;
          const hot = f.energy >= 0.72 || f.beatIndex % 4 === 0;
          const oftenEff = often * (0.25 + 0.75 * levelMix);
          const gate = Math.min(1, oftenEff * 1.55 * (hot ? 1.2 : 1));
          if (autoOn(f.beatIndex, hot) && Math.random() < gate && !(hit && t < hit.start + hit.seconds)) {
            const fps = 30, maxFrames = Math.max(2, Math.round(beatLen * 0.5 * fps));
            const frames = 2 + Math.min(maxFrames - 2, Math.floor(Math.random() * (maxFrames - 1)));
            let picked = pickKinds(KINDS, prevKey, chaos);
            if (picked.some((k) => FLASH.has(k)) && flashTimes.length >= COLOR_FLASH_CAP) picked = pickKinds(KINDS.filter((k) => !FLASH.has(k)), prevKey, chaos);
            prevKey = [...picked].sort().join("+");
            let dir = Math.random() < 0.5 ? -1 : 1;
            if (dir === prevDir && dir === prevPrevDir) dir = -dir;
            prevPrevDir = prevDir; prevDir = dir;
            const powerBase = amount * (0.4 + 0.6 * levelMix);
            hit = {
              start: t, seconds: frames / fps, mask: picked.reduce((s, k) => s | BIT[k]!, 0),
              power: clamp(powerBase * (0.55 + 0.9 * Math.random()), 0.05, 1), dir, salt: Math.floor(Math.random() * 1e6),
              kind: f.hi > 0.6 ? "hat" : f.beatIndex % 4 === 2 ? "snare" : "kick",
            };
          }
        }
        if (f.burstFired) {
          const picked = pickKinds(KINDS, prevKey, 1);
          hit = { start: t, seconds: 0.3, mask: picked.reduce((s, k) => s | BIT[k]!, 0), power: 1, dir: Math.random() < 0.5 ? -1 : 1, salt: Math.floor(Math.random() * 1e6), kind: "drop" };
        }
        if (hit && hit.start === t) dbg.breakouts++;
        const live = hit && t < hit.start + hit.seconds ? hit : null;
        // --- Passes: (shake) → grade → trio → break-out → radial burst ---
        if (f.beat) shakeEnv = 1;
        shakeEnv *= Math.exp(-f.dt / 0.12);
        let src = f.base.t;
        if (cfg.shake) { pass(gl, SK, src, b, t); gl.uniform1f(SK.u("u_power"), Math.max(shakeEnv, f.burst)); draw(gl); src = b.t; }
        if (!cfg.color) {
          if (!live) return src;
          if (src !== b.t) { pass(gl, SK, src, b, t); gl.uniform1f(SK.u("u_power"), 0); draw(gl); }
        } else {
        pass(gl, CC, src, a, t);
        gl.uniform1f(CC.u("u_brightness"), g.brightness); gl.uniform1f(CC.u("u_contrast"), g.contrast);
        gl.uniform1f(CC.u("u_hue"), g.hue); gl.uniform1f(CC.u("u_saturation"), g.saturation);
        draw(gl);
        pass(gl, TT, a.t, b, t);
        hex3(gl, TT.u("u_darkColor"), stop.dark); hex3(gl, TT.u("u_midColor"), stop.mid); hex3(gl, TT.u("u_brightColor"), stop.bright);
        gl.uniform1f(TT.u("u_intensity"), g.intensity);
        draw(gl);
        if (!live) return b.t;
        }
        if (!live) return b.t;
        const age = clamp((t - live.start) / live.seconds, 0, 1);
        pass(gl, BO, b.t, a, t);
        const s = (k: string, v: number) => gl.uniform1f(BO.u(k), v);
        s("u_amount", 0.62); s("u_often", 0.55); gl.uniform1i(BO.u("u_pattern"), 0);
        for (const k of KINDS) s("u_" + k, 1);
        s("u_driven", 1); s("u_power", live.power); s("u_mask", live.mask); s("u_salt", live.salt); s("u_dir", live.dir); s("u_age", age);
        draw(gl);
        pass(gl, BB, a.t, b, t);
        const [t1, t2] = TINT[live.kind];
        const q = (k: string, v: number) => gl.uniform1f(BB.u(k), v);
        q("u_shape", 0); q("u_size", 0.62); q("u_wild", 0.45); q("u_age", age); q("u_power", live.power);
        q("u_salt", live.salt % 1000); q("u_shake", 0);
        gl.uniform3f(BB.u("u_tint"), t1[0] / 255, t1[1] / 255, t1[2] / 255);
        gl.uniform3f(BB.u("u_tint2"), t2[0] / 255, t2[1] / 255, t2[2] / 255);
        draw(gl);
        return b.t;
      },
    };
  },
}; }

export const prismRadialStatic = makeBreakoutLook("prism-radial-static", "Prism Radial Static",
  "Hue-jumping prism color, radial bursts and hard static break-outs.",
  { level: 6, chaos: 0.55, breakout: 0.7, often: 0.6, color: true, shake: false });
export const radialShakeWild = makeBreakoutLook("radial-shake-wild", "Radial Shake Wild",
  "Shakes on every hit with radial bursts and wild glitch break-outs. No color shift.",
  { level: 8, chaos: 0.85, breakout: 0.3, often: 0.7, color: false, shake: true });
export const staticMeltdown = makeBreakoutLook("static-meltdown", "Static Meltdown",
  "Both favorites stacked: prism color, radial static and shake. The heaviest one.",
  { level: 8, chaos: 0.85, breakout: 0.8, often: 0.6, color: true, shake: true });
