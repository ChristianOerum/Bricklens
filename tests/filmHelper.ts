import { buildShape } from '../src/scan/carve.ts';
import { ScanSet, readFrame } from '../src/scan/pipeline.ts';
import type { Camera } from '../src/scan/solve.ts';
import type { SoupMesh } from '../src/engine/types.ts';
import { backTo } from './align.ts';
import { domeCam, photo, stand, type Film } from './fakePhotos.ts';
import { colorGap, overlap } from './overlap.ts';
import { SCENES } from './scene.ts';
import { SAMPLES } from './shapes.ts';

export interface Take { set: ScanSet; real: SoupMesh; truth: Map<number, Camera>; best: Map<number, Uint8Array> }
/** Record an example on a table: once around it from halfway up, then from higher, a little unsteadily, as people do. With `arc` only that many degrees, from halfway up. */
export function record(n: number, frames: number, scene: keyof typeof SCENES, film: Film = {}, size = 150, arc = 0): Take {
  const W = 405, H = 720, real = stand(SAMPLES[n].make(), size), set = new ScanSet(), truth = new Map<number, Camera>(), best = new Map<number, Uint8Array>();
  for (let i = 0; i < frames; i++) {
    const t = i / (frames - 1), el = arc || t < 0.55 ? 0.45 : t < 0.65 ? 0.45 + (t - 0.55) * 4.5 : 0.9, cam = domeCam(arc ? ((t - 0.5) * arc * Math.PI) / 180 : t * 1.75 * 2 * Math.PI, el + 0.02 * Math.sin(i * 0.9), 380 + 25 * Math.sin(i * 0.5), W, H, 540, 0.03, 50 + 9 * Math.sin(i * 0.7), 0.05 * Math.sin(i * 0.4));
    const p = photo(real, cam, W, H, i, SCENES[scene], 1 + 0.08 * Math.sin(i), film); truth.set(i, cam); best.set(i, p.truth); set.put(i, readFrame(p));
  }
  return { set, real, truth, best };
}
/** `ideal` is what perfect outlines from the same cameras would give: outlines alone cannot show every hollow. */
export function compare({ set, real, truth, best }: Take) {
  const on = set.items.filter((i) => i.cam), cams = on.map((i) => i.cam!), was = on.map((i) => truth.get(i.id)!), { mesh, off } = backTo(set.shape(90), cams, was);
  const perfect = buildShape(on.map((i) => ({ cam: i.cam!, w: i.small.w, h: i.small.h, photo: i.small, mask: best.get(i.id)! })), 90, undefined, new Uint8Array(on.length), set.room);
  return { off, ideal: overlap(backTo(perfect, cams, was).mesh, real), score: overlap(mesh, real), gap: colorGap(mesh, real).mid };
}
export const tell = (name: string, lost: number, { off, score, ideal, gap }: ReturnType<typeof compare>) => console.log(`recording: ${name}, lost ${lost}, cameras off ${off.toFixed(2)} mm, overlap ${score.toFixed(3)} (perfect outlines ${ideal.toFixed(3)}), colour gap ${gap.toFixed(1)}`);
