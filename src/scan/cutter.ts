import type { CutDone, CutJob } from './cutout.ts';
import loader from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import binary from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import model from './model/interactive_segmentation.task?url';

export interface Cut { id: number; w: number; h: number; like: Uint8Array }
export interface Wanted { id: number; blob: Blob; points: [number, number][] }
/** Longest wait, in ms, for the tool to load over a slow connection, and for one picture on a slow phone. */
const LOAD = 240000, PATIENCE = 90000;

/** Runs the outline helpers. Each needs some hundred megabytes, so phones get two at most. */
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
  /** Outline all pictures. `progress` gets -1 while the tool is loading. When a helper fails the others go on; only when none is left the whole job fails. */
  async cut(list: Wanted[], progress: (done: number) => void): Promise<Cut[]> {
    const most = matchMedia('(pointer: coarse)').matches ? 2 : Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 3))), todo = [...list], out: Cut[] = []; let last: unknown = null;
    const serve = async (w: Worker) => {
      try { await this.ask(w, {}, LOAD); } catch (e) { last = e; this.fire(w); return; }
      progress(out.length); for (let q = todo.shift(); q && !this.over; q = todo.shift()) {
        try { const r = await this.ask(w, { blob: q.blob, points: q.points }, PATIENCE); if ('like' in r) out.push({ id: q.id, w: r.w, h: r.h, like: r.like }); progress(out.length); }
        catch (e) { last = e; todo.unshift(q); this.fire(w); return; }
      }
    };
    progress(-1); while (this.team.length < Math.min(most, list.length)) this.hire(); await Promise.all([...this.team].map(serve));
    // A phone that is short of memory may still manage with one helper.
    if (todo.length && out.length && !this.over) await serve(this.hire());
    this.end(); if (todo.length || this.over) throw last instanceof Error ? last : new Error('No outline helper is left.'); return out;
  }
  private end() { for (const w of this.team) w.terminate(); this.team = []; }
  close() { this.over = true; this.end(); }
}
