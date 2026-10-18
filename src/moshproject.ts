/**
 * Live → Mosh project ("redacted.liveProject" v1): the template (cuts/looks/lyric slots)
 * plus the full take, the ORIGINAL media files (with clip trims) and the song, in one zip.
 * redactedMosh › Timeline › More › Open Live project imports it in one step.
 * Layout:  project.json · media/NN-<name> · song/<name> · cards/<name>
 * Pure (no DOM). Spec: docs/live-project.md
 */
import type { LiveTemplate } from "./template";
import type { Take } from "./take";

export const PROJECT_FORMAT = "redacted.liveProject";
export const PROJECT_VERSION = 1;
export const PROJECT_EXT = ".rmproject.zip";

export interface ProjMedia { i: number; file: string; name: string; kind: "image" | "gif" | "video"; w?: number; h?: number; dur?: number; trim?: { a: number; b: number } }
export interface LiveProject {
  format: typeof PROJECT_FORMAT; version: number;
  app: { name: "redactedLive"; version: string }; createdAt: string;
  song: { name: string; file?: string; duration: number };
  template: LiveTemplate;
  take: Take;
  media: ProjMedia[];
  cards: string[];
}
export interface MediaIn { name: string; kind?: string; w?: number; h?: number; dur?: number; trim?: { a: number; b: number } }

const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").slice(-120) || "file";
export const mediaFileName = (i: number, name: string) => `media/${String(i + 1).padStart(2, "0")}-${safe(name)}`;
const kindOf = (m: MediaIn): ProjMedia["kind"] => m.kind === "video" ? "video" : /\.gif$/i.test(m.name) || m.kind === "gif" ? "gif" : "image";

/** project.json for a take + its media (index = Live picture index) + song + lyric card names. */
export function buildProject(o: { template: LiveTemplate; take: Take; media: MediaIn[]; song?: { name: string; file?: string }; cards?: string[]; appVersion: string; now?: Date }): LiveProject {
  const media = o.media.map((m, i): ProjMedia => {
    const r: ProjMedia = { i, file: mediaFileName(i, m.name), name: m.name, kind: kindOf(m) };
    if (m.w) r.w = m.w; if (m.h) r.h = m.h; if (m.dur) r.dur = Math.round(m.dur * 1000) / 1000;
    if (r.kind !== "image" && m.trim && m.trim.b > m.trim.a) r.trim = { a: Math.round(m.trim.a * 1000) / 1000, b: Math.round(m.trim.b * 1000) / 1000 };
    return r;
  });
  const cards = [...new Set(o.cards ?? [])].map((c) => `cards/${safe(c.split(/[\\/]/).pop()!)}`);
  const template: LiveTemplate = { ...o.template, slots: o.template.slots.map((s) => {
    const m = s.type !== "lyric" ? media[s.pic] : undefined;
    const card = s.card ? `cards/${safe(s.card.split(/[\\/]/).pop()!)}` : undefined;
    return { ...s, ...(m ? { picName: m.name, media: m.file } : {}), ...(card ? { card } : {}) };
  }) };
  return {
    format: PROJECT_FORMAT, version: PROJECT_VERSION,
    app: { name: "redactedLive", version: o.appVersion }, createdAt: (o.now ?? new Date()).toISOString(),
    song: { name: o.template.song.name, ...(o.song?.file ? { file: `song/${safe(o.song.file)}` } : {}), duration: o.template.song.duration },
    template, take: o.take, media, cards,
  };
}
export const projectFileName = (song: string, take: string) => `${(song || "song").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-")}__${(take || "take").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-")}${PROJECT_EXT}`;
