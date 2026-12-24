import { expect, it } from 'vitest';
import { scanSample } from './scanHelper.ts';
import { overlap } from './overlap.ts';

it('scans the duck on white paper, and survives two bad outlines', () => {
  const s = scanSample(0, 110);
  expect(Math.min(...s.masks)).toBeGreaterThan(0.9);
  expect(s.score).toBeGreaterThan(0.9);
  // Rub out half of the object in two photos: they must be reported and not ruin the shape.
  for (const id of [4, 11]) s.set.brush(id, [{ x: 430, y: 380, r: 85, add: false }]);
  const doubt = s.set.traced().filter((t) => t.doubt).map((t) => t.id), after = overlap(s.set.shape(100), s.real);
  console.log('duck with two bad outlines: flagged', doubt.join(), 'overlap', after.toFixed(3));
  expect(doubt).toEqual([4, 11]); expect(after).toBeGreaterThan(0.88);
}, 240000);
