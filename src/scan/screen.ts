import type { SoupMesh } from '../engine/types.ts';
import { download } from '../export/files.ts';
import { dialog, h, icon, slider, slideTo, toast } from '../ui/dom.ts';
import { buzz } from '../ui/motion.ts';
import type { Pixels } from './detect.ts';
import { lensOf } from './exif.ts';
import type { Stroke } from './mask.ts';
import { Missing } from '../lib.ts';
import { neverStarted, report } from '../ui/fresh.ts';
import { SHEET_COLORS, sheetPdf } from './mat.ts';
import { MIN_FREE, MIN_PHOTOS, SMALL, type Seen, type Traced } from './pipeline.ts';
import { ACCEPT } from '../import/load.ts';
import type { ScanJob } from './worker.ts';

/** Markers are looked for at this size: enough detail without filling a phone's memory. */
const LARGE = 1800;
/** Below this the marker edges are too soft to place the camera well. */
const BLURRED = 0.32;
/** Without the sheet: fewest details in a usable photo, and in common with a photo taken nearby. */
const PLAIN = 150, APART = 25;
const SECTORS = 12, BANDS = [{ name: 'low', from: -5 }, { name: 'middle', from: 25 }, { name: 'high', from: 50 }];
type Stage = 'start' | 'photos' | 'check';
/** With the marker sheet, on any patterned surface, or with a scan from another app. */
type Way = 'sheet' | 'free' | 'app';
type Photo = { id: number; pic: HTMLCanvasElement; seen: Seen; bad: string; traced?: Traced; strokes: Stroke[] };
type Send = ScanJob extends infer J ? (J extends unknown ? Omit<J, 'n'> : never) : never;

export class ScanScreen {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>(); private n = 0;
  private photos: Photo[] = []; private nextId = 1; private stage: Stage = 'start'; private way: Way = 'sheet'; private level = 50;
  private solved = false; private busy = false; private stream: MediaStream | null = null; private closed = false;
  private color = 0; private letter = /^(en-US|en-CA|es-MX)/.test(navigator.language);
  private body = h('div', { class: 'scan-body' }); private nav = h('nav', { class: 'tabs', 'aria-label': 'Scan steps' });
  private bar = h('div', { class: 'bar', hidden: true }, h('i')); private barText = h('p', { class: 'hint', 'aria-live': 'polite' });
  private back: () => void; private done: (m: SoupMesh) => void; private open: (f: File[]) => void;

  constructor(root: HTMLElement, back: () => void, done: (m: SoupMesh) => void, open: (f: File[]) => void) {
    this.back = back; this.done = done; this.open = open;
    this.worker.onmessage = (e) => {
      const m = e.data as { type: string; n: number; data: never; message: string; f: number; label: string };
      if (m.type === 'progress') { this.progress(m.f, m.label); return; }
      const w = this.waiting.get(m.n); this.waiting.delete(m.n); if (m.type === 'done') w?.ok(m.data); else w?.no(new Error(m.message));
    };
    this.worker.onerror = (e) => { if (neverStarted(e)) report(new Missing()); for (const w of this.waiting.values()) w.no(new Error('The scan stopped, probably because the device ran out of memory. Try fewer photos.')); this.waiting.clear(); };
    root.replaceChildren(h('div', { class: 'scan' },
      h('header', { class: 'top' }, h('button', { class: 'icon-btn', 'aria-label': 'Start page', onclick: () => this.leave() }, icon('home')), h('strong', {}, 'Scan an object')), this.nav, this.body));
    this.draw();
  }
  private ask<T>(job: Send, transfer: Transferable[] = []): Promise<T> {
    const n = ++this.n; return new Promise<T>((ok, no) => { this.waiting.set(n, { ok: ok as (v: never) => void, no }); this.worker.postMessage({ ...job, n }, transfer); });
  }
  private close() { this.closed = true; this.stopCamera(); this.worker.terminate(); }
  private leave() {
    if (this.photos.length < 3) { this.close(); this.back(); return; }
    const d = dialog('Leave the scan?', [h('p', {}, `Your ${this.photos.length} photos are only kept while this page is open.`),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { d.close(); this.close(); this.back(); } }, 'Leave'), h('button', { class: 'btn primary', onclick: () => d.close() }, 'Keep scanning'))]);
  }
  private progress(f: number | null, label = '') { this.bar.hidden = f === null; (this.bar.firstChild as HTMLElement).style.width = `${(f ?? 0) * 100}%`; this.barText.textContent = label; }
  private good() { return this.photos.filter((p) => !p.bad); }
  private least() { return this.way === 'free' ? MIN_FREE : MIN_PHOTOS; }

  private go(s: Stage) { this.stopCamera(); this.stage = s; this.draw(); scrollTo(0, 0); this.body.classList.add('in'); setTimeout(() => this.body.classList.remove('in'), 600); }
  private draw() {
    const names: [Stage, string][] = [['start', '1. Start'], ['photos', '2. Photos'], ['check', '3. Check']];
    slideTo(this.nav, 'scan', names.findIndex(([id]) => id === this.stage), 3);
    this.nav.replaceChildren(...names.map(([id, t]) => h('button', { 'aria-current': this.stage === id ? 'page' : undefined, disabled: this.busy || (id !== 'start' && this.way === 'app') || (id === 'check' && !this.solved), onclick: () => this.go(id) }, t)));
    this.body.replaceChildren(...(this.stage === 'start' ? this.start() : this.stage === 'photos' ? this.shoot() : this.check()));
  }

  // ------------------------------------------------------------ 1. start

  private start(): Node[] {
    const card = (way: Way, ic: string, name: string, note: string) => h('button', { 'aria-pressed': String(this.way === way), onclick: () => this.choose(way) }, icon(ic), h('span', {}, h('strong', {}, name), h('small', {}, note)));
    return [
      h('h2', {}, 'How do you want to scan?'),
      h('div', { class: 'scan-ways', role: 'group', 'aria-label': 'Way to scan' },
        card('sheet', 'mark', 'With a marker sheet', 'Most reliable. Print one page and put the object on it.'),
        card('free', 'camera', 'Without a sheet', 'Use a newspaper or patterned cloth. Needs more photos.'),
        card('app', 'open', 'From another app', 'Open a 3D scan made with a phone scan app.')),
      ...(this.way === 'sheet' ? this.sheet() : this.way === 'free' ? this.bare() : this.other()),
    ];
  }
  private choose(way: Way) {
    if (way === this.way) return;
    const go = async () => { this.way = way; this.photos = []; this.solved = false; this.newest = 0; this.progress(null); this.draw(); await this.ask({ type: 'free', on: way === 'free' }); };
    if (!this.photos.length) { go(); return; }
    const d = dialog('Change the way you scan?', [h('p', {}, `Your ${this.photos.length} photos only work with the current way and will be removed.`),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { d.close(); go(); } }, 'Change and remove photos'), h('button', { class: 'btn primary', onclick: () => d.close() }, 'Keep my photos'))]);
  }
  private bare(): Node[] {
    return [
      h('h3', {}, 'Set it up'),
      h('ul', { class: 'tips' },
        h('li', {}, 'Lay out a newspaper, a map or a cloth with a busy, uneven pattern. It must lie flat and be much larger than the object. A plain table does not work.'),
        h('li', {}, 'Put the object in the middle. Choose a pattern in other colours than the object.'),
        h('li', {}, 'Use steady light, and leave the object and the cloth where they are until you have all photos.')),
      h('button', { class: 'btn primary wide', onclick: () => this.go('photos') }, 'It is ready'),
      h('h3', {}, 'What scans well'),
      h('ul', { class: 'tips' },
        h('li', {}, 'Matte objects of almost any size that you can walk all the way around.'),
        h('li', {}, 'Shiny, see-through or very thin objects usually fail.'),
        h('li', {}, 'Hollows, such as the inside of a cup, are filled in.')),
    ];
  }
  private other(): Node[] {
    const pick = h('input', { type: 'file', accept: ACCEPT, multiple: true, hidden: true, onchange: () => { const f = [...(pick.files ?? [])]; pick.value = ''; if (f.length) this.open(f); } });
    return [
      h('h3', {}, 'Bring in a scan'),
      h('ul', { class: 'tips' },
        h('li', {}, 'Scan the object with a phone app such as Scaniverse or KIRI Engine.'),
        h('li', {}, 'Export it as GLB. OBJ also works: choose the zip, or all of its files together, so the colours come along.'),
        h('li', {}, 'Open the file here. You can cut away the table afterwards.')),
      h('button', { class: 'btn primary wide', onclick: () => pick.click() }, icon('open'), 'Open the scan'), pick,
      h('p', { class: 'hint' }, 'This way can capture hollows and shapes that outlines miss.'),
    ];
  }

  private sheet(): Node[] {
    const seg = (items: string[], at: number, pick: (i: number) => void, label: string) => {
      const box = h('div', { class: 'seg wide', role: 'group', 'aria-label': label }), fill = (on: number) => { slideTo(box, label, on, items.length); box.replaceChildren(...items.map((t, i) => h('button', { 'aria-pressed': String(i === on), onclick: () => { pick(i); fill(i); } }, t))); };
      fill(at); return box;
    };
    return [
      h('h3', {}, 'Print the marker sheet'),
      h('p', {}, 'The markers tell the app where each photo was taken from. Print at 100% size, on plain paper, and lay the sheet flat.'),
      h('h3', {}, 'Sheet colour'),
      h('p', { class: 'hint' }, 'Pick a colour your object does not have. White paper works for colourful objects; white or pale objects need a coloured sheet.'),
      h('div', { class: 'sheet-colors', role: 'group', 'aria-label': 'Sheet colour' }, ...SHEET_COLORS.map(([name, hex], i) => h('button', { 'aria-pressed': String(i === this.color), onclick: () => { this.color = i; this.draw(); } }, h('i', { style: `background:${hex}` }), name))),
      h('h3', {}, 'Paper size'), seg(['A4', 'Letter'], this.letter ? 1 : 0, (i) => { this.letter = i === 1; }, 'Paper size'),
      h('button', { class: 'btn wide', onclick: () => sheetPdf(this.letter, SHEET_COLORS[this.color][1]).then((b) => download(`marker-sheet-${SHEET_COLORS[this.color][0].toLowerCase()}.pdf`, b, 'application/pdf')).catch(report) }, icon('down'), 'Save the sheet as PDF'),
      h('button', { class: 'btn primary wide', onclick: () => this.go('photos') }, 'I have the sheet'),
      h('h3', {}, 'What scans well'),
      h('ul', { class: 'tips' },
        h('li', {}, 'Matte objects up to about 12 × 19 cm wide and 25 cm tall.'),
        h('li', {}, 'Shiny, see-through or very thin objects usually fail.'),
        h('li', {}, 'Hollows, such as the inside of a cup, are filled in.')),
    ];
  }

  // ------------------------------------------------------------ 2. photos

  private shoot(): Node[] {
    const pick = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { const f = [...(pick.files ?? [])]; pick.value = ''; if (f.length) this.addFiles(f); } });
    const live = !!navigator.mediaDevices?.getUserMedia, n = this.good().length, free = this.way === 'free', least = this.least();
    this.dialBox.replaceChildren(this.dial());
    return [
      h('h2', {}, 'Photograph it from all sides'),
      h('p', {}, free ? 'Walk all the way around it and take 25 to 40 photos in small steps, so each photo shows much of the same as the one before. Go around once from halfway up and once from higher, then take some from low down.' : 'Stand the object in the middle of the sheet. Take 15 to 30 photos all the way around: some from low down, some from halfway up and a few from above. Keep most of the sheet in view.'),
      h('p', { class: 'hint' }, free ? 'Move yourself, never the object. Keep plenty of the pattern in view, and use one lens without zooming.' : 'You can also stay still and turn the sheet instead. Use one lens, without zooming.'),
      h('div', { class: 'row' }, live && h('button', { class: 'btn primary', disabled: this.busy, onclick: () => this.camera() }, icon('camera'), 'Use the camera'), h('button', { class: `btn ${live ? '' : 'primary'}`, disabled: this.busy, onclick: () => pick.click() }, icon('open'), 'Choose photos'), pick),
      this.camBox, h('div', { class: 'cover' }, !free && this.dialBox, this.coverText()), this.bar, this.barText,
      this.grid((p) => this.remove(p)),
      h('button', { class: 'btn primary wide', disabled: this.busy || n < least, onclick: () => this.solve() }, this.next(n)),
    ];
  }
  private next(n: number) { const more = this.least() - n; return more > 0 ? `Add ${more} more ${more === 1 ? 'photo' : 'photos'}` : 'Trace the object'; }
  private camBox = h('div', { class: 'cam', hidden: true }); private dialBox = h('div', { class: 'dial' }); private aim: Seen | null = null;

  private static cell(s: Seen): [number, number] { const b = s.el >= BANDS[2].from ? 2 : s.el >= BANDS[1].from ? 1 : 0; return [b, Math.floor((((s.az + 360 + 180 / SECTORS) % 360) / 360) * SECTORS) % SECTORS]; }
  private covered(): number[][] { const c = BANDS.map(() => Array<number>(SECTORS).fill(0)); for (const p of this.good()) { const [b, s] = ScanScreen.cell(p.seen); c[b][s]++; } return c; }
  /** The sheet from above: outer ring = low photos, centre = photos from above. */
  private dial(): SVGSVGElement {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), c = this.covered(), R = [[74, 96], [50, 72], [26, 48]], now = this.aim && this.aim.el > 0 ? ScanScreen.cell(this.aim) : null;
    svg.setAttribute('viewBox', '-100 -100 200 200'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `${this.good().length} photos placed around the object`);
    const at = (r: number, a: number) => `${(r * Math.sin(a)).toFixed(1)} ${(r * Math.cos(a)).toFixed(1)}`;
    R.forEach(([a, b], band) => { for (let s = 0; s < SECTORS; s++) {
      const u = ((s - 0.46) / SECTORS) * Math.PI * 2, v = ((s + 0.46) / SECTORS) * Math.PI * 2, p = document.createElementNS(NS, 'path');
      p.setAttribute('d', `M${at(a, u)}L${at(b, u)}A${b} ${b} 0 0 0 ${at(b, v)}L${at(a, v)}A${a} ${a} 0 0 1 ${at(a, u)}Z`);
      p.setAttribute('class', `${c[band][s] ? 'on' : ''} ${now && now[0] === band && now[1] === s ? 'now' : ''}`); svg.append(p);
    } });
    const r = document.createElementNS(NS, 'rect'); for (const [k, v] of Object.entries({ x: -11, y: -15, width: 22, height: 30, rx: 3, class: 'sheet' })) r.setAttribute(k, String(v)); svg.append(r); return svg;
  }
  private coverText(): Node {
    const c = this.covered(), n = this.good().length, seen = c.map((r) => r.filter(Boolean).length), any = Array.from({ length: SECTORS }, (_, s) => c.some((r) => r[s])).filter(Boolean).length, need: string[] = [];
    if (this.way === 'free') return h('div', {}, h('strong', {}, `${n} good ${n === 1 ? 'photo' : 'photos'}`), h('p', { class: 'hint' }, n < MIN_FREE ? `At least ${MIN_FREE} are needed. 25 to 40 give the best result.` : n < 25 ? 'Enough to try. More photos give a better shape.' : 'That is plenty, if they cover all sides.'), n >= MIN_FREE && h('p', { class: 'hint' }, 'The next step takes a few minutes on a phone. Keep this page open.'));
    if (any < 10) need.push(any ? 'Go further around the object: some sides are missing.' : 'Outer ring: photos from low down. Inner ring: from above.');
    if (n > 5 && seen[0] < 5) need.push('Take more from low down, just above the table. They show the space under anything that sticks out.');
    if (n > 5 && seen[1] < 5) need.push('Take more from halfway up.'); if (n > 8 && seen[2] < 2) need.push('Take a few from above.');
    return h('div', {}, h('strong', {}, `${n} good ${n === 1 ? 'photo' : 'photos'}`), ...(need.length ? need : ['All sides are covered.']).map((t) => h('p', { class: 'hint' }, t)));
  }
  private newest = 0;
  private grid(remove: (p: Photo) => void, open?: (p: Photo) => void): Node {
    const seen = this.newest; this.newest = Math.max(seen, ...this.photos.map((p) => p.id));
    return h('ul', { class: 'shots' }, ...this.photos.map((p, i) => {
      const t = h('canvas', { width: 240, height: 180, 'aria-hidden': 'true' }); this.paint(t, p);
      const note = p.bad || (p.traced?.doubt ? 'Check the outline' : '');
      return h('li', { class: `${note ? 'bad' : ''}${p.id > seen ? ' just' : ''}`, style: `--i:${Math.max(0, p.id - seen - 1)}` }, open && p.traced ? h('button', { class: 'shot', 'aria-label': `Photo ${i + 1}: correct the outline`, onclick: () => open(p) }, t) : t, h('span', {}, note || `Photo ${i + 1}`),
        h('button', { class: 'icon-btn', 'aria-label': `Remove photo ${i + 1}`, disabled: this.busy, onclick: () => remove(p) }, icon('close')));
    }));
  }
  /** Draw a photo with everything outside the outline washed out. */
  private paint(c: HTMLCanvasElement, p: Photo) {
    const g = c.getContext('2d')!, s = Math.min(c.width / p.pic.width, c.height / p.pic.height), w = p.pic.width * s, H = p.pic.height * s, x = (c.width - w) / 2, y = (c.height - H) / 2;
    g.clearRect(0, 0, c.width, c.height); g.drawImage(p.pic, x, y, w, H); if (!p.traced) return;
    const { w: mw, h: mh, mask } = p.traced, o = h('canvas', { width: mw, height: mh }), og = o.getContext('2d')!, d = og.createImageData(mw, mh);
    for (let i = 0; i < mask.length; i++) {
      const px = i % mw, edge = mask[i] && (px === 0 || !mask[i - 1] || px === mw - 1 || !mask[i + 1] || !mask[i - mw] || !mask[i + mw]);
      if (edge) d.data.set([64, 255, 176, 255], i * 4); else if (!mask[i]) d.data.set([19, 32, 28, 165], i * 4);
    }
    og.putImageData(d, 0, 0); g.drawImage(o, x, y, w, H);
  }

  private async addFiles(files: File[]) {
    this.busy = true; this.draw(); let failed = 0;
    for (const [i, f] of files.entries()) {
      if (this.closed) return; this.progress(i / files.length, `Reading photo ${i + 1} of ${files.length}`);
      try {
        const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }), side = Math.max(bmp.width, bmp.height), lens = lensOf(await f.slice(0, 262144).arrayBuffer());
        await this.add(bmp, `${side}x${Math.min(bmp.width, bmp.height)}/${lens}`); bmp.close();
      } catch (e) { console.warn(e); failed++; }
    }
    this.busy = false; this.progress(null); if (this.closed) return; this.draw();
    if (failed) toast(`${failed} ${failed === 1 ? 'file' : 'files'} could not be read as a photo.`, true);
  }
  private static scaled(src: CanvasImageSource, w: number, ht: number, side: number): HTMLCanvasElement {
    const f = Math.min(1, side / Math.max(w, ht)), c = h('canvas', { width: Math.round(w * f), height: Math.round(ht * f) }), g = c.getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height); return c;
  }
  private static pixels(c: HTMLCanvasElement): Pixels { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, data: d.data }; }
  private async add(src: ImageBitmap | HTMLVideoElement, group: string): Promise<Photo> {
    const [w, ht] = src instanceof HTMLVideoElement ? [src.videoWidth, src.videoHeight] : [src.width, src.height], big = ScanScreen.scaled(src, w, ht, LARGE), pic = ScanScreen.scaled(big, big.width, big.height, SMALL), px = ScanScreen.pixels(big);
    const id = this.nextId++, seen = await this.ask<Seen>({ type: 'add', id, photo: px, group }, [px.data.buffer]);
    big.width = 0; // frees the memory at once on phones
    const bad = this.way === 'free' ? (seen.spots! < PLAIN ? 'Blurred or too plain' : '') : seen.markers < 4 ? (seen.markers ? 'Too little of the sheet in view' : 'No clear markers found') : seen.sharp < BLURRED ? 'Blurred' : '';
    if (bad && seen.markers >= 4) await this.ask({ type: 'remove', id });
    const p: Photo = { id, pic, seen, bad, strokes: [] }; this.photos.push(p); this.solved = false; for (const q of this.photos) q.traced = undefined; return p;
  }
  private remove(p: Photo) { this.photos = this.photos.filter((q) => q !== p); this.solved = false; if (!p.bad) this.ask({ type: 'remove', id: p.id }); for (const q of this.photos) q.traced = undefined; if (this.stage === 'check') this.go('photos'); else if (this.stream) this.refresh(); else this.draw(); }

  // live camera

  private async camera() {
    try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } } }); }
    catch { toast('The camera could not be opened. Allow camera access for this site, or choose photos instead.', true); return; }
    if (this.closed || this.stage !== 'photos') { this.stopCamera(); return; }
    const video = h('video', { autoplay: true, muted: true, playsInline: true }), say = h('p', { class: 'cam-say', 'aria-live': 'polite' }, this.way === 'free' ? 'Take the first photo' : 'Point the camera at the sheet'), flash = h('div', { class: 'flash' });
    let auto = true, taking = false, still = 0, last: Seen | null = null;
    const autoBtn = h('button', { class: 'btn', 'aria-pressed': 'true', onclick: () => { auto = !auto; autoBtn.setAttribute('aria-pressed', String(auto)); autoBtn.textContent = auto ? 'Automatic: on' : 'Automatic: off'; } }, 'Automatic: on');
    const take = async () => {
      if (taking) return; taking = true; buzz(18); flash.classList.add('on'); setTimeout(() => flash.classList.remove('on'), 160);
      try { const p = await this.add(video, 'camera'); say.textContent = p.bad ? `${p.bad}. Try again.` : this.way === 'sheet' ? 'Got it. Move on to the next spot.' : this.good().length > 1 && p.seen.links! < APART ? 'This one shares little with the others. Take one in between.' : 'Got it. Take a small step to the side.'; this.refresh(); } catch (e) { toast((e as Error).message, true); }
      still = 0; taking = false;
    };
    this.camBox.replaceChildren(h('div', { class: 'cam-view' }, video, flash, say), h('div', { class: 'cam-row' }, this.way === 'sheet' ? autoBtn : h('span'), h('button', { class: 'shutter', 'aria-label': 'Take a photo', onclick: take }), h('button', { class: 'btn', onclick: () => { this.stopCamera(); this.draw(); } }, 'Finish')));
    this.camBox.hidden = false; video.srcObject = this.stream; await video.play().catch(() => {}); this.camBox.scrollIntoView({ block: 'start' });
    const mine = this.stream;
    while (this.way === 'sheet' && this.stream === mine && !this.closed) {
      await new Promise((r) => setTimeout(r, 180)); if (taking || !video.videoWidth || document.hidden) continue;
      const small = ScanScreen.pixels(ScanScreen.scaled(video, video.videoWidth, video.videoHeight, 960)), s = await this.ask<Seen>({ type: 'look', photo: small }, [small.data.buffer]).catch(() => null);
      if (!s || this.stream !== mine || taking) continue;
      this.aim = s.markers >= 4 ? s : null; this.dialBox.replaceChildren(this.dial());
      const moved = !last || s.markers < 5 || Math.abs(((s.az - last.az + 540) % 360) - 180) > 1.6 || Math.abs(s.el - last.el) > 1.6; still = moved ? 0 : still + 1; last = s;
      if (s.markers < 5) { say.textContent = s.markers ? 'Show more of the sheet' : 'Point the camera at the sheet'; continue; }
      const [b, k] = ScanScreen.cell(s), taken = this.covered()[b][k] > 0;
      say.textContent = taken ? `Got this side from ${['low down', 'halfway up', 'above'][b]}. Move around.` : auto ? 'New angle. Hold still…' : 'New angle. Take a photo.';
      if (auto && !taken && still >= 2) await take();
    }
  }
  private stopCamera() { this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.aim = null; this.camBox.hidden = true; this.camBox.replaceChildren(); }
  /** Update everything but the live picture. */
  private refresh() {
    const old = this.body.querySelector('.shots'); old?.replaceWith(this.grid((p) => this.remove(p)));
    this.dialBox.replaceChildren(this.dial()); this.body.querySelector('.cover')?.lastElementChild?.replaceWith(this.coverText());
    const b = this.body.querySelector<HTMLButtonElement>('.btn.wide'), n = this.good().length; if (b) { b.disabled = n < this.least(); b.textContent = this.next(n); }
  }

  // ------------------------------------------------------------ 3. check

  private async solve() {
    this.stopCamera(); this.busy = true; this.draw(); this.progress(0, 'Finding where each photo was taken');
    try {
      const r = await this.ask<{ lost: number[]; traced: Traced[] }>({ type: 'solve' }); if (this.closed) return;
      this.take(r.traced); for (const p of this.photos) if (r.lost.includes(p.id)) p.bad = 'Could not be placed';
      this.solved = true; this.busy = false; this.progress(null); this.go('check');
    } catch (e) { this.busy = false; this.progress(null); if (this.closed) return; this.draw(); const m = (e as Error).message; if (this.way === 'free') dialog('The photos do not fit together', [h('p', {}, m)]); else toast(m, true); }
  }
  private take(list: Traced[]) { for (const t of list) { const p = this.photos.find((q) => q.id === t.id); if (p) p.traced = t; } }
  private check(): Node[] {
    const odd = this.photos.filter((p) => p.traced?.doubt).length;
    return [
      h('h2', {}, 'Check the outlines'),
      h('p', {}, 'The bright area should cover the whole object and nothing else. Open a photo to correct it with a brush, or remove it.'),
      odd > 0 && h('div', { class: 'warn' }, icon('warn'), h('span', {}, `${odd} ${odd === 1 ? 'outline does' : 'outlines do'} not agree with the others. Correct or remove ${odd === 1 ? 'it' : 'them'} for the best result.`)),
      slider({ label: 'How much counts as object', min: 5, max: 95, step: 5, value: this.level, show: (v) => (v < 40 ? 'Less' : v > 60 ? 'More' : 'Normal'), change: async (v) => {
        this.level = v; this.body.classList.add('waiting'); const r = await this.ask<{ traced: Traced[] }>({ type: 'level', level: v }).catch((e: Error) => { toast(e.message, true); return null; });
        this.body.classList.remove('waiting'); if (r && this.stage === 'check') { this.take(r.traced); this.draw(); }
      } }),
      this.grid((p) => this.remove(p), (p) => this.edit(p)), this.bar, this.barText,
      h('button', { class: 'btn primary wide', disabled: this.busy, onclick: () => this.make() }, 'Make the 3D shape'),
    ].filter((n): n is HTMLElement => !!n);
  }
  private edit(p: Photo) {
    const c = h('canvas', { class: 'editor', width: p.pic.width, height: p.pic.height, 'aria-label': 'Photo with outline. Drag to paint.' }); let add = true, r = 22, cur: Stroke[] = [], lastPt: [number, number] | null = null; const undo: number[] = [];
    this.paint(c, p);
    const send = async () => { const t = await this.ask<{ traced: Traced[] }>({ type: 'brush', id: p.id, strokes: p.strokes }).catch(() => null); if (t) { this.take(t.traced); if (!lastPt) this.paint(c, p); } };
    const dab = (e: PointerEvent) => {
      const b = c.getBoundingClientRect(), x = ((e.clientX - b.left) / b.width) * c.width, y = ((e.clientY - b.top) / b.height) * c.height, from = lastPt ?? [x, y], n = Math.max(1, Math.ceil(Math.hypot(x - from[0], y - from[1]) / (r / 2)));
      const g = c.getContext('2d')!; g.fillStyle = add ? 'rgba(64,255,176,.5)' : 'rgba(19,32,28,.6)';
      for (let i = 1; i <= n; i++) { const q = { x: from[0] + ((x - from[0]) * i) / n, y: from[1] + ((y - from[1]) * i) / n, r, add }; cur.push(q); g.beginPath(); g.arc(q.x, q.y, r, 0, 7); g.fill(); } lastPt = [x, y];
    };
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); cur = []; dab(e); }); c.addEventListener('pointermove', (e) => { if (lastPt) dab(e); });
    const end = () => { if (!lastPt) return; lastPt = null; p.strokes = [...p.strokes, ...cur]; undo.push(cur.length); send(); }; c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    const mode = h('div', { class: 'seg', role: 'group', 'aria-label': 'Brush' }), fill = () => { slideTo(mode, 'brush', add ? 0 : 1, 2); mode.replaceChildren(...([['Add', true], ['Erase', false]] as const).map(([t, v]) => h('button', { 'aria-pressed': String(add === v), onclick: () => { add = v; fill(); } }, t))); }; fill();
    const d = dialog('Correct the outline', [c, h('div', { class: 'row' }, mode,
      h('button', { class: 'btn', onclick: () => { const n = undo.pop(); if (n) { p.strokes = p.strokes.slice(0, -n); send(); } } }, 'Undo'),
      h('button', { class: 'btn', onclick: () => { d.close(); this.remove(p); } }, 'Remove photo')), slider({ label: 'Brush size', min: 4, max: 80, value: r, show: (v) => `${v}`, input: (v) => { r = v; } }),
    h('button', { class: 'btn primary', onclick: () => d.close() }, 'Done')], true);
    d.el.addEventListener('close', () => { if (this.stage === 'check' && !this.closed) this.draw(); });
  }
  private async make() {
    this.busy = true; this.draw(); this.progress(0, 'Carving the shape'); this.bar.scrollIntoView({ block: 'center' });
    try { const m = await this.ask<SoupMesh>({ type: 'shape' }); if (this.closed) return; this.close(); this.done(m); }
    catch (e) { this.busy = false; this.progress(null); if (this.closed) return; this.draw(); toast((e as Error).message, true); }
  }
}
