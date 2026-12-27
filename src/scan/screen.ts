import type { SoupMesh } from '../engine/types.ts';
import { download } from '../export/files.ts';
import { dialog, h, icon, slider, slideTo, toast } from '../ui/dom.ts';
import { buzz } from '../ui/motion.ts';
import type { Stroke } from './mask.ts';
import type { Pixels } from './pixels.ts';
import { Missing } from '../lib.ts';
import { neverStarted, report } from '../ui/fresh.ts';
import { Picker, facing, type Peek } from './film.ts';
import { Cutter } from './cutter.ts';
import { MIN_FILM, SMALL, type Ask, type Cut, type Read, type Step, type Traced } from './pipeline.ts';
import { ACCEPT } from '../import/load.ts';
import { crashes, dropCuts, dropScan, getCuts, putCut, putScan, risky, type SavedPhoto } from '../ui/store.ts';
import type { ScanJob } from './worker.ts';

/** Frames of a recording are kept at this size, and when there are this many, every second one goes. */
const FRAME = 1024, FULL = 110;
/** The tracker: sides around the object, and the height angle in degrees where the second, higher round begins. */
const SECTORS = 12, HIGH = 47;
/** Without motion sensors the tracker counts pictures instead: this many make two rounds. */
const ENOUGH = 50;
type Stage = 'start' | 'photos' | 'check';
/** A recording, or a scan from another app. */
type Way = 'film' | 'app';
/** Where the phone was around the object: direction and height angle in degrees. */
type Spot = { az: number; el: number };
/** A kept frame. `blob` is the frame itself, compressed; `at` is unknown without motion sensors. */
type Photo = { id: number; blob: Blob; pic: HTMLCanvasElement; at: Spot | null; bad: string; traced?: Traced; strokes: Stroke[] };
/** Another worker that only reads frames of a recording. */
type Helper = { run: (px: Pixels) => Promise<Read>; end: () => void };
/** What happens after recording, with its usual share of the time. */
const STEPS: Record<Step | 'pick' | 'read', [string, number]> = {
  pick: ['Choosing sharp pictures', 60], read: ['Finding details to follow', 12], compare: ['Comparing the pictures', 18], place: ['Working out where you stood', 60], apart: ['Separating the object from the table', 120], trace: ['Tracing its outline', 6],
  carve: ['Carving the shape', 5], colour: ['Adding the colours', 5],
};
type Doing = keyof typeof STEPS;
const TRACE: Doing[] = ['compare', 'place', 'apart', 'trace'];
type Send = ScanJob extends infer J ? (J extends unknown ? Omit<J, 'n'> : never) : never;

export class ScanScreen {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>(); private n = 0;
  private photos: Photo[] = []; private nextId = 1; private stage: Stage = 'start'; private way: Way = 'film'; private level = 50;
  private solved = false; private busy = false; private stream: MediaStream | null = null; private closed = false;
  private body = h('div', { class: 'scan-body' }); private nav = h('nav', { class: 'tabs', 'aria-label': 'Scan steps' });
  private back: () => void; private done: (m: SoupMesh) => void; private open: (f: File[]) => void; private page: HTMLElement;

  constructor(root: HTMLElement, back: () => void, done: (m: SoupMesh) => void, open: (f: File[]) => void, kept?: SavedPhoto[]) {
    this.back = back; this.done = done; this.open = open;
    this.worker.onmessage = (e) => {
      const m = e.data as { type: string; n: number; data: never; message: string; step: Step; f: number; note?: string };
      if (m.type === 'progress') { this.tell(m.step, m.f, m.note); return; }
      const w = this.waiting.get(m.n); this.waiting.delete(m.n); if (m.type === 'done') w?.ok(m.data); else w?.no(new Error(m.message));
    };
    this.worker.onerror = (e) => { if (neverStarted(e)) report(new Missing()); for (const w of this.waiting.values()) w.no(new Error('The scan stopped, probably because the device ran out of memory. Try a shorter recording.')); this.waiting.clear(); };
    this.page = h('div', { class: 'scan' },
      h('header', { class: 'top' }, h('button', { class: 'icon-btn', 'aria-label': 'Start page', onclick: () => this.leave() }, icon('home')), h('strong', {}, 'Scan an object')), this.nav, this.body);
    root.replaceChildren(this.page); if (kept?.length) this.resume(kept); else this.draw();
  }
  private ask<T>(job: Send, transfer: Transferable[] = []): Promise<T> {
    const n = ++this.n; return new Promise<T>((ok, no) => { this.waiting.set(n, { ok: ok as (v: never) => void, no }); this.worker.postMessage({ ...job, n }, transfer); });
  }
  private close() { this.closed = true; this.calm(); for (const p of this.photos) p.pic.width = 0; this.dismiss(); this.cutter.close(); this.stopCamera(); this.stayAwake(false); this.worker.terminate(); }
  private leave() {
    if (this.photos.length < 3) { this.close(); this.back(); return; }
    const d = dialog('Leave the scan?', [h('p', {}, this.saved ? `Your ${this.photos.length} pictures are saved on this device. You can go on with them from the start page.` : `Your ${this.photos.length} pictures are only kept while this page is open.`),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { d.close(); this.close(); this.back(); } }, 'Leave'), h('button', { class: 'btn primary', onclick: () => d.close() }, 'Keep scanning'))]);
  }
  private plan: Doing[] = []; private doing = 0; private part = 0;
  private bar = h('i'); private percent = h('strong', { class: 'percent' }); private steps = h('ol', { class: 'steps' }); private spoken = h('p', { class: 'spoken', 'aria-live': 'polite' });
  /** Start on a row of steps, and show it instead of the page. */
  private begin(plan: Doing[]) { this.plan = plan; this.doing = this.part = 0; this.busy = true; this.stayAwake(true); this.list(); this.draw(); scrollTo(0, 0); }
  private end() { this.busy = false; this.stayAwake(false); }
  /** How far one step is. A second try may start over, but the bar never goes back. */
  private tell(step: Doing, f: number, note = '') {
    const at = this.plan.indexOf(step); if (at < this.doing || !this.busy) return; if (at > this.doing) { this.doing = at; this.part = 0; this.list(); } this.part = Math.max(this.part, Math.min(1, f));
    const all = this.plan.reduce((s, d) => s + STEPS[d][1], 0), done = this.plan.reduce((s, d, i) => s + (i < at ? 1 : i === at ? this.part : 0) * STEPS[d][1], 0) / all;
    this.bar.style.width = `${done * 100}%`; this.percent.textContent = `${Math.floor(done * 100)}%`; const n = this.steps.children[at]?.lastElementChild; if (n && n.textContent !== note) n.textContent = note;
  }
  private list() {
    this.steps.replaceChildren(...this.plan.map((d, i) => h('li', { class: i < this.doing ? 'done' : i === this.doing ? 'now' : '', 'aria-current': i === this.doing ? 'step' : undefined }, h('i', {}, i < this.doing ? icon('check') : ''), h('span', {}, STEPS[d][0]), h('small'))));
    this.spoken.textContent = `Step ${this.doing + 1} of ${this.plan.length}: ${STEPS[this.plan[this.doing]][0]}`; if (!this.doing) { this.bar.style.width = '0'; this.percent.textContent = '0%'; }
  }
  private good() { return this.photos.filter((p) => !p.bad); }
  /** Keep the screen on: a phone that goes to sleep stops the work. */
  private lock: Promise<{ release(): Promise<void> } | null> | null = null;
  private stayAwake(on: boolean) {
    if (on) this.lock ??= (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen').catch(() => null) ?? null;
    else { this.lock?.then((l) => l?.release()).catch(() => {}); this.lock = null; }
  }

  private go(s: Stage) { this.stopCamera(); this.stage = s; this.draw(); scrollTo(0, 0); this.body.classList.add('in'); setTimeout(() => this.body.classList.remove('in'), 600); }
  private draw() {
    const names: [Stage, string][] = [['start', '1. Start'], ['photos', '2. Record'], ['check', '3. Check']];
    slideTo(this.nav, 'scan', names.findIndex(([id]) => id === this.stage), 3);
    this.nav.replaceChildren(...names.map(([id, t]) => h('button', { 'aria-current': this.stage === id ? 'page' : undefined, disabled: this.busy || (id !== 'start' && this.way === 'app') || (id === 'check' && !this.solved), onclick: () => this.go(id) }, t)));
    this.body.replaceChildren(...(this.stage === 'start' ? this.start() : this.busy ? this.working() : this.stage === 'photos' ? this.record() : this.check()));
  }

  // ------------------------------------------------------------ 1. start

  private start(): Node[] {
    const card = (way: Way, ic: string, name: string, note: string) => h('button', { 'aria-pressed': String(this.way === way), onclick: () => { if (way !== this.way) { this.way = way; this.draw(); } } }, icon(ic), h('span', {}, h('strong', {}, name), h('small', {}, note)));
    return [
      h('h2', {}, 'How do you want to scan?'),
      h('div', { class: this.photos.length ? 'scan-ways' : 'scan-ways scan-first', role: 'group', 'aria-label': 'Way to scan' },
        card('film', 'film', 'Record a video', 'Recommended. Film while you walk around the object, or choose a video you have.'),
        card('app', 'open', 'From another app', 'Open a 3D scan made with a phone scan app.')),
      ...(this.way === 'film' ? this.film() : this.other()),
    ];
  }
  private film(): Node[] {
    return [
      h('h3', {}, 'Set it up'),
      h('ul', { class: 'tips' },
        h('li', {}, 'Put the object on a table or stool that you can walk around. If the table is one plain colour, lay a newspaper or patterned cloth under it.'),
        h('li', {}, 'Leave a hand of free space around it. Newspapers, books or other things further out help the app find its way.'),
        h('li', {}, 'Even daylight is best. In a dim room you can switch on the phone\u2019s light while recording.')),
      h('button', { class: 'btn primary wide', onclick: () => this.go('photos') }, 'It is ready'),
      h('h3', {}, 'What scans well'),
      h('ul', { class: 'tips' },
        h('li', {}, 'Matte objects of almost any size.'),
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

  // ------------------------------------------------------------ 2. record

  private record(): Node[] {
    const pick = h('input', { type: 'file', accept: 'video/*', hidden: true, onchange: () => { const f = pick.files?.[0]; pick.value = ''; if (f) this.watch(f); } });
    const live = !!navigator.mediaDevices?.getUserMedia, n = this.good().length;
    this.tracker();
    return [
      h('h2', {}, 'Walk around it'),
      h('p', {}, 'Press record and walk slowly all the way around the object. Go around once with the phone halfway up, then once more from higher. That takes about a minute. No room to walk around it? Half a round also works: the app fills in the rest as well as it can.'),
      h('p', { class: 'hint' }, 'Get close: the object should fill about half of the picture, with some table around it. Do not move it. Nothing you record leaves this device.'),
      h('div', { class: 'row' }, live && h('button', { class: 'btn primary', onclick: () => this.roll() }, icon('film'), n ? 'Record more' : 'Open the camera'), h('button', { class: `btn ${live ? '' : 'primary'}`, onclick: () => pick.click() }, icon('open'), 'Choose a video'), pick),
      h('div', { class: 'cover' }, n > 0 && this.dialBox, h('div', {}, h('strong', {}, n ? `${n} ${n === 1 ? 'picture' : 'pictures'} kept` : 'Nothing recorded yet'), h('p', { class: 'hint' }, n < MIN_FILM ? 'The app keeps the sharpest pictures by itself, 50 to 90 for two full rounds.' : 'The next step takes a few minutes on a phone. Keep this page open.'))),
      h('button', { class: 'btn primary wide', disabled: n < MIN_FILM, onclick: () => this.solve() }, n < MIN_FILM ? 'Record first' : 'Trace the object'),
      n > 0 && h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => this.keep() }, icon('down'), 'Save the pictures'), h('button', { class: 'btn', onclick: () => this.restart() }, 'Start over')),
    ].filter((e) => !!e) as HTMLElement[];
  }
  /** Shown while a recording is read and traced, which takes minutes on a phone. */
  private working(): Node[] {
    return [h('div', { class: 'crunch' }, this.reel, h('h2', {}, this.stage === 'check' ? 'Making the 3D shape' : 'Working on your scan'), h('div', { class: 'pace' }, h('div', { class: 'bar' }, this.bar), this.percent), this.steps, this.spoken,
      this.stage !== 'check' && h('p', { class: 'hint' }, this.saved ? 'This takes a few minutes on a phone. Keep this page open. Your recording is saved on this device, so you can go on if the page restarts.' : 'This takes a few minutes on a phone. Keep this page open.'))];
  }
  /** The newest pictures, side by side. */
  private reel = h('div', { class: 'reel', 'aria-hidden': 'true' });
  private async restart() { this.saved = false; void dropScan(); this.photos = []; this.waitingFrames = []; this.solved = false; this.sensed = false; this.reel.replaceChildren(); this.draw(); await this.ask({ type: 'clear' }); }
  /** All kept pictures of a recording in one file, to try again later or on another device. */
  private async keep() {
    const files: Record<string, Uint8Array> = {}; for (const [i, p] of this.photos.entries()) files[`${String(i + 1).padStart(3, '0')}.jpg`] = new Uint8Array(await p.blob.arrayBuffer());
    const { zipSync } = await import('fflate').catch(() => { throw new Missing(); }); download('bricklens-scan.zip', zipSync(files, { level: 0 }), 'application/zip');
  }
  /** Whether the recording is saved on this device, and what to call when heavy work is over. */
  private saved = false; private calm: () => void = () => {};
  /** Save the recording: a phone that runs short of memory restarts the page, and then all else is gone. */
  private async store() {
    if (!this.saved) await dropCuts(); // of an earlier recording
    const l = await Promise.all(this.photos.map(async (p) => ({ id: p.id, at: p.at, data: await p.blob.arrayBuffer() }))); this.saved = await putScan(l);
  }
  /** Go on with a saved recording. */
  private async resume(kept: SavedPhoto[]) {
    this.saved = true; this.stage = 'photos'; this.begin(['read', ...TRACE]);
    for (const { id, at, data } of kept) {
      const blob = new Blob([data], { type: 'image/jpeg' }), b = await createImageBitmap(blob).catch(() => null); if (this.closed) return; if (!b) continue; const pic = ScanScreen.scaled(b, b.width, b.height, 240); b.close();
      this.photos.push({ id, blob, pic, at, bad: '', strokes: [] }); if (this.reel.childElementCount < 7) this.reel.append(pic); this.nextId = Math.max(this.nextId, id + 1); this.sensed ||= !!at;
    }
    this.waitingFrames = [...this.photos]; this.reading = this.read().finally(() => { this.reading = null; }); await this.readAll(); if (this.closed) return;
    if (this.good().length >= MIN_FILM) this.solve(); else { this.end(); this.draw(); }
  }
  /** True once the motion sensors tell where the phone is around the object. */
  private sensed = false; private waitingFrames: Photo[] = []; private reading: Promise<void> | null = null;

  /** Keep one frame. It is compressed at once and studied in the background, while the recording goes on. */
  private async frame(c: HTMLCanvasElement, at: Spot | null) {
    const pic = ScanScreen.scaled(c, c.width, c.height, 240), id = this.nextId++, blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.92)); if (!blob || this.closed) return;
    const p: Photo = { id, pic, blob, at, bad: '', strokes: [] };
    this.photos.push(p); this.reel.append(pic); if (this.reel.childElementCount > 7) this.reel.firstElementChild!.remove(); this.solved = false; for (const q of this.photos) q.traced = undefined; this.waitingFrames.push(p); this.reading ??= this.read().finally(() => { this.reading = null; });
    if (this.photos.length >= FULL) { const drop = new Set(this.photos.filter((_, i) => i % 2)); this.photos = this.photos.filter((q) => !drop.has(q)); this.waitingFrames = this.waitingFrames.filter((q) => !drop.has(q)); for (const q of drop) this.ask({ type: 'remove', id: q.id }).catch(() => {}); return true; }
    return false;
  }
  private cutter = new Cutter();
  private helpers: Helper[] = [];
  /** Leave one processor core for the camera and the screen. */
  private hire() {
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2)); while (this.helpers.length < n) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }); let now: { ok: (r: Read) => void; no: (e: Error) => void } | null = null;
      w.onmessage = (e) => { if (e.data.type === 'done') now?.ok(e.data.data); else if (e.data.type === 'fail') now?.no(new Error(e.data.message)); }; w.onerror = () => now?.no(new Error('The scan stopped, probably because the device ran out of memory.'));
      this.helpers.push({ run: (photo) => new Promise((ok, no) => { now = { ok, no }; w.postMessage({ type: 'read', photo, n: 0 }, [photo.data.buffer]); }), end: () => { w.terminate(); now?.no(new Error('ended')); } });
    }
  }
  private dismiss() { for (const w of this.helpers) w.end(); this.helpers = []; }
  private async read() { this.hire(); await Promise.all(this.helpers.map((w) => this.serve(w))); }
  private async serve(w: Helper) {
    for (let p = this.waitingFrames.shift(); p && !this.closed; p = this.waitingFrames.shift()) {
      const px = await ScanScreen.full(p.blob);
      const r = await w.run(px).catch(() => null); if (this.closed) return; if (!r || r.feats.n < 60) { p.bad = 'Blurred or too dark'; continue; }
      const f = r.feats; if (this.photos.includes(p)) await this.ask({ type: 'put', id: p.id, read: r }, [f.x.buffer, f.y.buffer, f.size.buffer, f.desc.buffer, f.bits.buffer]);
    }
  }
  private async readAll() {
    while (this.reading && !this.closed) { const n = this.photos.length, left = Math.min(n, this.waitingFrames.length + this.helpers.length); this.tell('read', 1 - left / Math.max(1, n), `${n - left} of ${n}`); await Promise.race([this.reading, new Promise((r) => setTimeout(r, 200))]); } this.dismiss();
  }
  private static peek(src: HTMLVideoElement, c: HTMLCanvasElement): Peek {
    const f = 96 / Math.max(src.videoWidth, src.videoHeight), w = Math.round(src.videoWidth * f), ht = Math.round(src.videoHeight * f); if (c.width !== w || c.height !== ht) { c.width = w; c.height = ht; }
    const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(src, 0, 0, w, ht); const d = g.getImageData(0, 0, w, ht).data, o = new Float32Array(w * ht); for (let i = 0; i < o.length; i++) o[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; return { w, h: ht, g: o };
  }
  private static grab(src: HTMLVideoElement, c: HTMLCanvasElement) { const f = Math.min(1, FRAME / Math.max(src.videoWidth, src.videoHeight)), w = Math.round(src.videoWidth * f), ht = Math.round(src.videoHeight * f); if (c.width !== w || c.height !== ht) { c.width = w; c.height = ht; } const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, w, ht); }

  /** Go through a video that was filmed earlier. */
  private async watch(file: File) {
    Cutter.fetch(); this.begin(['pick', 'read', ...TRACE]); const url = URL.createObjectURL(file), v = h('video', { muted: true, playsInline: true, preload: 'auto' }), small = h('canvas'), held = h('canvas'), picker = new Picker();
    const soon = (name: string, ms: number) => new Promise<void>((ok, no) => { const t = setTimeout(() => no(new Error('slow')), ms); v.addEventListener(name, () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener('error', () => { clearTimeout(t); no(new Error('unreadable')); }, { once: true }); });
    const to = async (t: number) => { const s = soon('seeked', 8000); v.currentTime = t; await s; };
    try {
      const ready = soon('loadeddata', 15000); v.src = url; v.load(); await ready; if (!v.videoWidth) throw new Error('unreadable');
      // Some recordings only know how long they are after a jump to the end.
      if (!Number.isFinite(v.duration)) await to(1e7).catch(() => {}); const end = Number.isFinite(v.duration) ? v.duration : v.currentTime; if (!(end > 3)) { this.end(); this.draw(); toast('This video is too short. Film at least half a round, about half a minute.', true); return; }
      const step = Math.max(0.1, end / 700);
      for (let t = 0; t < end - 0.05; t += step) { await to(t); if (this.closed) return; const r = picker.look(ScanScreen.peek(v, small), t * 1000); if (r.hold) ScanScreen.grab(v, held); if (r.keep && (await this.frame(held, null))) picker.step *= 2; this.tell('pick', t / end, `${this.photos.length} kept`); }
      await this.store(); await this.readAll();
    } catch (e) { console.warn(e); if (this.closed) return; this.end(); this.draw(); toast('This browser cannot read the video. Record it here instead, or choose an MP4 video (on iPhone: Settings, Camera, Formats, Most Compatible).', true); return; }
    finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
    if (this.closed) return; if (this.good().length >= MIN_FILM) { this.solve(); return; } this.end(); this.draw(); toast('Too few different views in this video. Film at least half a round, slowly.', true);
  }

  /** Record with the live camera, on the whole screen. */
  private async roll() {
    // Motion sensors show which sides are done. iPhones ask for permission first.
    let turn: Spot | null = null; const ask = (globalThis.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> } | undefined)?.requestPermission;
    if (ask) await ask.call(DeviceOrientationEvent).catch(() => '');
    try { this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } }); }
    catch { toast('The camera could not be opened. Allow camera access for this site, or choose a video instead.', true); return; }
    if (this.closed || this.stage !== 'photos') { this.stopCamera(); return; }
    Cutter.fetch(); const mine = this.stream, track = mine.getVideoTracks()[0], video = h('video', { autoplay: true, muted: true, playsInline: true }), say = h('p', { class: 'cam-say', 'aria-live': 'polite' }, 'Point the camera at the object, then press record'), clock = h('span', { class: 'cam-time' }, 'Ready'), small = h('canvas'), held = h('canvas'), picker = new Picker();
    const feel = (e: DeviceOrientationEvent) => { if (e.alpha === null || e.beta === null || e.gamma === null) return; turn = facing(e.alpha, e.beta, e.gamma); }; addEventListener('deviceorientation', feel);
    // The light: Android tells whether it can be switched; iPhones only by trying.
    const can = (track.getCapabilities?.() as { torch?: boolean } | undefined)?.torch || /iP(hone|ad)/.test(navigator.userAgent); let lit = false, on = 0;
    const lamp = h('button', { class: 'cam-btn cam-lamp', 'aria-pressed': 'false', hidden: !can, onclick: async () => {
      try { await track.applyConstraints({ advanced: [{ torch: !lit } as MediaTrackConstraintSet] }); lit = !lit; lamp.setAttribute('aria-pressed', String(lit)); lamp.lastChild!.textContent = lit ? 'Light on' : 'Light off'; }
      catch { toast('This browser does not let the app switch on the light. Turn on a lamp instead.', true); }
    } }, icon('light'), h('span', {}, 'Light off'));
    const rec = h('button', { class: 'shutter', 'aria-label': 'Record', onclick: () => {
      if (on) { this.finish(); return; } on = performance.now(); if (!this.photos.length) this.zero = null; buzz(18); this.fill(); this.camBox.classList.add('on'); rec.setAttribute('aria-label', 'Stop recording'); } });
    const shut = h('button', { class: 'cam-btn cam-close', 'aria-label': 'Close the camera', onclick: () => { if (this.photos.length) this.finish(false); else { this.stopCamera(); this.draw(); } } }, icon('close'));
    // Fill the screen, but show the whole picture when that would hide much of it.
    const fit = () => { const a = video.videoWidth / video.videoHeight, b = innerWidth / innerHeight; video.classList.toggle('whole', Math.max(a / b, b / a) > 1.5); }; video.addEventListener('resize', fit); addEventListener('resize', fit);
    this.tracker(); this.camBox.classList.remove('on'); this.camBox.replaceChildren(video, h('div', { class: 'cam-ui' }, shut, clock, say, this.dialBox, rec, lamp));
    document.body.append(this.camBox); document.documentElement.classList.add('filming'); this.page.inert = true; this.fill(); this.stayAwake(true); rec.focus({ preventScroll: true });
    video.srcObject = mine; await video.play().catch(() => {}); fit();
    let warned = 0, told = ''; const tell = (t: string) => { if (t !== told) { told = t; say.textContent = t; } };
    while (this.stream === mine && !this.closed) {
      await new Promise((r) => setTimeout(r, 90)); if (this.stream !== mine || !video.videoWidth || document.hidden) continue;
      const now = performance.now(), here = turn as Spot | null; if (here) { this.zero ??= here.az; if (!this.sensed) { this.sensed = true; this.tracker(); } }
      const at = here && { az: ((here.az - this.zero! + 540) % 360) - 180, el: here.el }; if (at) this.mark(at); if (!on) continue;
      const r = picker.look(ScanScreen.peek(video, small), now), t = Math.floor((now - on) / 1000); if (r.hold) ScanScreen.grab(video, held); clock.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
      if (r.keep) { if (await this.frame(held, at)) picker.step *= 2; if (this.stream !== mine) break; this.tracker(); if (at) this.mark(at); }
      const slow = r.fast; if (slow || (r.dark && !lit)) warned = now; if (slow) tell('Slower, please'); else if (r.dark && !lit) tell(can ? 'It is dark. Switch on the light.' : 'It is dark. Switch on a lamp.'); else if (now - warned > 1200) tell(this.guide());
      say.classList.toggle('alert', now - warned < 1200);
    }
    removeEventListener('deviceorientation', feel); removeEventListener('resize', fit);
  }
  /** Hide the browser's own bars too, where that is allowed. The camera covers the page either way. */
  private filled = false;
  /** Direction in which the recording began. */
  private zero: number | null = null;
  private fill() { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.then(() => { this.filled = true; if (!this.stream) this.stopCamera(); }).catch(() => {}); }
  private guide(): string {
    const n = this.photos.length, [low, high] = this.covered().map((r) => r.filter(Boolean).length);
    if (!this.sensed) return n < ENOUGH / 2 ? 'Walk slowly around the object' : n < ENOUGH ? 'After one round, go around again with the phone higher' : 'Stop when you have been around twice';
    if (low < SECTORS) return low > SECTORS / 2 && n >= MIN_FILM * 2 ? 'Half is done. Keep going for the back, or stop here.' : 'Round 1: phone halfway up. Keep walking.';
    if (high < SECTORS - 2) return 'Round 2: hold the phone higher and look down on it';
    return 'All sides are covered. You can stop.';
  }
  /** After recording: read what was kept, then go straight on to tracing if there is enough. */
  private async finish(go = true) {
    this.stopCamera(); this.begin(go ? ['read', ...TRACE] : ['read']); await this.store(); await this.readAll(); if (this.closed) return;
    const n = this.good().length; if (go && n >= MIN_FILM) { this.solve(); return; } this.end(); this.draw();
    if (go) toast(n ? 'That was a little short. Record more: at least half a round.' : 'Nothing was recorded.', true);
  }

  // the tracker

  private camBox = h('div', { class: 'cam', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Recording' }); private dialBox = h('div', { class: 'dial' }); private me: SVGElement | null = null;
  private static side(az: number) { return Math.floor((((az + 360 + 180 / SECTORS) % 360) / 360) * SECTORS) % SECTORS; }
  /** Pictures per side, for the lower and the higher round. */
  private covered(): number[][] { const c = [0, 1].map(() => Array<number>(SECTORS).fill(0)); for (const p of this.good()) if (p.at) c[p.at.el < HIGH ? 0 : 1][ScanScreen.side(p.at.az)]++; return c; }
  /**
   * The object from above, with the start at the bottom. Outer ring: first round, inner ring: second round from higher up.
   * Without motion sensors nobody knows where the phone is, so one ring counts the pictures instead.
   */
  private tracker() {
    const make = (tag: string, a: Record<string, string | number>, text = '') => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); if (text) e.textContent = text; return e; };
    const n = this.good().length, c = this.covered(), done = c.map((r) => r.filter(Boolean).length), svg = make('svg', { viewBox: '-100 -100 200 200', role: 'img', 'aria-label': this.sensed ? `First round: ${done[0]} of ${SECTORS} sides. Second round: ${done[1]} of ${SECTORS} sides.` : `${n} pictures of about ${ENOUGH}` });
    this.me = null; svg.append(make('circle', { r: 99, class: 'plate' }));
    if (this.sensed) {
      const at = (r: number, a: number) => `${(r * Math.sin(a)).toFixed(1)} ${(r * Math.cos(a)).toFixed(1)}`;
      [[74, 95], [47, 70]].forEach(([a, b], ring) => { for (let s = 0; s < SECTORS; s++) {
        const u = ((s - 0.45) / SECTORS) * Math.PI * 2, v = ((s + 0.45) / SECTORS) * Math.PI * 2;
        svg.append(make('path', { d: `M${at(a, u)}L${at(b, u)}A${b} ${b} 0 0 0 ${at(b, v)}L${at(a, v)}A${a} ${a} 0 0 1 ${at(a, u)}Z`, class: c[ring][s] ? 'on' : '' }));
      } });
    } else svg.append(make('circle', { r: 82, class: 'track' }), make('circle', { r: 82, class: 'part', pathLength: 100, 'stroke-dasharray': `${Math.min(100, (n / ENOUGH) * 100).toFixed(1)} 100`, transform: 'rotate(-90)' }));
    svg.append(make('text', { y: 7, class: 'n' }, String(n)), make('text', { y: 26, class: 'u' }, n === 1 ? 'picture' : 'pictures'));
    if (this.sensed && this.stream) svg.append((this.me = make('circle', { r: 11, class: 'me' })));
    this.dialBox.replaceChildren(svg);
  }
  /** Show where the phone is now, as seen from above: the higher it is held, the closer to the middle. */
  private mark({ az, el }: Spot) { if (!this.me) return; const a = (az * Math.PI) / 180, r = el < HIGH ? 90 - (Math.max(0, el) / HIGH) * 11 : 65 - Math.min(1, (el - HIGH) / 30) * 13; this.me.style.transform = `translate(${(r * Math.sin(a)).toFixed(1)}px, ${(r * Math.cos(a)).toFixed(1)}px)`; }
  private newest = 0;
  private grid(remove: (p: Photo) => void, open?: (p: Photo) => void): Node {
    const seen = this.newest; this.newest = Math.max(seen, ...this.photos.map((p) => p.id));
    return h('ul', { class: 'shots' }, ...this.photos.filter((p) => p.traced).map((p, i) => {
      const t = h('canvas', { width: 280, height: 210, 'aria-hidden': 'true' }); this.paint(t, p, true);
      const note = p.bad || (p.traced?.doubt ? 'Counts less' : '');
      return h('li', { class: `${note ? 'bad' : ''}${p.id > seen ? ' just' : ''}`, style: `--i:${Math.max(0, p.id - seen - 1)}` }, open && p.traced ? h('button', { class: 'shot', 'aria-label': `Picture ${i + 1}: correct the outline`, onclick: () => open(p) }, t) : t, h('span', {}, note || `Picture ${i + 1}`),
        h('button', { class: 'icon-btn', 'aria-label': `Remove picture ${i + 1}`, disabled: this.busy, onclick: () => remove(p) }, icon('close')));
    }));
  }
  /** Draw a picture with everything outside the outline washed out. `close` zooms in on the object. */
  private paint(c: HTMLCanvasElement, p: Photo, close = false) {
    let s = Math.min(c.width / p.pic.width, c.height / p.pic.height), mx = p.pic.width / 2, my = p.pic.height / 2;
    if (close && p.traced) {
      const { w: tw, h: th, mask } = p.traced, k = p.pic.width / tw; let l = tw, r = 0, t = th, b = 0; for (let i = 0; i < mask.length; i++) if (mask[i]) { const a = i % tw, e = (i / tw) | 0; if (a < l) l = a; if (a > r) r = a; if (e < t) t = e; if (e > b) b = e; }
      if (r > l && b > t) { s = Math.max(s, Math.min(c.width / ((r - l) * k), c.height / ((b - t) * k)) * 0.72); mx = ((l + r) / 2) * k; my = ((t + b) / 2) * k; }
    }
    const g = c.getContext('2d')!, w = p.pic.width * s, H = p.pic.height * s, x = c.width / 2 - mx * s, y = c.height / 2 - my * s;
    g.clearRect(0, 0, c.width, c.height); g.drawImage(p.pic, x, y, w, H); if (!p.traced) return;
    const { w: mw, h: mh, mask } = p.traced, o = h('canvas', { width: mw, height: mh }), og = o.getContext('2d')!, d = og.createImageData(mw, mh);
    for (let i = 0; i < mask.length; i++) {
      const px = i % mw, edge = mask[i] && (px === 0 || !mask[i - 1] || px === mw - 1 || !mask[i + 1] || !mask[i - mw] || !mask[i + mw]);
      if (edge) d.data.set([64, 255, 176, 255], i * 4); else if (!mask[i]) d.data.set([19, 32, 28, 165], i * 4);
    }
    og.putImageData(d, 0, 0); g.drawImage(o, x, y, w, H);
  }

  private static scaled(src: CanvasImageSource, w: number, ht: number, side: number): HTMLCanvasElement {
    const f = Math.min(1, side / Math.max(w, ht)), c = h('canvas', { width: Math.round(w * f), height: Math.round(ht * f) }), g = c.getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height); return c;
  }
  private static pixels(c: HTMLCanvasElement): Pixels { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, data: d.data }; }
  private static async full(blob: Blob): Promise<Pixels> { const b = await createImageBitmap(blob), c = ScanScreen.scaled(b, b.width, b.height, FRAME), px = ScanScreen.pixels(c); b.close(); c.width = 0; return px; }
  /** Give the worker the colours of these pictures. They take 2 MB each, so it only gets them for the pictures it really uses. */
  private async colours(ids: number[]) { for (const id of ids) { const p = this.photos.find((q) => q.id === id); if (!p || this.closed) continue; const photo = await ScanScreen.full(p.blob); await this.ask({ type: 'fill', id, photo }, [photo.data.buffer]); } }
  private remove(p: Photo) {
    this.photos = this.photos.filter((q) => q !== p); this.ask({ type: 'remove', id: p.id });
    // A recording has views to spare: go on without this one.
    this.solved = this.photos.filter((q) => q.traced).length >= 8; if (this.solved) this.draw(); else this.go('photos');
  }

  private stopCamera() {
    this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; this.camBox.remove(); this.camBox.replaceChildren(); this.page.inert = false; document.documentElement.classList.remove('filming');
    if (this.filled && document.fullscreenElement) document.exitFullscreen().catch(() => {}); this.filled = false;
  }

  // ------------------------------------------------------------ 3. check

  private async solve() {
    if (!this.busy) this.begin(TRACE);
    // After the page died a few times over the exact outlines, or before there was a single one, do without them.
    const died = crashes(), had = this.saved ? await getCuts() : []; if (this.closed) return; this.calm = risky();
    try {
      type Found = { lost: number[]; around: number; traced: Traced[] };
      const { ask: want, needs } = await this.ask<{ ask: Ask[]; needs: number[] }>({ type: 'place' }); if (this.closed) return; let r: Found | null = null;
      // Exact outlines first. If that is not possible on this device, tell the object from the table by its colours.
      try {
        if (died > 3 || (died > 1 && !had.length)) throw new Error('This device runs out of memory.');
        const pack = (l: Ask[]) => l.map(({ id, ...aim }) => ({ id, aim, blob: this.photos.find((p) => p.id === id)!.blob })), send = (type: 'check' | 'cut', likes: Cut[]) => [{ type, likes }, likes.map((l) => l.like.buffer)] as const;
        const likes = await this.cutter.cut(pack(want), (f, n) => this.tell('apart', f * 0.85, f < 0 ? 'getting the outline tool' : `${n} ${n === 1 ? 'picture' : 'pictures'} done`), had, (c) => { if (this.saved) void putCut(c); }); if (this.closed) return;
        // Pictures that miss a part are outlined once more before anything is made of them.
        let more = likes; for (const at of [0.85, 0.95]) {
          const odd = await this.ask<Ask[]>(...send('check', more)); if (this.closed) return; more = await this.cutter.again(pack(odd), (f, n) => this.tell('apart', at + (at > 0.9 ? 0.05 : 0.1) * Math.max(0, f), `improving ${Math.min(n + 1, odd.length)} of ${odd.length}`)); if (this.closed) return; if (!more.length) break;
        }
        this.cutter.end(); await this.ask<Ask[]>(...send('check', more)); await this.colours(needs); if (this.closed) return; r = await this.ask<Found>(...send('cut', []));
      } catch (e) { this.cutter.end(); console.warn('Exact outlines are not available:', e); }
      if (this.closed) return; if (!r) { await this.colours(needs); if (this.closed) return; r = await this.ask<Found>({ type: 'solve', again: true }); } if (this.closed) return;
      this.take(r.traced); await this.enlarge(); if (this.closed) return; for (const p of this.photos) if (r.lost.includes(p.id)) p.bad = 'Could not be placed';
      this.calm(); this.solved = true; this.around = r.around; this.end(); this.go('check');
    } catch (e) { this.calm(); this.end(); if (this.closed) return; this.draw(); {
      const d = dialog('This recording did not work', [h('p', {}, (e as Error).message), h('p', {}, 'Your pictures are still here. Record more to add to them, or save them to look into what went wrong. They are only saved on this device.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => this.keep().catch(report) }, 'Save the pictures'), h('button', { class: 'btn primary', onclick: () => d.close() }, 'Back to recording'))]);
    } }
  }
  /** The traced frames of a recording are shown large, so bring back their full size. */
  private async enlarge() { for (const p of this.photos) if (p.traced && p.pic.width < p.traced.w) { const b = await createImageBitmap(p.blob); p.pic = ScanScreen.scaled(b, b.width, b.height, SMALL); b.close(); } }
  /** How many degrees around the object the traced pictures reach. */
  private around = 360;
  private take(list: Traced[]) { for (const t of list) { const p = this.photos.find((q) => q.id === t.id); if (p) p.traced = t; } }
  private check(): Node[] {
    const seen = this.photos.filter((p) => p.traced), odd = seen.filter((p) => p.traced!.doubt).length, many = odd > seen.length / 3, part = Math.round(this.around / 10) * 10;
    return [
      h('h2', {}, 'Check the outlines'),
      h('p', {}, 'The bright area should cover the whole object and nothing else. If it looks right, go on. Otherwise open a picture to correct it with a brush, or remove it.'),
      h('button', { class: 'btn primary wide', disabled: this.busy, onclick: () => this.make() }, 'Make the 3D shape'),
      h('p', { class: 'hint' }, `The app followed the camera through ${this.good().length} pictures and outlined the ${seen.length} that show the most different sides. More would hardly change the shape.`),
      part < 300 && h('div', { class: 'note' }, icon('film'), h('span', {}, `You filmed about ${part}° around it. ${part < 150 ? 'That is little: how deep the object is, and everything behind it, is a guess. Half a round or more gives a much better shape.' : part < 200 ? 'The shape of the back follows from the outlines, but its colours are a guess.' : 'The colours of the side you did not film are a guess.'}`)),
      odd > 0 && h('div', { class: many ? 'warn' : 'note' }, icon(many ? 'warn' : 'check'), h('span', {}, many ? `${odd} of ${seen.length} outlines differ from the others, so parts of the object may be missing. Correct them with the brush, or record again with more light and more free space around the object.` : `${odd} ${odd === 1 ? 'outline differs' : 'outlines differ'} from the others and ${odd === 1 ? 'counts' : 'count'} less in the shape. You do not have to do anything.`)),
      slider({ label: 'How much counts as object', min: 5, max: 95, step: 5, value: this.level, show: (v) => (v < 40 ? 'Less' : v > 60 ? 'More' : 'Normal'), change: async (v) => {
        this.level = v; this.body.classList.add('waiting'); const r = await this.ask<{ traced: Traced[] }>({ type: 'level', level: v }).catch((e: Error) => { toast(e.message, true); return null; });
        this.body.classList.remove('waiting'); if (r && this.stage === 'check') { this.take(r.traced); this.draw(); }
      } }),
      this.grid((p) => this.remove(p), (p) => this.edit(p)),
    ].filter((n): n is HTMLElement => !!n);
  }
  private edit(p: Photo) {
    const c = h('canvas', { class: 'editor', width: p.pic.width, height: p.pic.height, 'aria-label': 'Picture with outline. Drag to paint.' }); let add = true, r = 22, cur: Stroke[] = [], lastPt: [number, number] | null = null; const undo: number[] = [];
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
      h('button', { class: 'btn', onclick: () => { d.close(); this.remove(p); } }, 'Remove picture')), slider({ label: 'Brush size', min: 4, max: 80, value: r, show: (v) => `${v}`, input: (v) => { r = v; } }),
    h('button', { class: 'btn primary', onclick: () => d.close() }, 'Done')], true);
    d.el.addEventListener('close', () => { if (this.stage === 'check' && !this.closed) this.draw(); });
  }
  private async make() {
    this.begin(['carve', 'colour']);
    try { const m = await this.ask<SoupMesh>({ type: 'shape' }); if (this.closed) return; this.close(); this.done(m); }
    catch (e) { this.end(); if (this.closed) return; this.draw(); toast((e as Error).message, true); }
  }
}
