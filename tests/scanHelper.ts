import { expect } from 'vitest';
import { SAMPLES } from '../src/import/samples.ts';
import type { SoupMesh } from '../src/engine/types.ts';
import { buildShape } from '../src/scan/carve.ts';
import { ScanSet, SMALL } from '../src/scan/pipeline.ts';
import { centre, type Camera } from '../src/scan/solve.ts';
import { colorGap, overlap, volume } from './overlap.ts';
import { domeCam, photo, stand } from './fakePhotos.ts';

/** Scan an example model from 20 simulated photos and compare with the original. */
export interface Scan { set: ScanSet; real: SoupMesh; got: SoupMesh; score: number; ideal: number; masks: number[] }
export function scanSample(n: number, size: number, paper?: number[]): Scan {
  const W = 1280, H = 960, id = SAMPLES[n].id, real = stand(SAMPLES[n].make(), size), set = new ScanSet(), truth: Camera[] = [], best: Uint8Array[] = [], f = SMALL / W, w = SMALL, h = H * f;
  for (let i = 0; i < 20; i++) {
    const ring = i % 3, el = [0.2, 0.6, 1.1][ring], az = (i / 20) * Math.PI * 2 * 1.02 + ring * 0.2, cam = domeCam(az, el, 400 + (i % 4) * 14, W, H, 1024, 0.03, 38, (i % 5 - 2) * 0.05), p = photo(real, cam, W, H, i, paper), seen = set.add(i, p, 'a');
    expect(seen.markers).toBeGreaterThanOrEqual(5); expect(seen.sharp).toBeGreaterThan(0.5);
    expect(Math.abs(Math.sin(((seen.az * Math.PI) / 180 - az) / 2))).toBeLessThan(0.1);
    truth.push(cam); const t = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) t[x + y * w] = p.truth[Math.floor((x + 0.5) / f) + Math.floor((y + 0.5) / f) * W]; best.push(t);
  }
  const t0 = performance.now(), { lost, error } = set.solve(), t1 = performance.now(); expect(lost).toEqual([]);
  const off = Math.max(...set.items.map((it, i) => Math.hypot(...centre(it.cam!).map((v, a) => v - centre(truth[i])[a]))));
  expect(error).toBeLessThan(1); expect(off).toBeLessThan(4);
  const traced = set.traced(), masks = traced.map((v, i) => { let a = 0, u = 0; for (let q = 0; q < v.mask.length; q++) { a += v.mask[q] & best[i][q]; u += v.mask[q] | best[i][q]; } return a / u; });
  expect(traced.some((v) => v.doubt)).toBe(false);
  const t2 = performance.now(), got = set.shape(100), t3 = performance.now(), score = overlap(got, real), gap = colorGap(got, real);
  const ideal = overlap(buildShape(set.items.map((it, i) => ({ cam: it.cam!, w, h, photo: it.small, mask: best[i] })), 100, undefined, new Uint8Array(20)), real);
  console.log(id, `camera error ${off.toFixed(2)} mm, worst outline ${Math.min(...masks).toFixed(2)}, overlap ${score.toFixed(3)} (perfect outlines ${ideal.toFixed(3)}), colour gap ${gap.mid.toFixed(1)} / ${gap.high.toFixed(1)}, solve ${((t1 - t0) / 1000).toFixed(1)} s, shape ${((t3 - t2) / 1000).toFixed(1)} s`);
  expect(volume(got)).toBeGreaterThan(0); expect(gap.mid).toBeLessThan(15); expect(gap.high).toBeLessThan(35);
  return { set, real, got, score, ideal, masks };
}
