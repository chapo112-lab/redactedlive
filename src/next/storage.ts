import { STORAGE_PREFIX } from "./settings";

/** The slice of localStorage we use. Tests pass a fake. */
export interface Kv {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const PROJECT_KEY = STORAGE_PREFIX + "project";
export const IMPORT_PREFIX = STORAGE_PREFIX + "import.";

export function memoryStore(seed: Record<string, string> = {}): Kv {
  const m = new Map(Object.entries(seed));
  const keys = () => [...m.keys()];
  return {
    get length() { return m.size; },
    key: (i) => keys()[i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

/** Classic keys only. Next keys are ignored, so a backup never copies itself. */
export function classicEntries(store: Kv): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (!k || !k.startsWith("redactedlive.")) continue;
    const v = store.getItem(k);
    if (v != null) out.push([k, v]);
  }
  return out;
}

/**
 * Copy every Classic key into Next's namespace. Does not delete or rewrite Classic keys.
 * Returns how many Classic keys were present before and after, which must match.
 */
export function importEntries(store: Kv, entries: readonly (readonly [string, string])[]): { copied: number; takes: number; classicBefore: number; classicAfter: number } {
  const before = classicEntries(store);
  const snap = new Map(before);
  let copied = 0, takes = 0;
  for (const [k, v] of entries) {
    if (!k.startsWith("redactedlive.") || k.startsWith(STORAGE_PREFIX)) continue;
    store.setItem(IMPORT_PREFIX + k, v);
    copied++;
    if (k.startsWith("redactedlive.takes.")) takes++;
  }
  const after = classicEntries(store);
  for (const [k, v] of snap) {
    if (store.getItem(k) !== v) store.setItem(k, v);
  }
  return { copied, takes, classicBefore: before.length, classicAfter: after.length };
}

/** Read whatever Classic data is already on this origin and copy it. A different port has none. */
export function importClassicOnThisOrigin(store: Kv): { copied: number; takes: number } {
  const entries = classicEntries(store);
  const r = importEntries(store, entries);
  return { copied: r.copied, takes: r.takes };
}

export function backupPayload(entries: readonly (readonly [string, string])[], at = Date.now()): string {
  return JSON.stringify({ app: "redactedLive", kind: "classic-backup", at, entries });
}

export function saveBackupRecord(store: Kv, entries: readonly (readonly [string, string])[], at = Date.now()): string {
  const id = STORAGE_PREFIX + "backup." + at;
  store.setItem(id, backupPayload(entries, at));
  store.setItem(STORAGE_PREFIX + "backup.latest", id);
  return id;
}

export function loadProjectJson(store: Kv): string | null {
  return store.getItem(PROJECT_KEY);
}

export function saveProjectJson(store: Kv, json: string): void {
  store.setItem(PROJECT_KEY, json);
}

/** Every key this module writes starts with the Next prefix. */
export function isNextKey(key: string): boolean {
  return key.startsWith(STORAGE_PREFIX);
}
