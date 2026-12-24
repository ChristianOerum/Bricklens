/** One saved project in this browser, so closing the page loses nothing. */
const open = () => new Promise<IDBDatabase>((ok, no) => {
  // Still the app's first name, so builds saved before it was renamed are kept.
  const r = indexedDB.open('studwork', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await open();
    return await new Promise<T>((ok, no) => { const q = f(db.transaction('files', mode).objectStore('files')); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
  } catch { return undefined; } // private windows may refuse storage; the app still works
}
export interface Saved { name: string; parts: number; data: Uint8Array }
export const putLast = (s: Saved) => run('readwrite', (o) => o.put(s, 'last'));
export const getLast = () => run<Saved>('readonly', (o) => o.get('last'));
