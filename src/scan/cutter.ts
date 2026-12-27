import type { Aim } from './aim.ts';
import type { CutDone, CutJob } from './cutout.ts';
import { CUT, type Cut } from './pipeline.ts';
import loader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import binary from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import model from './model/interactive_segmentation.task?url';

export interface Wanted { id: number; blob: Blob; aim: Aim }
/** Longest wait, in ms, for the tool to load over a slow connection, and for one picture on a slow phone, which may take two tries. */
const LOAD = 240000, PATIENCE = 150000;
/** After the pictures that are needed in any case, go on with others for so long, in ms from the start. */
const TIME = 120000;

/** Runs the outline helpers. Each needs about 500 MB, and an iPhone restarts a page that takes much more than 1 GB. So phones get one. */
export class Cutter {
  private team: Worker[] = []; private n = 0; private over = false;
  private hire() { const w = new Worker(new URL('./cutout.ts', import.meta.url), { type: 'module' }); this.team.push(w); return w; }
  private fire(w: Worker) { w.terminate(); this.team = this.team.filter((o) => o !== w); }
  private ask(w: Worker, job: Omit<CutJob, 'n'>, wait: number): Promise<CutDone> {
    const n = ++this.n; return new Promise((ok, no) => {
      const late = setTimeout(() => no(new Error('The outline helper does not answer.')), wait);
      w.onmessage = ({ data }: MessageEvent<CutDone>) => { if (data.n !== n) return; clearTimeout(late); if ('fail' in data) no(new Error(data.fail)); else ok(data); };
      w.onerror = (e) => { clearTimeout(late); no(new Error(e.message || 'The outline helper did not start.')); }; w.postMessage({ n, ...job });
    });
  }
  /** Fetch the files while the user is still filming. Only the files: starting the tool would take memory from the camera. */
  static fetch() { for (const u of [loader, binary, model]) fetch(u).then((r) => r.blob()).catch(() => {}); }
  /** Outline a few pictures again, with better points. Whatever goes wrong: there is an outline of them already. */
  async again(list: Wanted[], progress: (f: number, done: number) => void): Promise<Cut[]> { return list.length ? this.cut(list, progress).catch(() => []) : []; }
  /** `have` are outlines from before, `each` gets every new one. Outline the first pictures of the list, and as many of the others as there is time for. `progress` gets the share that is done, or -1 while the tool is loading. When a helper fails the others go on; only when none is left the whole job fails. */
  async cut(list: Wanted[], progress: (f: number, done: number) => void, have: Cut[] = [], each?: (c: Cut) => void): Promise<Cut[]> {
    const most = matchMedia('(pointer: coarse)').matches ? 1 : Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 3))), out: Cut[] = have.filter((c) => list.some((q) => q.id === c.id)), todo = list.filter((q) => !out.some((c) => c.id === q.id)), need = Math.min(CUT, list.length); if (out.length >= need) return out; let last: unknown = null, from = 0;
    const time = () => performance.now() - from, more = () => !this.over && (list.length - todo.length < need || time() < TIME), tell = () => progress(Math.min(1, Math.max(out.length / list.length, Math.min(out.length / need, time() / TIME))), out.length);
    const serve = async (w: Worker) => {
      try { await this.ask(w, {}, LOAD); } catch (e) { last = e; this.fire(w); return; }
      from ||= performance.now(); tell(); while (todo.length && more()) {
        const q = todo.shift()!;
        try { const r = await this.ask(w, { blob: q.blob, aim: q.aim }, PATIENCE); if ('like' in r) { const c = { id: q.id, w: r.w, h: r.h, like: r.like, sure: r.sure }; out.push(c); each?.(c); } tell(); }
        catch (e) { last = e; todo.unshift(q); this.fire(w); return; }
      }
    };
    progress(-1, 0); if (!this.team.length) while (this.team.length < Math.min(most, todo.length)) this.hire(); await Promise.all([...this.team].map(serve));
    // A phone that is short of memory may still manage with one helper.
    if (out.length < need && out.length && !this.over) await serve(this.hire());
    if (out.length < Math.min(need, 12) || this.over) throw last instanceof Error ? last : new Error('No outline helper is left.'); return out;
  }
  /** Give the memory back. */
  end() { for (const w of this.team) w.terminate(); this.team = []; }
  close() { this.over = true; this.end(); }
}
