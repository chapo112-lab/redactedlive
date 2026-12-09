const DB = "redactedlive-next";

function openDb(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains("media")) d.createObjectStore("media");
      if (!d.objectStoreNames.contains("cards")) d.createObjectStore("cards");
      if (!d.objectStoreNames.contains("song")) d.createObjectStore("song");
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}

export async function idbPut(store: string, key: string, value: Blob): Promise<void> {
  const d = await openDb();
  await new Promise<void>((ok) => {
    const tx = d.transaction(store, "readwrite");
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => ok();
    tx.onerror = () => ok();
  });
}

export async function idbGet(store: string, key: string): Promise<Blob | null> {
  try {
    const d = await openDb();
    return await new Promise((ok) => {
      const r = d.transaction(store).objectStore(store).get(key);
      r.onsuccess = () => ok((r.result as Blob) ?? null);
      r.onerror = () => ok(null);
    });
  } catch { return null; }
}
