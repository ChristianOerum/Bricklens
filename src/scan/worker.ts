import { ScanSet, inspect } from './pipeline.ts';
import type { Pixels } from './detect.ts';
import type { Stroke } from './mask.ts';

export type ScanJob = { n: number } & (
  | { type: 'add'; id: number; photo: Pixels; group: string }
  | { type: 'look'; photo: Pixels }
  | { type: 'remove'; id: number }
  | { type: 'free'; on: boolean }
  | { type: 'solve' }
  | { type: 'level'; level: number }
  | { type: 'brush'; id: number; strokes: Stroke[] }
  | { type: 'shape' });

const set = new ScanSet(), post = (m: unknown) => (self as unknown as Worker).postMessage(m);
self.onmessage = (e: MessageEvent<ScanJob>) => {
  const j = e.data, progress = (f: number, label: string) => post({ type: 'progress', f, label });
  try {
    let data: unknown = null;
    if (j.type === 'add') data = set.add(j.id, j.photo, j.group);
    else if (j.type === 'look') { const { marks: _, ...s } = inspect(j.photo); data = s; }
    else if (j.type === 'remove') set.remove(j.id);
    else if (j.type === 'free') { set.free = j.on; set.items = []; }
    else if (j.type === 'solve') { const r = set.solve(progress); data = { ...r, traced: set.traced() }; }
    else if (j.type === 'level') { set.trace(j.level); data = { traced: set.traced() }; }
    else if (j.type === 'brush') { set.brush(j.id, j.strokes); data = { traced: set.traced().filter((t) => t.id === j.id) }; }
    else data = set.shape(130, progress);
    post({ type: 'done', n: j.n, data });
  } catch (err) { console.error(err); post({ type: 'fail', n: j.n, message: (err as Error).message }); }
};
