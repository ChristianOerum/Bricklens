import { registerSW } from 'virtual:pwa-register';
import { warmLoaders } from '../import/load.ts';
import { lib, Missing } from '../lib.ts';
import { dialog, h, icon, toast } from './dom.ts';

/**
 * Publishing a new version removes the old version's files from the server. An open page must therefore
 * either keep a full copy of its own version, or be reloaded before it needs a file that is gone.
 */
let update: (() => void) | null = null;
const untouched = () => !!document.querySelector('.start') && !document.querySelector('dialog') && !navigator.userActivation?.hasBeenActive;

/** Whether this page already is the newest version, and only the saved copy is behind. The added number keeps the saved copy from answering. */
async function newest() {
  try { return (await (await fetch(`./?now=${Date.now()}`, { cache: 'no-store' })).text()).includes(new URL(document.querySelector<HTMLScriptElement>('script[type=module][src]')!.src).pathname.split('/').pop()!); } catch { return false; }
}
/** Where nothing can be lost yet, say that a new version is waiting. Elsewhere it is used when the user comes back to the start page. */
function offer() {
  const page = document.querySelector('.start') ?? document.querySelector('.scan-first')?.parentElement; if (!page || page.querySelector('.renew')) return;
  page.append(h('div', { class: 'renew', role: 'status' }, h('span', {}, 'A new version is ready'), h('button', { class: 'btn', onclick: () => update?.() }, icon('turn'), 'Update')));
}

/** Switch to a downloaded new version. Only called where nothing can be lost. */
export function useUpdate() { update?.(); }

export function keepFresh() {
  // The saved copy of the old version stays in use until we say so, so open pages keep working.
  const apply = registerSW({ immediate: true, onNeedRefresh: () => { update = () => { navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); void apply(true); }; if (untouched()) update(); else void newest().then((yes) => { if (!yes) offer(); }); }, onRegisteredSW: (_, r) => {
    // A page can stay open for days: look for a new version when the user comes back to it.
    let last = Date.now(); if (r) document.addEventListener('visibilitychange', () => { if (document.hidden || r.waiting || Date.now() - last < 60000) return; last = Date.now(); r.update().catch(() => {}); });
  }, onRegisterError: (e) => console.warn('Offline use is not available.', e) });
  if (import.meta.env.DEV || navigator.serviceWorker?.controller) return;
  // No saved copy (first visit or a private window): fetch everything now instead of when it is needed.
  setTimeout(async () => {
    try { await lib(() => Promise.all([warmLoaders(), import('../scan/screen.ts'), import('../instructions/pdf.ts'), import('jspdf')])); }
    catch {
      const last = Number(sessionStorage.getItem('reloaded') ?? 0);
      if (untouched() && navigator.onLine && Date.now() - last > 60000) { sessionStorage.setItem('reloaded', String(Date.now())); location.reload(); }
    }
  }, 1500);
}

/** Tell the user what went wrong. */
export function report(e: unknown, message?: unknown) {
  console.error(e);
  if (!(e instanceof Missing)) { toast(typeof message === 'string' ? message : (e as Error).message, true); return; }
  dialog('Reload Bricklens', [
    h('p', {}, 'Part of the app could not be loaded. Either Bricklens was updated after you opened this page, or the connection dropped. There is nothing wrong with your file.'),
    h('button', { class: 'btn primary', onclick: () => location.reload() }, 'Reload'),
  ]);
}
/** A worker that never started gives a plain event; one that crashed gives a message. */
export const neverStarted = (e: Event) => !(e as ErrorEvent).message;
