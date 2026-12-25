import { expect, it } from 'vitest';
import { buildShape } from '../src/scan/carve.ts';
import { ScanSet, readFrame } from '../src/scan/pipeline.ts';
import type { Camera } from '../src/scan/solve.ts';
import { backTo } from './align.ts';
import { domeCam, photo, stand } from './fakePhotos.ts';
import { overlap } from './overlap.ts';
import { SCENES } from './scene.ts';
import { SAMPLES } from './shapes.ts';

it('scans a recording on an ordinary wooden table by the light of the phone', () => {
  const W = 405, H = 720, N = 48, real = stand(SAMPLES[0].make(), 150), set = new ScanSet(), truth = new Map<number, Camera>(), best = new Map<number, Uint8Array>(); set.free = set.film = true;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1), el = t < 0.55 ? 0.45 : t < 0.65 ? 0.45 + (t - 0.55) * 4.5 : 0.9, cam = domeCam(t * 1.75 * 2 * Math.PI, el + 0.02 * Math.sin(i * 0.9), 380 + 25 * Math.sin(i * 0.5), W, H, 540, 0.03, 50 + 9 * Math.sin(i * 0.7), 0.05 * Math.sin(i * 0.4));
    const p = photo(real, cam, W, H, i, undefined, SCENES.wood, 1 + 0.08 * Math.sin(i), { torch: 0.6, shine: 0.12, smear: 0.5 }); truth.set(i, cam); best.set(i, p.truth); set.put(i, readFrame(p), 'film');
  }
  const r = set.solve(); expect(r.lost.length).toBeLessThan(4);
  const on = set.items.filter((i) => i.cam), cams = on.map((i) => i.cam!), was = on.map((i) => truth.get(i.id)!), { mesh, off } = backTo(set.shape(90), cams, was), score = overlap(mesh, real);
  const ideal = overlap(backTo(buildShape(on.map((i) => ({ cam: i.cam!, w: i.small.w, h: i.small.h, photo: i.small, mask: best.get(i.id)! })), 90, undefined, new Uint8Array(on.length), set.room), cams, was).mesh, real);
  console.log('recording: lost', r.lost.length, 'cameras off', off.toFixed(2), 'mm, overlap', score.toFixed(3), `(perfect outlines ${ideal.toFixed(3)})`);
  expect(off).toBeLessThan(4); expect(score).toBeGreaterThan(ideal - 0.08);
}, 300000);
