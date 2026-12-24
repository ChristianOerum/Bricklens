import { buildShape } from '../src/scan/carve.ts';
import { ScanSet } from '../src/scan/pipeline.ts';
import type { Camera } from '../src/scan/solve.ts';
import type { SoupMesh } from '../src/engine/types.ts';
import { backTo } from './align.ts';
import { domeCam, photo, stand } from './fakePhotos.ts';
import { colorGap, overlap } from './overlap.ts';
import { SCENES } from './scene.ts';
import { SAMPLES } from './shapes.ts';

/** Photograph an example on a table without the marker sheet, a little carelessly, as people do. */
export function shootFree(n: number, count: number, scene: keyof typeof SCENES): { set: ScanSet; real: SoupMesh; truth: Map<number, Camera>; spots: number[]; best: Map<number, Uint8Array> } {
  const W = 1100, H = 825, real = stand(SAMPLES[n].make(), 110), set = new ScanSet(), truth = new Map<number, Camera>(), spots: number[] = [], best = new Map<number, Uint8Array>(); set.free = true;
  for (let i = 0; i < count; i++) {
    const ring = i % 3, cam = domeCam((i / count) * Math.PI * 2 + ring * 0.06, [0.3, 0.6, 0.95][ring], 370 + ((i * 37) % 11) * 9, W, H, 850, 0.04, 36 + ((i * 5) % 7) * 3, ((i % 5) - 2) * 0.07);
    const p = photo(real, cam, W, H, i, undefined, SCENES[scene], 0.85 + ((i * 3) % 7) * 0.05); truth.set(i, cam); spots.push(set.add(i, p, 'a').spots!);
    const w = 960, h = 720, m = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[x + y * w] = p.truth[Math.floor(((x + 0.5) * W) / w) + Math.floor(((y + 0.5) * H) / h) * W]; best.set(i, m);
  }
  return { set, real, truth, spots, best };
}
/** `ideal` is what perfect outlines from the same cameras would give: outlines alone cannot show every hollow. */
export function compare({ set, real, truth, best }: ReturnType<typeof shootFree>) {
  const on = set.items.filter((i) => i.cam), { mesh, off } = backTo(set.shape(100), on.map((i) => i.cam!), on.map((i) => truth.get(i.id)!));
  const perfect = buildShape(on.map((i) => ({ cam: i.cam!, w: i.small.w, h: i.small.h, photo: i.small, mask: best.get(i.id)! })), 100, undefined, new Uint8Array(on.length), set.room), ideal = overlap(backTo(perfect, on.map((i) => i.cam!), on.map((i) => truth.get(i.id)!)).mesh, real);
  return { off, ideal, score: overlap(mesh, real), gap: colorGap(mesh, real) };
}
