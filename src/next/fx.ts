import type { FrameIn } from "../presets/types";
import { clamp, hash01 } from "./hash";

/** What an effect listens to. "off" means a slow gentle motion, not a freeze. */
export type ReactTo = "kick" | "snare" | "bass" | "guitar" | "vocals" | "energy" | "off";

export const REACTS: { id: ReactTo; label: string }[] = [
  { id: "kick", label: "Kick" },
  { id: "snare", label: "Snare" },
  { id: "bass", label: "Bass" },
  { id: "guitar", label: "Guitar" },
  { id: "vocals", label: "Vocals" },
  { id: "energy", label: "Energy" },
  { id: "off", label: "Always, gentle" },
];

export type FxKind = "heavy" | "ghost" | "static" | "crt" | "palette" | "custom" | "lyric";

export interface FxCard {
  id: string;
  name: string;
  group: "suite" | "new";
  kind: FxKind;
  presetId?: string;
  on: boolean;
  amount: number;
  reacts: ReactTo;
  /** Layer index, or every layer. */
  layer: number | "all";
  ghostDepth?: number;
  note?: string;
}

export interface PartSwitches {
  pictures: boolean;
  lyrics: boolean;
  overlays: boolean;
  bursts: boolean;
  nudges: boolean;
}

export interface DriveIn {
  kick: number;
  snare: number;
  bass: number;
  guitar: number;
  vocals: number;
  energy: number;
  hit: number;
  beat: boolean;
}

export interface SuitePreset { id: string; name: string }

const DEFAULT_REACT: Record<string, ReactTo> = {
  "redacted-glitch": "kick",
  "soft-flash": "kick",
  "ghost-peel": "bass",
  "holo-drift": "bass",
  "static-phantom": "bass",
  "electric-edge": "guitar",
  "prism-radial-static": "energy",
  "static-meltdown": "energy",
  "color-peel": "kick",
  "neon-echo": "kick",
  "hard-contrast-ghost": "kick",
  "fx-glow": "energy",
  "micro-chroma": "energy",
  "scan-breathe": "energy",
  "grain-shimmer": "energy",
  "vocal-swell": "vocals",
  "fx-lyric-pulse": "kick",
};

/** Irregular on/off for glitch looks. Calm stretches stay calm. The picture is never fully covered. */
export function glitchMask(t: number, energy: number): number {
  const bucket = Math.floor(t / 0.85);
  const h = hash01(bucket + 3);
  if (h < 0.45) return 0.06;
  const u = (t / 0.85) % 1;
  const pulse = Math.pow(Math.max(0, Math.sin(u * Math.PI)), 1.4) * (0.35 + 0.65 * clamp(energy, 0, 1));
  return Math.min(0.42, 0.08 + pulse);
}

export function defaultParts(): PartSwitches {
  return { pictures: true, lyrics: true, overlays: true, bursts: true, nudges: true };
}

export function suiteCards(presets: readonly SuitePreset[]): FxCard[] {
  return presets.filter((p) => p.id !== "clean-story").map((p) => ({
    id: "fx-" + p.id,
    name: p.name,
    group: "suite" as const,
    kind: "heavy" as const,
    presetId: p.id,
    on: false,
    amount: p.id === "soft-flash" ? 0.65 : 0.7,
    reacts: DEFAULT_REACT[p.id] ?? "energy",
    layer: "all" as const,
  }));
}

export function extraCards(): FxCard[] {
  return [
    { id: "ghost-layer", name: "Ghost layer", group: "new", kind: "ghost", on: false, amount: 0.45, reacts: "bass", layer: "all", ghostDepth: 1, note: "Trails sit behind the picture. The subject stays sharp. Stack up to 3." },
    { id: "real-static", name: "Real static", group: "new", kind: "static", on: false, amount: 0.28, reacts: "energy", layer: "all", note: "Film grain. Not the old cartoon static. It never covers the picture." },
    { id: "crt-flat", name: "CRT", group: "new", kind: "crt", on: false, amount: 0.4, reacts: "off", layer: "all", note: "A flat filter: scan lines and a little color shift. No TV frame." },
    { id: "palette", name: "Shared palette", group: "new", kind: "palette", on: false, amount: 0.35, reacts: "kick", layer: "all", note: "The same palettes as the rest of the suite. A light tint, not a full grade." },
    { id: "lyric-pulse", name: "Lyric Pulse", group: "new", kind: "lyric", on: true, amount: 0.7, reacts: "kick", layer: "all", note: "Lyric cards swell a little on the kick." },
    { id: "custom-glitch", name: "Custom glitch", group: "new", kind: "custom", on: false, amount: 0.55, reacts: "kick", layer: "all", note: "Saves your current mix as one card. One heavy look plays, plus the light filters." },
  ];
}

export function freshCards(presets: readonly SuitePreset[]): FxCard[] {
  return [...suiteCards(presets), ...extraCards()];
}

export function mergeCards(saved: readonly FxCard[], fresh: readonly FxCard[]): FxCard[] {
  const byId = new Map(saved.map((c) => [c.id, c]));
  return fresh.map((f) => {
    const s = byId.get(f.id);
    if (!s) return { ...f };
    return {
      ...f,
      on: !!s.on,
      amount: typeof s.amount === "number" ? clamp(s.amount, 0, 1) : f.amount,
      reacts: REACTS.some((r) => r.id === s.reacts) ? s.reacts : f.reacts,
      layer: s.layer === "all" || typeof s.layer === "number" ? s.layer : f.layer,
      ghostDepth: s.ghostDepth ?? f.ghostDepth,
    };
  });
}

/** The one heavy look that actually runs. Others can stay switched on and wait. */
export function activeHeavy(cards: readonly FxCard[], clean: boolean): FxCard | null {
  if (clean) return null;
  return cards.find((c) => c.on && c.kind === "heavy" && c.presetId) ?? null;
}

export function cardByKind(cards: readonly FxCard[], kind: FxKind): FxCard | undefined {
  return cards.find((c) => c.kind === kind);
}

function bandOf(reacts: ReactTo, a: DriveIn): number {
  switch (reacts) {
    case "kick": return Math.max(a.kick, a.beat ? 1 : 0);
    case "snare": return a.snare;
    case "bass": return a.bass;
    case "guitar": return a.guitar;
    case "vocals": return a.vocals;
    case "energy": return a.energy;
    default: return 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(0)); // replaced by time in cardDrive
  }
}

/** How hard this card pushes right now. Off and CLEAN are 0. On never sits at a frozen 0. */
export function cardDrive(card: FxCard, clean: boolean, a: DriveIn, t: number): number {
  if (clean || !card.on) return 0;
  const life = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * Math.PI)); // 0.5 Hz, never 0
  let raw: number;
  if (card.reacts === "off") raw = life;
  else raw = Math.max(bandOf(card.reacts, a), life * 0.22);
  let amt = clamp(card.amount, 0, 1) * clamp(raw, 0, 1);
  const glitchy = card.kind === "static" || card.presetId === "redacted-glitch" || card.presetId === "prism-radial-static" || card.presetId === "static-meltdown" || card.presetId === "static-phantom" || card.kind === "custom";
  if (glitchy) amt *= glitchMask(t, a.energy);
  if (card.kind === "static") amt = Math.min(amt, 0.42 * clamp(card.amount, 0, 1) + 0.02);
  return amt;
}

/** Copy of the frame passed to a heavy look, scaled so only the chosen band drives it. */
export function gateFrame(card: FxCard, clean: boolean, f: FrameIn, a: DriveIn): FrameIn | null {
  const d = cardDrive(card, clean, a, f.time);
  if (d <= 0.001) return null;
  const floor = 0.08 * d;
  const react = card.reacts;
  const allow = (band: ReactTo) => react === "off" || react === band;
  return {
    ...f,
    mayhem: d,
    hit: (allow("kick") ? f.hit : 0) * d + floor,
    burst: 0,
    burstFired: false,
    beat: allow("kick") ? f.beat && d > 0.12 : false,
    bass: (allow("bass") ? f.bass : 0) * d + floor,
    energy: (allow("energy") || allow("vocals") ? f.energy : a.energy * 0.15) * d + floor,
    mid: (allow("guitar") ? f.mid : allow("vocals") ? a.vocals : 0) * d + floor,
    hi: (allow("snare") ? Math.max(f.hi, a.snare) : 0) * d,
  };
}

export interface MixSnap {
  heavyId: string | null;
  heavyAmount: number;
  heavyReacts: ReactTo;
  ghost: number;
  staticAmt: number;
  crtAmt: number;
  paletteAmt: number;
  reacts: ReactTo;
}

export function captureMix(cards: readonly FxCard[]): MixSnap {
  const heavy = cards.find((c) => c.on && c.kind === "heavy");
  const g = cardByKind(cards, "ghost");
  const s = cardByKind(cards, "static");
  const c = cardByKind(cards, "crt");
  const p = cardByKind(cards, "palette");
  return {
    heavyId: heavy?.presetId ?? null,
    heavyAmount: heavy?.amount ?? 0.7,
    heavyReacts: heavy?.reacts ?? "kick",
    ghost: g?.on ? (g.ghostDepth ?? 1) : 0,
    staticAmt: s?.on ? s.amount : 0,
    crtAmt: c?.on ? c.amount : 0,
    paletteAmt: p?.on ? p.amount : 0,
    reacts: heavy?.reacts ?? "kick",
  };
}

/** Apply a saved mix onto a copy of the cards. One heavy look, plus the light filters. */
export function applyMix(cards: readonly FxCard[], mix: MixSnap): FxCard[] {
  let usedHeavy = false;
  return cards.map((card) => {
    if (card.kind === "heavy") {
      const on = !usedHeavy && !!mix.heavyId && card.presetId === mix.heavyId;
      if (on) usedHeavy = true;
      return on ? { ...card, on: true, amount: mix.heavyAmount, reacts: mix.heavyReacts } : { ...card, on: false };
    }
    if (card.kind === "ghost") return { ...card, on: mix.ghost > 0, ghostDepth: Math.max(1, mix.ghost || 1), amount: card.amount, reacts: mix.reacts };
    if (card.kind === "static") return { ...card, on: mix.staticAmt > 0, amount: mix.staticAmt || card.amount, reacts: mix.reacts };
    if (card.kind === "crt") return { ...card, on: mix.crtAmt > 0, amount: mix.crtAmt || card.amount };
    if (card.kind === "palette") return { ...card, on: mix.paletteAmt > 0, amount: mix.paletteAmt || card.amount, reacts: mix.reacts };
    if (card.kind === "custom") return { ...card, on: true };
    return { ...card };
  });
}

export function isGlitchPreset(id: string | undefined): boolean {
  return id === "redacted-glitch" || id === "prism-radial-static" || id === "static-meltdown" || id === "static-phantom";
}
