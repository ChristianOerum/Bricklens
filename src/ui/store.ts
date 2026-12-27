/** The last project and the last recording, saved in this browser, so closing the page loses nothing. */
let db: Promise<IDBDatabase> | null = null;
const open = () => db ??= new Promise<IDBDatabase>((ok, no) => {
  // Still the app's first name, so builds saved before it was renamed are kept.
  const r = indexedDB.open('studwork', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  // A phone may close the database while the page is in the background: then open it once more.
  for (let go = 0; go < 2; go++) try {
    const d = await open();
    return await new Promise<T>((ok, no) => { const t = d.transaction('files', mode), q = f(t.objectStore('files')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); });
  } catch { db = null; }
  return undefined; // private windows may refuse storage; the app still works
}
export interface Saved { name: string; parts: number; data: Uint8Array }
export const putLast = (s: Saved) => run('readwrite', (o) => o.put(s, 'last'));
export const getLast = () => run<Saved>('readonly', (o) => o.get('last'));

/** A recording: its pictures as JPEG files, with where the phone was. */
export interface SavedPhoto { id: number; at: { az: number; el: number } | null; data: ArrayBuffer }
/** One finished outline of a picture of the recording. */
export interface SavedCut { id: number; w: number; h: number; like: Uint8Array; sure?: number }
const cuts = () => IDBKeyRange.bound('cut:', 'cut:~');
/** Tells whether it worked. */
export const putScan = async (l: SavedPhoto[]) => (await run('readwrite', (o) => o.put(l, 'scan'))) !== undefined;
export const getScan = () => run<SavedPhoto[]>('readonly', (o) => o.get('scan'));
export const putCut = (c: SavedCut) => run('readwrite', (o) => o.put(c, `cut:${c.id}`));
export const getCuts = async () => (await run<SavedCut[]>('readonly', (o) => o.getAll(cuts()))) ?? [];
export const dropCuts = () => run('readwrite', (o) => o.delete(cuts()));
export const dropScan = () => run('readwrite', (o) => { o.delete(cuts()); return o.delete('scan'); });

/**
 * How often the page died while it worked on the recording. A phone that runs out of memory restarts the page without
 * a word, but a page that is closed in the usual way still gets to say so.
 */
const KEY = 'scan-crashes', number = () => { try { return Number(localStorage.getItem(KEY) ?? 0); } catch { return 0; } };
const write = (n: number) => { try { if (n) localStorage.setItem(KEY, String(n)); else localStorage.removeItem(KEY); } catch { /* not allowed */ } };
export const crashes = number;
/** Call when heavy work begins; the result ends it. */
export function risky(): () => void { const n = number() + 1, end = () => { removeEventListener('pagehide', end); write(0); }; write(n); addEventListener('pagehide', end); return end; }
