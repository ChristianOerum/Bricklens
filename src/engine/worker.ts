import { clean, type CleanUp } from '../import/clean.ts';
import { voxelize, type VoxelOptions } from './voxelize.ts';
import { pack } from './pack.ts';
import { setAvailability } from '../catalog/availability.ts';
import { SAMPLES } from '../import/samples.ts';
import type { CellGrid, PackSettings, SoupMesh } from './types.ts';

export type Job =
  | { type: 'mesh'; mesh: SoupMesh }
  | { type: 'sample'; id: string }
  | { type: 'grid'; grid: CellGrid }
  | { type: 'made'; data: Record<string, number[]> }
  | { type: 'build'; id: number; clean: CleanUp; voxel: VoxelOptions; settings: PackSettings };

let mesh: SoupMesh | null = null, grid: CellGrid | null = null, gridKey = '', latest = 0;
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
const wait = () => new Promise<void>((r) => setTimeout(r));
class Stale extends Error {}

self.onmessage = async (e: MessageEvent<Job>) => {
  const j = e.data;
  if (j.type === 'mesh') { mesh = j.mesh; grid = null; gridKey = ''; latest = Infinity; return; }
  // Example models take a moment to sculpt, so that happens here and the page keeps moving.
  if (j.type === 'sample') { mesh = SAMPLES.find((s) => s.id === j.id)!.make(); grid = null; gridKey = ''; latest = Infinity; post({ type: 'sample', mesh }); return; }
  if (j.type === 'grid') { mesh = null; grid = j.grid; gridKey = 'fixed'; latest = Infinity; return; }
  if (j.type === 'made') { setAvailability(j.data); return; }
  latest = j.id;
  let last = 0;
  // Give newer requests a chance to replace this one.
  const breath = async (f: number, label: string) => {
    const now = performance.now(); if (now - last < 60) return; last = now;
    post({ type: 'progress', id: j.id, f, label }); await wait();
    if (latest !== j.id) throw new Stale();
  };
  try {
    const key = JSON.stringify([j.clean, j.voxel]);
    if (mesh && key !== gridKey) {
      post({ type: 'progress', id: j.id, f: 0, label: 'Measuring the shape' });
      const m = clean(mesh, j.clean);
      if (!m.pos.length) throw new Error('The crop removed the whole model. Widen it a little.');
      grid = voxelize(m, j.voxel, (f) => post({ type: 'progress', id: j.id, f: f * 0.4, label: 'Measuring the shape' }));
      gridKey = key;
      await wait(); if (latest !== j.id) throw new Stale();
    }
    if (!grid) return;
    const result = await pack(grid, j.settings, (f, l) => breath(0.4 + f * 0.6, l));
    if (!result.parts.length) throw new Error('Nothing is left to build at this size. Make the model bigger.');
    post({ type: 'done', id: j.id, result, grid });
  } catch (err) {
    if (err instanceof Stale) return;
    post({ type: 'error', id: j.id, message: err instanceof Error ? err.message : String(err) });
  }
};
