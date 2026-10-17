/** Lyric card files kept in IndexedDB (per song + file name), so imported cards survive a reload. */
const DB = "redactedlive-cards", ST = "cards";
let dbp: Promise<IDBDatabase> | null = null;
function db() {
  return (dbp ??= new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(ST);
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
}
export async function saveCard(song: string, name: string, blob: Blob) {
  try { const d = await db(); await new Promise<void>((ok) => { const tx = d.transaction(ST, "readwrite"); tx.objectStore(ST).put(blob, song + "|" + name); tx.oncomplete = () => ok(); tx.onerror = () => ok(); }); } catch { /* private mode */ }
}
export async function loadCard(song: string, name: string): Promise<Blob | null> {
  try { const d = await db(); return await new Promise((ok) => { const r = d.transaction(ST).objectStore(ST).get(song + "|" + name); r.onsuccess = () => ok((r.result as Blob) ?? null); r.onerror = () => ok(null); }); } catch { return null; }
}
