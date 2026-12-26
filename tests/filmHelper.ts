import { buildShape } from '../src/scan/carve.ts';
import { ScanSet, readFrame } from '../src/scan/pipeline.ts';
import { mul, spin, type Camera } from '../src/scan/solve.ts';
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
/** Outlines as the outline tool draws them: right but for a soft, slightly wrong edge. The tool itself needs a browser. */
export function drawn({ set, best }: Take, ids: number[]) {
  return ids.map((id) => {
    const { w, h } = set.items.find((i) => i.id === id)!.small, t = best.get(id)!, like = new Uint8Array(w * h);
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { let n = 0; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) n += t[x + a + (y + b) * w] ? 1 : 0; like[x + y * w] = (255 * n) / 25; }
    return { id, w, h, like };
  });
}
/** A walk by hand: uneven steps, a shaking phone, changing distance, blur and exposure. */
export function rough(n: number, frames: number, arc: number, size = 150, dist = 380): Take {
  const W = 405, H = 720, real = stand(SAMPLES[n].make(), size), set = new ScanSet(), truth = new Map<number, Camera>(), best = new Map<number, Uint8Array>(); let s = 11;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296, g = () => rnd() + rnd() + rnd() - 1.5, J = (5 * Math.PI) / 180;
  for (let i = 0; i < frames; i++) {
    const c = domeCam((((i / (frames - 1) - 0.5) * arc + g() * 2) * Math.PI) / 180, 0.45 + 0.05 * Math.sin(i * 0.5) + 0.03 * g(), dist * (1 + 0.1 * Math.sin(i * 0.31) + 0.04 * g()), W, H, 540, 0.03, size * 0.35, 0.06 * g()), Q = spin([J * g(), J * g(), 0]);
    const cam = { ...c, R: mul(Q, c.R), t: [0, 1, 2].map((r) => Q[r * 3] * c.t[0] + Q[r * 3 + 1] * c.t[1] + Q[r * 3 + 2] * c.t[2]) }, p = photo(real, cam, W, H, i, SCENES.wood, 1 + 0.08 * Math.sin(i * 0.7) + 0.024 * g(), { smear: 3 * rnd() }); truth.set(i, cam); best.set(i, p.truth); set.put(i, readFrame(p));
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
