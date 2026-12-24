import type { PackResult, PackSettings } from '../engine/types.ts';
import type { VoxelOptions } from '../engine/voxelize.ts';
import { noCleanUp } from '../import/clean.ts';
import { Viewer } from '../view/viewer.ts';

/** The model on the start page: really built by the engine, layer by layer, then slowly turning. */
export function hero(canvas: HTMLCanvasElement, sample: string, voxel: VoxelOptions, settings: PackSettings, failed: () => void): () => void {
  let view: Viewer | null = null, worker: Worker | null = null, seen: IntersectionObserver | null = null, over = false;
  const stop = () => { over = true; worker?.terminate(); worker = null; seen?.disconnect(); view?.dispose(); view = null; };
  const fail = () => { if (over) return; stop(); failed(); };
  try {
    view = new Viewer(canvas); view.controls.enabled = false; view.controls.autoRotateSpeed = 1.1;
    worker = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = fail;
    worker.onmessage = (e) => {
      const m = e.data as { type: string; result: PackResult };
      if (m.type === 'error') { fail(); return; }
      if (m.type !== 'done' || !view) return;
      worker?.terminate(); worker = null;
      view.reveal({ result: m.result, colors: Int16Array.from(m.result.parts, (p) => p.color) }, 2600);
      // Only turns while it can be seen, to save battery.
      seen = new IntersectionObserver(([x]) => view?.spin(x.isIntersecting)); seen.observe(canvas);
    };
    worker.postMessage({ type: 'sample', id: sample });
    worker.postMessage({ type: 'build', id: 1, clean: noCleanUp(), voxel, settings });
  } catch (e) { console.warn(e); fail(); }
  return stop;
}
