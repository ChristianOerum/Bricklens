import { COLORS } from '../catalog/colors.ts';
import { GROUPS, PARTS, PRESETS } from '../catalog/parts.ts';
import { availabilityKnown, isMade, setAvailability } from '../catalog/availability.ts';
import { bounds, type VoxelOptions } from '../engine/voxelize.ts';
import type { CellGrid, PackResult, PackSettings, SoupMesh } from '../engine/types.ts';
import { colorDiff } from '../engine/colorMatch.ts';
import { lib, Missing } from '../lib.ts';
import { ACCEPT, loadModel } from '../import/load.ts';
import { noCleanUp, rotation, type CleanUp } from '../import/clean.ts';
import { SAMPLES } from '../import/samples.ts';
import { countParts, makeSteps, type Step } from '../instructions/steps.ts';
import { brickLinkXml, download, fileName, ldraw, openProject, partsCsv, saveProject, type Project } from '../export/files.ts';
import { drawMap, lum } from '../view/map.ts';
import { Thumbs, Viewer, stepBox } from '../view/viewer.ts';
import { dialog, fillRange, h, icon, slider, slideTo, toast, toggle } from './dom.ts';
import { keepFresh, neverStarted, report, useUpdate } from './fresh.ts';
import { hero } from './hero.ts';
import { buzz, celebrate, countTo } from './motion.ts';
import { crashes, dropScan, getLast, getScan, putLast, type SavedPhoto } from './store.ts';

type Tab = 'object' | 'bricks' | 'build' | 'save';

export class App {
  private root = document.getElementById('app')!;
  private worker: Worker | null = null;
  private viewer!: Viewer; private stopHero: (() => void) | null = null; private thumbs = new Thumbs();
  private name = 'Model'; private mesh: SoupMesh | null = null; private grid: CellGrid | null = null;
  private clean: CleanUp = noCleanUp();
  private voxel: VoxelOptions = { size: 32, keepThin: true, brightness: 1, saturation: 1 };
  private settings: PackSettings = {
    parts: PARTS.map((_, i) => i), colors: COLORS.flatMap((c, i) => (c.on ? [i] : [])), smoothing: 0.4, maxColors: 0, hollow: 'auto', dropLoose: true, seed: 1,
  };
  private result: PackResult | null = null; private swaps = new Map<number, number>(); private colors = new Int16Array(0);
  private perStep = 16; private steps: Step[] = []; private stepOf = new Int32Array(0); private step = 0;
  private tab: Tab = 'object'; private view: 'model' | 'bricks' = 'bricks'; private marked: Set<number> | null = null;
  private job = 0; private timer = 0; private saveTimer = 0; private busy = false; private framed = false;
  private el!: { stage: HTMLElement; panel: HTMLElement; tabs: HTMLElement; bar: HTMLElement; barLabel: HTMLElement; seg: HTMLElement; sum: HTMLElement; note: HTMLElement };

  async start() {
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.saveNow(); });
    try {
      const r = await fetch('./availability.json');
      if (r.ok && r.headers.get('content-type')?.includes('json')) this.made = await r.json();
    } catch { /* optional file */ }
    setAvailability(this.made);
    this.home(); keepFresh();
  }
  private made: Record<string, number[]> | null = null;

  // ------------------------------------------------------------ start page

  async home() {
    const saved = this.saveNow(); this.leave(); this.worker?.terminate(); this.worker = null; this.job++; clearTimeout(this.timer);
    const pick = h('input', { type: 'file', accept: `${ACCEPT},.bricks`, multiple: true, hidden: true, onchange: () => { if (pick.files?.length) this.openFiles([...pick.files]); pick.value = ''; } });
    const way = (cls: string, ic: string, name: string, note: string, act: () => void) => h('button', { class: `way ${cls}`, onclick: act }, icon(ic), h('strong', {}, name), h('span', {}, note));
    const scene = h('canvas', { role: 'img', 'aria-label': 'A toy lighthouse that builds itself out of bricks' }), show = h('div', { class: 'show' }, scene);
    const resume = h('div', { class: 'resume' });
    const page = h('main', { class: 'start' },
      h('div', { class: 'hero' }, h('div', { class: 'copy' },
        h('p', { class: 'brand' }, h('img', { src: './icon.svg', alt: '', width: 34, height: 34 }), 'Bricklens'),
        h('h1', {}, 'Turn any object into a brick build'),
        h('p', { class: 'lead' }, 'Open a 3D model or scan something with your camera. You get a brick version in matching colours, a parts list and layer-by-layer instructions.'),
        h('div', { class: 'ways' }, way('main', 'open', 'Open a 3D model', 'GLB, OBJ, STL, PLY, 3MF or a saved project', () => pick.click()),
          way('', 'film', 'Scan with video', 'Film it with your phone, or choose a video', () => this.scan())),
        resume), show),
      h('section', { class: 'samples' }, h('h2', {}, 'Or try an example'),
        h('div', { class: 'sample-row' }, ...SAMPLES.map((s) => h('button', { class: 'sample', onclick: (e: Event) => this.example(s, e.currentTarget as HTMLElement) }, h('img', { src: `./samples/${s.id}.webp`, alt: '', width: 440, height: 360 }), h('span', {}, s.name, icon('right')))))),
      h('footer', {}, h('p', { class: 'safe' }, icon('lock'), 'Your models and photos stay on this device. Nothing is uploaded.'),
        h('p', {}, 'LEGO® is a trademark of the LEGO Group of companies, which does not sponsor, authorize or endorse this site.')), pick);
    const over = (on: boolean) => (e: DragEvent) => { e.preventDefault(); page.classList.toggle('over', on); };
    page.addEventListener('dragover', over(true)); page.addEventListener('dragleave', over(false));
    page.addEventListener('drop', (e) => { over(false)(e); const f = [...(e.dataTransfer?.files ?? [])]; if (f.length) this.openFiles(f); });
    this.root.replaceChildren(page); this.tint(getComputedStyle(document.documentElement).getPropertyValue('--hero').trim());
    const toy = SAMPLES.find((s) => s.id === 'lighthouse')!;
    this.stopHero = hero(scene, toy.id, { size: toy.size, keepThin: true, brightness: 1, saturation: 1 }, { ...this.settings, parts: PARTS.map((_, i) => i), colors: COLORS.flatMap((c, i) => (c.on ? [i] : [])) }, () => show.replaceChildren(h('img', { src: './samples/lighthouse.webp', alt: '', width: 440, height: 360 })));
    await saved; useUpdate(); const last = await getLast(), film = await getScan();
    if (film?.length && resume.isConnected) {
      resume.append(h('button', { class: 'resume-btn', onclick: () => this.scan(film) }, h('span', {}, 'Continue your scan'), h('strong', {}, `${film.length} pictures`), icon('right')));
      if (crashes() && !this.told) { this.told = true; const d = dialog('Your scan is safe', [h('p', {}, `The page restarted while it was working, most likely because the phone ran out of memory. Your ${film.length} pictures are saved, and so is every outline that was finished. The scan can go on from there.`), h('p', {}, 'It helps to close other apps and tabs first.'), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => d.close() }, 'Not now'), h('button', { class: 'btn primary', onclick: () => { d.close(); this.scan(film); } }, 'Continue the scan'))]); }
    }
    if (last && resume.isConnected) resume.append(h('button', { class: 'resume-btn', onclick: () => { try { this.useProject(openProject(last.data)); } catch (e) { toast((e as Error).message, true); } } }, h('span', {}, 'Continue where you left off'), h('strong', {}, last.name), h('small', {}, `${last.parts} parts`), icon('right')));
  }

  /** Before another screen: stop the 3D view of this one. */
  private leave() { this.stopHero?.(); this.stopHero = null; this.viewer?.dispose(); }
  private tint(color: string) { document.querySelector('meta[name=theme-color]')?.setAttribute('content', color); }

  async openFiles(files: File[]) {
    const wait = dialog('Opening', [h('p', {}, `Reading ${files[0].name}…`), h('div', { class: 'spin' })]);
    try {
      const p = files.find((f) => /\.bricks$/i.test(f.name));
      if (p) { this.useProject(openProject(new Uint8Array(await p.arrayBuffer()))); return; }
      const m = await loadModel(files);
      this.use(m.mesh, m.name, m.zUp);
    } catch (e) { report(e); } finally { wait.close(); }
  }
  /** Until the build made from a scan is saved, the recording is kept. */
  private scanned = false; private told = false;
  private async scan(film?: SavedPhoto[]) {
    let ScanScreen; try { ({ ScanScreen } = await lib(() => import('../scan/screen.ts'))); } catch (e) { report(e); return; }
    this.leave(); this.tint('#f1f4f3'); new ScanScreen(this.root, () => this.home(), (mesh) => { this.use(mesh, 'Scan', false, 32); this.scanned = true; }, (files) => this.openFiles(files), film);
  }

  private example(s: (typeof SAMPLES)[number], tile: HTMLElement) {
    if (document.querySelector('.sample.busy')) return;
    tile.classList.add('busy');
    const w = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' }), end = () => { w.terminate(); tile.classList.remove('busy'); };
    w.onmessage = (e) => { end(); if (tile.isConnected) this.use(e.data.mesh, s.name, false, s.size); };
    w.onerror = (e) => { end(); report(neverStarted(e) ? new Missing() : e, 'This example could not be opened. Try again.'); };
    w.postMessage({ type: 'sample', id: s.id });
  }

  use(mesh: SoupMesh, name: string, zUp: boolean, size = 32) {
    this.mesh = mesh; this.grid = null; this.name = name; this.clean = noCleanUp(); this.voxel.size = size;
    if (zUp) this.clean.turns = ['x', 'x', 'x'];
    this.reset(); this.workspace('object', 'model');
    this.worker!.postMessage({ type: 'mesh', mesh });
    this.viewer.showMesh(mesh); this.viewer.aim(this.clean, true); this.rebuild(0);
  }
  private useProject(p: Project) {
    this.mesh = null; this.grid = p.grid; this.name = p.name; this.settings = p.settings; this.perStep = p.perStep;
    this.reset(); this.workspace('bricks', 'bricks');
    this.worker!.postMessage({ type: 'grid', grid: p.grid }); this.setResult(p.result); this.step = Math.min(p.stepDone, this.steps.length - 1); this.panel();
  }
  private reset() { this.saveNow(); this.scanned = false; this.result = null; this.swaps.clear(); this.step = 0; this.marked = null; this.framed = false; }

  // ------------------------------------------------------------ workspace

  private workspace(tab: Tab, view: 'model' | 'bricks') {
    this.tab = tab; this.view = view; this.leave(); this.tint('#f1f4f3'); this.unseen = true; this.count = 0; this.shown = '';
    this.worker?.terminate();
    this.worker = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.fromWorker(e.data);
    this.worker.onerror = (e) => { this.progress(null); report(neverStarted(e) ? new Missing() : e, 'Building stopped, probably because the device ran out of memory. Try a smaller size.'); };
    if (this.made) this.worker.postMessage({ type: 'made', data: this.made });
    const canvas = h('canvas', { 'aria-label': '3D view. Drag to turn, pinch or scroll to zoom.' });
    const title = h('input', { class: 'title', value: this.name, 'aria-label': 'Project name', maxLength: 60, onchange: () => { this.name = title.value.trim() || 'Model'; this.autosave(); } });
    const bar = h('div', { class: 'bar', hidden: true }, h('i')), barLabel = h('span'), seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'What to show' });
    const sum = h('div', { class: 'sum' }), note = h('div', { class: 'stage-note' });
    const stage = h('div', { class: 'stage' }, h('div', { class: 'view' }, canvas), seg, note, h('div', { class: 'working', 'aria-live': 'polite' }, bar, barLabel));
    const tabs = h('nav', { class: 'tabs', 'aria-label': 'Steps' }), panel = h('div', { class: 'panel' });
    this.root.replaceChildren(h('div', { class: 'work' },
      h('header', { class: 'top' }, h('button', { class: 'icon-btn', 'aria-label': 'Start page', onclick: () => this.home() }, icon('home')), title, sum), stage, h('aside', { class: 'side' }, tabs, panel)));
    this.el = { stage, panel, tabs, bar, barLabel, seg, sum, note };
    this.viewer = new Viewer(canvas);
    document.onkeydown = (e) => {
      if (this.tab !== 'build' || !this.result || (e.target as HTMLElement).matches('input, select, dialog *')) return;
      if (e.key === 'ArrowRight') this.goto(this.step + 1); if (e.key === 'ArrowLeft') this.goto(this.step - 1);
    };
    this.drawTabs(); this.panel(); this.enter(1); this.drawSeg();
  }
  /** The panel's new contents slide in from the side of the tab that was pressed. */
  private enter(dir: number) {
    const p = this.el.panel; p.style.setProperty('--dir', String(dir)); p.classList.add('in'); clearTimeout(this.enterTimer); this.enterTimer = window.setTimeout(() => p.classList.remove('in'), 700);
  }
  private enterTimer = 0; private unseen = true; private count = 0;
  private drawTabs() {
    const names: [Tab, string, string][] = [['object', 'Object', 'cube'], ['bricks', 'Bricks', 'brick'], ['build', 'Build', 'layers'], ['save', 'Save', 'down']];
    slideTo(this.el.tabs, 'tabs', names.findIndex(([id]) => id === this.tab), 4);
    this.el.tabs.replaceChildren(...names.map(([id, label, ic]) => h('button', { 'aria-current': this.tab === id ? 'page' : undefined, disabled: !this.result && id !== 'object' && id !== 'bricks', onclick: () => this.go(id) }, icon(ic), label)));
  }
  private go(t: Tab) {
    const order: Tab[] = ['object', 'bricks', 'build', 'save'], dir = Math.sign(order.indexOf(t) - order.indexOf(this.tab));
    if (t !== 'build' && this.tab === 'build') { this.framed = false; this.following = false; }
    this.tab = t; this.marked = null; this.drawTabs();
    this.setView(t === 'object' && this.mesh ? this.view : 'bricks'); this.panel(); this.el.panel.scrollTop = 0; if (dir) this.enter(dir);
  }
  private setView(v: 'model' | 'bricks') {
    if (v === 'model' && !this.mesh) v = 'bricks';
    const swap = v !== this.view || (v === 'model') !== (this.shown === 'model');
    this.view = v; this.drawSeg();
    if (v === 'model') { if (this.shown !== 'model') { this.viewer.showMesh(this.mesh!); this.viewer.aim(this.clean, true); } this.shown = 'model'; } else this.show(swap);
  }
  private shown: 'model' | 'bricks' | '' = '';
  private drawSeg() {
    const b = (v: 'model' | 'bricks', t: string) => h('button', { 'aria-pressed': String(this.view === v), onclick: () => this.setView(v) }, t);
    this.el.seg.hidden = !this.mesh || this.tab === 'build';
    slideTo(this.el.seg, 'view', this.view === 'model' ? 0 : 1, 2);
    this.el.seg.replaceChildren(b('model', 'Original'), b('bricks', 'Bricks'));
  }
  private show(reframe = false) {
    if (!this.result) return;
    if (this.view !== 'bricks') return;
    this.shown = 'bricks';
    const build = this.tab === 'build';
    if (this.unseen && !build && !this.marked) { this.unseen = false; this.framed = true; this.viewer.reveal({ result: this.result, colors: this.colors }); return; }
    this.unseen = false;
    this.viewer.showBricks({ result: this.result, colors: this.colors, ...(build && { stepOf: this.stepOf, step: this.step, below: new Set(this.steps[this.step].under) }), ...(this.marked && !build && { marked: this.marked }) }, reframe || !this.framed);
    this.framed = true;
  }

  // ------------------------------------------------------------ building

  private rebuild(delay = 350) {
    clearTimeout(this.timer);
    if (!this.settings.colors.length || !this.settings.parts.some((i) => ['brick', 'plate', 'bigplate', 'tall'].includes(PARTS[i].group))) {
      this.progress(null); this.el.note.replaceChildren(h('p', { class: 'warn' }, icon('warn'), this.settings.colors.length ? 'Switch on at least one brick or plate.' : 'Switch on at least one colour.')); return;
    }
    this.timer = window.setTimeout(() => { this.progress(0, 'Starting'); this.worker!.postMessage({ type: 'build', id: ++this.job, clean: this.clean, voxel: this.voxel, settings: this.settings }); }, delay);
  }
  private progress(f: number | null, label = '') {
    this.busy = f !== null; this.el.bar.hidden = !this.busy; this.el.barLabel.textContent = this.busy ? label : '';
    if (f !== null) (this.el.bar.firstElementChild as HTMLElement).style.width = `${Math.round(f * 100)}%`;
  }
  private fromWorker(m: { type: string; id: number; f: number; label: string; message: string; result: PackResult; grid: CellGrid }) {
    if (m.id !== this.job) return;
    if (m.type === 'progress') this.progress(m.f, m.label);
    else if (m.type === 'error') { this.progress(null); toast(m.message, true); }
    else { this.progress(null); this.grid = m.grid; this.framed &&= !!this.result && this.result.W === m.result.W && this.result.H === m.result.H && this.result.D === m.result.D; this.step = 0; const first = !this.result; this.setResult(m.result);
      // The first time, let the model turn into bricks by itself.
      if (first && this.view === 'model' && this.tab === 'object') this.setView('bricks'); if (this.tab !== 'object') this.panel(); }
  }
  private setResult(r: PackResult) {
    this.result = r; this.marked = null; this.recolor(); this.resteps(); this.drawTabs(); this.summary(); this.show(); this.autosave();
  }
  private recolor() { this.colors = Int16Array.from(this.result!.parts, (p) => this.swaps.get(p.color) ?? p.color); }
  private resteps() {
    this.steps = makeSteps(this.result!, this.perStep); this.stepOf = new Int32Array(this.result!.parts.length);
    this.steps.forEach((s, k) => { for (const i of s.parts) this.stepOf[i] = k; }); this.step = Math.min(this.step, this.steps.length - 1);
  }
  /** The result with the user's colour swaps applied. */
  private final(): PackResult { return { ...this.result!, parts: this.result!.parts.map((p, i) => ({ ...p, color: this.colors[i] })) }; }
  private autosave() {
    if (!this.result || !this.grid) return;
    clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => this.saveNow(), 1200);
  }
  /** Write a waiting save at once, for example before another model is opened. */
  private async saveNow() {
    if (!this.saveTimer) return; clearTimeout(this.saveTimer); this.saveTimer = 0;
    if (this.result && this.grid) { const scanned = this.scanned; if ((await putLast({ name: this.name, parts: this.result.parts.length, data: this.project() })) && scanned) { this.scanned = false; await dropScan(); } }
  }
  private project() { return saveProject({ name: this.name, settings: this.settings, perStep: this.perStep, stepDone: this.step, result: this.final(), grid: this.grid! }); }

  private summary() {
    const r = this.result!, cm = (v: number) => v.toFixed(1).replace(/\.0$/, '');
    const n = h('b'); countTo(n, this.count, r.parts.length); this.count = r.parts.length;
    this.el.sum.replaceChildren(h('span', { class: 'num' }, n, ' parts'), h('span', { class: 'cm' }, `${cm(r.W * 0.8)} × ${cm(r.D * 0.8)} × ${cm(r.H * 0.32)} cm`));
    const list: HTMLElement[] = [];
    const point = (parts: number[]) => h('button', { onclick: () => { this.marked = this.marked ? null : new Set(parts); if (this.tab === 'build') this.go('bricks'); this.view = 'bricks'; this.drawSeg(); this.show(); } }, 'Show');
    const names = r.suggestions.map((id) => PARTS.find((p) => p.id === id)!.name);
    const enable = names.length ? h('button', { onclick: () => { const add = r.suggestions.map((id) => PARTS.findIndex((p) => p.id === id)); this.settings = { ...this.settings, parts: [...new Set([...this.settings.parts, ...add])] }; this.rebuild(0); this.panel(); } }, `Switch on ${names[0]}`) : null;
    if (r.gaps.length) list.push(h('p', { class: 'warn' }, icon('warn'), h('span', {}, `${r.gaps.length} small ${r.gaps.length === 1 ? 'spot' : 'spots'} could not be filled with these bricks.`), enable));
    if (r.pieces > 1) { const loose = [...r.parts.keys()].filter((i) => r.piece[i] > 0); list.push(h('p', { class: 'warn' }, icon('warn'), h('span', {}, `This build comes out as ${r.pieces} separate pieces.`), point(loose), !r.gaps.length && enable)); }
    if (r.weak.length) list.push(h('p', { class: 'warn' }, icon('warn'), h('span', {}, 'Some thin joints carry a lot of weight and may snap.'), point(r.weak)));
    if (r.tips) list.push(h('p', { class: 'warn' }, icon('warn'), h('span', {}, 'It may tip over. Add a baseplate, or turn it.')));
    this.el.note.replaceChildren(...list);
  }

  // ------------------------------------------------------------ panels

  private panel() {
    const p = this.el.panel; p.classList.toggle('build', this.tab === 'build');
    p.replaceChildren(...(this.tab === 'object' ? this.objectPanel() : this.tab === 'bricks' ? this.bricksPanel() : this.tab === 'build' ? this.buildPanel() : this.savePanel()));
    if (this.tab === 'build') this.drawStep();
  }

  private objectPanel(): Node[] {
    if (!this.mesh) return [h('h2', {}, 'Object'), h('p', { class: 'hint' }, 'This is a saved project. You can still change bricks and colours. To change the size or rotation, open the original 3D model again.')];
    const edit = (reframe = false) => { this.view = 'model'; this.drawSeg(); if (this.shown !== 'model') this.setView('model'); this.viewer.aim(this.clean, reframe); };
    const real = (size: number) => {
      const m = rotation(this.clean), { lo, hi } = bounds(this.mesh!.pos), P = this.mesh!.pos; void lo; void hi;
      const a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9], jump = Math.max(1, Math.floor(P.length / 90000)) * 3;
      for (let i = 0; i < P.length; i += jump) for (let k = 0; k < 3; k++) { const v = m[k * 3] * P[i] + m[k * 3 + 1] * P[i + 1] + m[k * 3 + 2] * P[i + 2]; a[k] = Math.min(a[k], v); b[k] = Math.max(b[k], v); }
      const d = b.map((v, k) => (v - a[k]) * (this.clean.crop[k][1] - this.clean.crop[k][0])), s = size / Math.max(...d);
      return d.map((v) => Math.round(v * s * 0.8));
    };
    const cmNote = h('p', { class: 'hint' }), setNote = (v: number) => { const [w, y, d] = real(v); cmNote.textContent = `About ${w} × ${d} cm and ${y} cm tall. Bigger means more detail and more parts.`; };
    setNote(this.voxel.size);
    const turnBtn = (ax: 'x' | 'y' | 'z', label: string) => h('button', { class: 'btn', onclick: () => { this.clean = { ...this.clean, turns: [...this.clean.turns, ax], crop: noCleanUp().crop }; edit(true); this.panel(); this.rebuild(); } }, icon('turn'), label);
    const cropRow = (label: string, ax: number, end: 0 | 1) => slider({
      label, min: 0, max: 95, value: Math.round((end ? 1 - this.clean.crop[ax][1] : this.clean.crop[ax][0]) * 100), show: (v) => `${v}%`,
      input: (v) => { const c = this.clean.crop.map((q) => [...q] as [number, number]); c[ax][end] = end ? Math.max(c[ax][0] + 0.05, 1 - v / 100) : Math.min(c[ax][1] - 0.05, v / 100); this.clean = { ...this.clean, crop: c }; edit(); },
      change: () => { setNote(this.voxel.size); edit(true); this.rebuild(); } });
    const tilt = (label: string, k: 'tiltX' | 'tiltZ') => slider({ label, min: -45, max: 45, value: this.clean[k], show: (v) => `${v}°`, input: (v) => { this.clean = { ...this.clean, [k]: v }; edit(); }, change: () => { edit(true); this.rebuild(); } });
    const pct = (v: number) => `${v}%`;
    return [
      h('h2', {}, 'Size'),
      slider({ label: 'Longest side', min: 8, max: 96, value: this.voxel.size, show: (v) => `${v} studs`, input: setNote, change: (v) => { this.voxel = { ...this.voxel, size: v }; this.setView('bricks'); this.rebuild(0); } }), cmNote,
      h('h2', {}, 'Position'),
      h('div', { class: 'row' }, turnBtn('x', 'Tip over'), turnBtn('z', 'Roll'), turnBtn('y', 'Spin')),
      cropRow('Cut off the bottom', 1, 0),
      h('p', { class: 'hint' }, 'Useful for scans: raise it until the table or floor is gone.'),
      toggle('Keep only the main object', this.clean.mainOnly, (v) => { this.clean = { ...this.clean, mainOnly: v }; this.setView('bricks'); this.rebuild(0); }, 'Removes loose bits around a scan'),
      h('details', {}, h('summary', {}, 'More trimming and tilting'), cropRow('Cut off the top', 1, 1), cropRow('Cut off the left', 0, 0), cropRow('Cut off the right', 0, 1), cropRow('Cut off the back', 2, 0), cropRow('Cut off the front', 2, 1), tilt('Tilt forward or back', 'tiltX'), tilt('Tilt sideways', 'tiltZ')),
      h('h2', {}, 'Colour'),
      slider({ label: 'Brightness', min: 50, max: 180, value: this.voxel.brightness * 100, show: pct, change: (v) => { this.voxel = { ...this.voxel, brightness: v / 100 }; this.setView('bricks'); this.rebuild(0); } }),
      slider({ label: 'Colour strength', min: 0, max: 200, value: this.voxel.saturation * 100, show: pct, change: (v) => { this.voxel = { ...this.voxel, saturation: v / 100 }; this.setView('bricks'); this.rebuild(0); } }),
      h('button', { class: 'btn primary wide', onclick: () => this.go('bricks') }, 'Choose bricks', icon('right')),
    ];
  }

  private openGroups = new Set<string>();
  /** What was just switched on or off, so only that one moves when the panel is drawn again. */
  private just = '';
  private bricksPanel(): Node[] {
    const s = this.settings, on = new Set(s.parts), just = this.just; this.just = '';
    const pressed = (key: string, act: () => void) => () => { this.just = key; act(); }, mark = (key: string) => (key === just ? ' just' : '');
    const set = (parts: Iterable<number>) => { this.settings = { ...this.settings, parts: [...parts].sort((a, b) => a - b) }; this.rebuild(); const y = this.el.panel.scrollTop; this.panel(); this.el.panel.scrollTop = y; };
    let chosen = -1;
    const preset = PRESETS.map((p, at) => { const ids = PARTS.flatMap((q, i) => (p.test(q) ? [i] : [])), is = ids.length === on.size && ids.every((i) => on.has(i)); if (is) chosen = at; return h('button', { 'aria-pressed': String(is), onclick: () => set(ids) }, p.name); });
    const presets = h('div', { class: 'seg wide', role: 'group', 'aria-label': 'Brick sets' }, ...preset); slideTo(presets, 'presets', chosen, preset.length);
    const groups = GROUPS.map((g) => {
      const ids = PARTS.flatMap((p, i) => (p.group === g.id ? [i] : [])), n = ids.filter((i) => on.has(i)).length;
      const box = h('input', { type: 'checkbox', checked: n > 0, 'aria-label': g.name, onchange: pressed(`g${g.id}`, () => set(box.checked ? [...on, ...ids] : [...on].filter((i) => !ids.includes(i)))) });
      box.indeterminate = n > 0 && n < ids.length;
      const grid = h('div', { class: 'parts' }), fill = () => { if (!grid.childElementCount) grid.append(...ids.map((i) => h('button', { class: `part${mark(`p${i}`)}`, 'aria-pressed': String(on.has(i)), title: `${PARTS[i].name} (${PARTS[i].id})`, onclick: pressed(`p${i}`, () => set(on.has(i) ? [...on].filter((k) => k !== i) : [...on, i])) }, h('img', { src: this.thumbs.get(i, '#4FA892'), alt: '', width: 56, height: 56 }), h('span', {}, PARTS[i].name)))); };
      const d = h('details', { class: 'group', open: this.openGroups.has(g.id), ontoggle: () => { if (d.open) { this.openGroups.add(g.id); fill(); } else this.openGroups.delete(g.id); } },
        h('summary', {}, h('label', { class: `check${mark(`g${g.id}`)}`, onclick: (e: Event) => e.stopPropagation() }, box, h('i')), h('span', { class: 'gname' }, g.name, h('small', {}, g.note)), h('span', { class: 'count' }, `${n}/${ids.length}`)), grid);
      if (d.open) fill();
      return d;
    });
    const used = new Map<number, number>(); if (this.result) for (const c of this.colors) used.set(c, (used.get(c) ?? 0) + 1);
    const cset = new Set(s.colors);
    const setColors = (c: Iterable<number>) => { this.settings = { ...this.settings, colors: [...c].sort((a, b) => a - b) }; this.swaps.clear(); this.rebuild(); const y = this.el.panel.scrollTop; this.panel(); this.el.panel.scrollTop = y; };
    const swatches = h('div', { class: 'swatches' }, ...COLORS.map((c, i) => h('button', { class: `sw${lum(c.hex) < 0.45 ? ' dark' : ''}${mark(`c${i}`)}`, style: `--c:${c.hex}`, 'aria-pressed': String(cset.has(i)), 'aria-label': c.name, title: c.name, onclick: pressed(`c${i}`, () => setColors(cset.has(i) ? [...cset].filter((k) => k !== i) : [...cset, i])) }, cset.has(i) ? icon('check') : icon('close'))));
    const inUse = [...used].sort((a, b) => b[1] - a[1]).map(([c, n]) => h('li', {}, h('i', { class: 'dot', style: `background:${COLORS[c].hex}` }), h('span', {}, COLORS[c].name), h('small', {}, `${n}`), h('button', { class: 'link', onclick: () => this.swapDialog(c) }, 'Swap')));
    return [
      h('h2', {}, 'Bricks'), presets, ...groups,
      h('h2', {}, 'Colours'), swatches,
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => setColors(COLORS.keys()) }, 'All on'), h('button', { class: 'btn', onclick: () => setColors(COLORS.flatMap((c, i) => (c.on ? [i] : []))) }, 'Usual colours'), h('button', { class: 'btn', onclick: () => setColors([0, 1, 2, 3]) }, 'Greys only')),
      slider({ label: 'Most colours to use', min: 0, max: 20, value: s.maxColors, show: (v) => (v ? String(v) : 'No limit'), change: (v) => { this.settings = { ...this.settings, maxColors: v }; this.rebuild(0); } }),
      slider({ label: 'Clean up stray colours', min: 0, max: 100, value: s.smoothing * 100, show: (v) => (v ? `${v}%` : 'Off'), change: (v) => { this.settings = { ...this.settings, smoothing: v / 100 }; this.rebuild(0); } }),
      inUse.length ? h('details', { class: 'plain' }, h('summary', {}, `${inUse.length} colours in this build`), h('ul', { class: 'used' }, ...inUse)) : h('span'),
      h('h2', {}, 'Inside'),
      toggle('Leave big models hollow', s.hollow !== 'off', (v) => { this.settings = { ...this.settings, hollow: v ? 'auto' : 'off' }; this.rebuild(0); }, 'Saves parts. Pillars inside hold it up'),
      toggle('Remove floating crumbs', s.dropLoose, (v) => { this.settings = { ...this.settings, dropLoose: v }; this.rebuild(0); }, this.result?.dropped ? `${this.result.dropped} loose ${this.result.dropped === 1 ? 'part' : 'parts'} left out of this build` : 'Tiny bits that cannot be attached'),
      h('button', { class: 'btn primary wide', disabled: !this.result, onclick: () => this.go('build') }, 'Start building', icon('right')),
    ];
  }
  private swapDialog(from: number) {
    const near = COLORS.map((_, i) => i).filter((i) => i !== from).sort((a, b) => colorDiff(from, a) - colorDiff(from, b));
    const d = dialog(`Swap ${COLORS[from].name}`, [h('p', { class: 'hint' }, 'Closest colours first. This changes every part in this colour.'), h('div', { class: 'swap' }, ...near.map((i) => h('button', { onclick: () => {
      for (const p of this.result!.parts) { const now = this.swaps.get(p.color) ?? p.color; if (now === from) this.swaps.set(p.color, i); }
      this.recolor(); this.show(); this.autosave(); d.close(); const y = this.el.panel.scrollTop; this.panel(); this.el.panel.scrollTop = y;
    } }, h('i', { class: 'dot', style: `background:${COLORS[i].hex}` }), COLORS[i].name)))]);
  }

  private stepUi: { label: HTMLElement; sub: HTMLElement; range: HTMLInputElement; list: HTMLElement; map: HTMLCanvasElement; under: HTMLElement; prev: HTMLButtonElement; next: HTMLButtonElement } | null = null;
  private buildPanel(): Node[] {
    if (!this.result) return [h('p', { class: 'hint' }, 'Building…')];
    const label = h('strong'), sub = h('span'), list = h('ul', { class: 'need' }), map = h('canvas', { class: 'map', 'aria-label': 'Plan of this step from above' }), under = h('p', { class: 'warn under' });
    const range = h('input', { type: 'range', min: '0', 'aria-label': 'Step', oninput: () => this.goto(+range.value, false) });
    const prev = h('button', { class: 'btn big', 'aria-label': 'Previous step', onclick: () => this.goto(this.step - 1) }, icon('left')), next = h('button', { class: 'btn primary big', onclick: () => this.goto(this.step + 1) }, 'Next', icon('right'));
    this.stepUi = { label, sub, range, list, map, under, prev, next };
    return [
      h('div', { class: 'step-nav' }, prev, h('div', { class: 'where' }, label, sub, range), next),
      h('section', {}, h('h2', {}, 'You need'), list), under,
      h('section', {}, h('h2', {}, 'Where they go'), h('p', { class: 'hint' }, 'Seen from above, front at the bottom. New parts are in full colour; arrows point down the slope.'), h('div', { class: 'map-box' }, map)),
      slider({ label: 'Parts per step', min: 4, max: 60, value: this.perStep, show: (v) => (v === 60 ? 'Whole layer' : `up to ${v}`), change: (v) => { const at = this.steps[this.step].parts[0]; this.perStep = v === 60 ? 1e9 : v; this.resteps(); this.step = this.stepOf[at]; this.drawStep(); this.autosave(); } }),
    ];
  }
  private goto(k: number, one = true) {
    const n = Math.max(0, Math.min(this.steps.length - 1, k)), on = n > this.step; if (n === this.step) return;
    this.step = n; this.drawStep(on ? 1 : -1); this.autosave(); if (!one) return;
    if (on) this.viewer.fall(); buzz();
    if (on && n === this.steps.length - 1) {
      const b = this.el.stage.getBoundingClientRect(), used = [...new Set(this.colors)].map((c) => COLORS[c].hex);
      celebrate(used, b.left + b.width / 2, b.top + b.height * 0.55); toast('That was the last step. Your build is finished!');
    }
  }
  private drawStep(dir = 0) {
    const u = this.stepUi; if (!u || !this.result) return; u.list.style.setProperty('--dir', String(dir));
    const s = this.steps[this.step], layers = this.steps[this.steps.length - 1].layer, last = this.step === this.steps.length - 1;
    u.label.textContent = `Step ${this.step + 1} of ${this.steps.length}`; u.sub.textContent = `Layer ${s.layer} of ${layers}`;
    u.range.max = String(this.steps.length - 1); u.range.value = String(this.step); fillRange(u.range); u.prev.disabled = this.step === 0; u.next.disabled = last; u.next.classList.toggle('end', last);
    u.next.firstChild!.textContent = last ? 'Done' : 'Next';
    u.list.replaceChildren(...countParts(this.final(), s.parts).map((c) => h('li', { title: COLORS[c.color].name }, h('img', { src: this.thumbs.get(c.part, COLORS[c.color].hex), alt: '', width: 64, height: 64 }), h('b', {}, `${c.n}×`), h('span', {}, PARTS[c.part].name), h('small', {}, COLORS[c.color].name))));
    u.under.hidden = !s.under.length;
    u.under.replaceChildren(icon('warn'), h('span', {}, s.under.length === 1 ? 'One part (dashed) has nothing below it. Press it onto the underside of the part above it, then place them together.' : `${s.under.length} parts (dashed) have nothing below them. Press them onto the underside of the parts above, then place them together.`));
    drawMap(u.map, this.result, this.colors, this.steps, this.stepOf, this.step, Math.min(460, this.el.panel.clientWidth - 34), 460, Math.min(2, devicePixelRatio));
    this.show(); this.viewer.follow(stepBox(this.result, this.stepOf, this.step), !this.following); this.following = true;
  }
  private following = false;

  private savePanel(): Node[] {
    const r = this.final(), name = fileName(this.name), list = countParts(r);
    const card = (title: string, note: string, act: () => void, label = 'Download') => h('div', { class: 'card' }, h('div', {}, h('strong', {}, title), h('p', {}, note)), h('button', { class: 'btn get', 'aria-label': `${label}: ${title}`, onclick: act }, icon('down'), label));
    const missing = availabilityKnown() ? list.filter((c) => !isMade(c.part, c.color)) : [];
    return [
      h('h2', {}, 'Save'),
      card('Instructions (PDF)', `${this.steps.length} steps, two per page, with a full parts list.`, () => this.pdf()),
      card('BrickLink wanted list', 'On BrickLink, choose Wanted List, then Upload, and paste or upload this file.', () => download(`${name}-bricklink.xml`, brickLinkXml(r), 'application/xml')),
      card('Parts list (CSV)', 'Opens in Excel or Google Sheets.', () => download(`${name}-parts.csv`, partsCsv(r), 'text/csv')),
      card('LDraw model', 'Opens in BrickLink Studio and other brick programs.', () => download(`${name}.ldr`, ldraw(r, this.steps, this.name), 'text/plain')),
      card('Project file', 'Open it on your phone or another computer to continue.', () => download(`${name}.bricks`, this.project(), 'application/zip')),
      h('p', { class: 'hint' }, availabilityKnown() ? (missing.length ? `${missing.length} part and colour combinations may never have been made. They are marked below.` : 'Every part here has been made in the colour shown.') : 'Not checked: whether every part was made in the colour shown. Some may be rare or not exist. BrickLink will tell you when you upload the list.'),
      h('h2', {}, `All parts (${r.parts.length.toLocaleString('en')})`),
      h('ul', { class: 'need all' }, ...list.map((c) => h('li', { class: missing.includes(c) ? 'rare' : '' }, h('img', { src: this.thumbs.get(c.part, COLORS[c.color].hex), alt: '', width: 64, height: 64, loading: 'lazy' }), h('b', {}, `${c.n}×`), h('span', {}, PARTS[c.part].name), h('small', {}, `${COLORS[c.color].name} · ${PARTS[c.part].bl}`)))),
    ];
  }
  private async pdf() {
    let stop = false; const f = h('i'), bar = h('div', { class: 'bar' }, f), info = h('p', {}, 'Drawing the steps…');
    const letter = /^en-(US|CA)|^es-MX/.test(navigator.language);
    const d = dialog('Making the PDF', [info, bar, h('button', { class: 'btn', onclick: () => { stop = true; d.close(); } }, 'Cancel')]);
    d.el.addEventListener('close', () => { stop = true; });
    let done = false;
    try {
      const { makePdf } = await lib(() => import('../instructions/pdf.ts'));
      const b = await makePdf({ name: this.name, result: this.result!, colors: this.colors, steps: this.steps, stepOf: this.stepOf, viewer: this.viewer, thumbs: this.thumbs, letter, cancelled: () => stop, progress: (v) => { f.style.width = `${v * 100}%`; info.textContent = `Drawing the steps… ${Math.round(v * 100)}%`; } });
      if (b) { download(`${fileName(this.name)}.pdf`, b, 'application/pdf'); done = true; }
    } catch (e) { report(e, 'The PDF could not be made. For very large models, use more parts per step.'); }
    d.el.isConnected && d.close(); this.viewer.resize(); this.show(true); if (done) toast('PDF saved.');
  }
}
