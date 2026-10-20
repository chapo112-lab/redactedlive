/** Lyric Pulse: lyric cards breathe on each kick drum (scale up to ~3.5%, brighten up to ~18%,
 * easing off over ~0.12 s), matching it-was-you-v2/beats.py. Only lyric cards are touched.
 * Pulses are spaced at least MIN_GAP apart (≤ 2.5 per second) and are a soft swell, not a flash. */
export const PULSE_KEY = "redactedlive.lyricPulse.v1";
export const MAX_SCALE = 0.035, MAX_GAIN = 0.18, DECAY = 0.12, MIN_GAP = 0.5;
export type PulseSetting = { on: boolean; strength: number };

export function loadPulse(): PulseSetting {
  try { const o = JSON.parse(localStorage.getItem(PULSE_KEY) || "{}"); return { on: !!o.on, strength: typeof o.strength === "number" ? Math.max(0, Math.min(1, o.strength)) : 1 }; }
  catch { return { on: false, strength: 1 }; }
}
export function savePulse(p: PulseSetting) { try { localStorage.setItem(PULSE_KEY, JSON.stringify(p)); } catch { /* private mode */ } }

/** Kicks thinned so no two are closer than MIN_GAP (keeps it far under 3 per second). */
export function thinKicks(kicks: number[], gap = MIN_GAP): number[] {
  const out: number[] = []; let last = -1e9;
  for (const k of [...kicks].sort((a, b) => a - b)) if (k - last >= gap) { out.push(k); last = k; }
  return out;
}

/** Envelope 0..1 at time t: 1 on the kick, easing to 0 over DECAY seconds. */
export function pulseEnv(kicks: number[], t: number): number {
  let lo = 0, hi = kicks.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (kicks[m]! <= t) { k = m; lo = m + 1; } else hi = m - 1; }
  if (k < 0) return 0;
  const d = t - kicks[k]!; if (d >= DECAY) return 0;
  const x = 1 - d / DECAY; return x * x; // ease-out
}

export function pulseAt(kicks: number[], t: number, p: PulseSetting): { scale: number; gain: number } {
  if (!p.on || !kicks.length || t < 0) return { scale: 1, gain: 1 };
  const e = pulseEnv(kicks, t) * p.strength;
  return { scale: 1 + MAX_SCALE * e, gain: 1 + MAX_GAIN * e };
}
