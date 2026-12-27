import { ScanSet, readFrame, type Cut, type Read, type Tell } from './pipeline.ts';
import type { Pixels } from './pixels.ts';
import type { Stroke } from './mask.ts';

export type ScanJob = { n: number } & (
  | { type: 'read'; photo: Pixels }
  | { type: 'put'; id: number; read: Read }
  | { type: 'fill'; id: number; photo: Pixels }
  | { type: 'remove'; id: number }
  | { type: 'clear' }
  | { type: 'place' }
  | { type: 'check'; likes: Cut[] }
  | { type: 'cut'; likes: Cut[] }
  | { type: 'solve'; again?: boolean }
  | { type: 'level'; level: number }
  | { type: 'brush'; id: number; strokes: Stroke[] }
  | { type: 'shape' });

const set = new ScanSet(), post = (m: unknown) => (self as unknown as Worker).postMessage(m);
self.onmessage = (e: MessageEvent<ScanJob>) => {
  const j = e.data, progress: Tell = (step, f, note) => post({ type: 'progress', step, f, note });
  try {
    let data: unknown = null;
    if (j.type === 'read') { const r = readFrame(j.photo), f = r.feats; r.small.data = new Uint8ClampedArray(0); (self as unknown as Worker).postMessage({ type: 'done', n: j.n, data: r }, [f.x.buffer, f.y.buffer, f.size.buffer, f.desc.buffer, f.bits.buffer]); return; }
    else if (j.type === 'put') set.put(j.id, j.read);
    else if (j.type === 'fill') set.fill(j.id, j.photo);
    else if (j.type === 'remove') set.remove(j.id);
    else if (j.type === 'clear') set.clear();
    else if (j.type === 'solve') { const r = set.solve(progress, j.again); data = { ...r, traced: set.traced() }; }
    else if (j.type === 'place') data = { ask: set.place(progress), needs: set.needs() };
    else if (j.type === 'check') data = set.check(j.likes);
    else if (j.type === 'cut') { const r = set.cut(j.likes, progress); data = { ...r, traced: set.traced() }; }
    else if (j.type === 'level') { set.trace(j.level); data = { traced: set.traced() }; }
    else if (j.type === 'brush') { set.brush(j.id, j.strokes); data = { traced: set.traced().filter((t) => t.id === j.id) }; }
    else data = set.shape(130, progress);
    post({ type: 'done', n: j.n, data });
  } catch (err) { console.error(err); post({ type: 'fail', n: j.n, message: (err as Error).message }); }
};
