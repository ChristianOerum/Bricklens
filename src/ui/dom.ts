import { calm } from './motion.ts';

type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown> & { class?: string };

/** Tiny element builder: h('button', { class: 'x', onclick: fn }, 'Text'). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k === 'style') e.style.cssText = String(v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k in e && !k.startsWith('aria') && k !== 'list' && k !== 'role') (e as unknown as Record<string, unknown>)[k] = v;
    else e.setAttribute(k, v === true && !k.startsWith('aria') ? '' : String(v));
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c instanceof Node ? c : String(c));
  return e;
}

const ICONS: Record<string, string> = {
  mark: 'M5 3h14v18H5zM8.5 6.5H11V9H8.5zM13 6.5h2.5V9H13zM8.5 15H11v2.5H8.5zM13 15h2.5v2.5H13z',
  film: 'M3 6h12v12H3zM15 10.5l6-3.5v10l-6-3.5', light: 'M13 3L5 14h6l-1 7 8-11h-6z',
  open: 'M3 7v11a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-8L9 5H5a2 2 0 0 0-2 2z',
  camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', close: 'M6 6l12 12M18 6L6 18', check: 'M5 13l4 4L19 7',
  down: 'M12 4v11m0 0l-5-5m5 5l5-5M5 20h14', warn: 'M12 4l9 16H3zM12 10v4m0 3v.01', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9', brick: 'M3 10h18v9H3zM6 10V7h4v3M14 10V7h4v3', layers: 'M12 4l9 4.5-9 4.5-9-4.5zM3 12.5l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5', lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  turn: 'M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
};
export function icon(name: keyof typeof ICONS | string) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'icon'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name]); s.append(p);
  return s;
}

/** Colours the part of a slider left of its handle. */
export const fillRange = (i: HTMLInputElement) => { const a = +i.min, b = +i.max; i.style.setProperty('--f', `${b > a ? ((+i.value - a) / (b - a)) * 100 : 0}%`); };

const lastAt = new Map<string, number>();
/** Tells a row of n equal buttons which one is active, so the marker behind it can slide there. -1: none. */
export function slideTo(box: HTMLElement, key: string, at: number, n: number) {
  const from = lastAt.get(key) ?? at; box.classList.toggle('none', at < 0);
  box.style.setProperty('--n', String(n)); box.style.setProperty('--from', String(from < 0 ? at : from)); box.style.setProperty('--at', String(Math.max(0, at))); lastAt.set(key, at);
}

export function slider(o: { label: string; min: number; max: number; step?: number; value: number; show: (v: number) => string; input?: (v: number) => void; change?: (v: number) => void }) {
  const out = h('output', {}, o.show(o.value));
  const i = h('input', { type: 'range', min: String(o.min), max: String(o.max), step: String(o.step ?? 1), value: String(o.value), 'aria-label': o.label });
  fillRange(i); i.addEventListener('input', () => { fillRange(i); out.textContent = o.show(+i.value); o.input?.(+i.value); });
  i.addEventListener('change', () => o.change?.(+i.value));
  return h('label', { class: 'slider' }, h('span', {}, o.label), out, i);
}
export function toggle(label: string, on: boolean, change: (v: boolean) => void, note?: string) {
  const i = h('input', { type: 'checkbox', checked: on, onchange: () => change(i.checked) });
  return h('label', { class: 'toggle' }, i, h('span', { class: 'track' }), h('span', { class: 'text' }, label, note && h('small', {}, note)));
}
export function dialog(title: string, body: Node[], wide = false): { el: HTMLDialogElement; close: () => void } {
  const el = h('dialog', { class: wide ? 'wide' : '' });
  let closing = false;
  const close = () => {
    if (closing) return; closing = true; el.classList.add('bye');
    setTimeout(() => { el.close(); el.remove(); }, calm() ? 0 : 150);
  };
  el.append(h('header', {}, h('h2', {}, title), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('close'))), h('div', { class: 'dialog-body' }, ...body));
  el.addEventListener('cancel', () => setTimeout(() => el.remove()));
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  document.body.append(el); el.showModal();
  return { el, close };
}
let toastTimer = 0;
export function toast(msg: string, bad = false) {
  let t = document.querySelector<HTMLElement>('.toast');
  if (!t) { t = h('div', { class: 'toast', role: 'status' }); document.body.append(t); }
  t.replaceChildren(icon(bad ? 'warn' : 'check'), h('span', {}, msg)); t.classList.toggle('bad', bad); t.classList.remove('on'); void t.offsetWidth; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => t!.classList.remove('on'), bad ? 7000 : 3500);
}
