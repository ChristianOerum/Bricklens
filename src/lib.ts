/** Part of the app itself could not be downloaded: the site was updated under an open page, or the connection dropped. */
export class Missing extends Error { constructor() { super('Part of Bricklens could not be loaded.'); } }

/** Fetch a part of the app that is only loaded when needed. */
export async function lib<T>(load: () => Promise<T>): Promise<T> {
  try { return await load(); } catch (e) { console.error(e); throw new Missing(); }
}
