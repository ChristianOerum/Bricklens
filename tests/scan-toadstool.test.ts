import { expect, it } from 'vitest';
import { scanSample } from './scanHelper.ts';

// The space under the wide cap is hidden from most angles, so outlines alone can never reach 90% here.
it('scans the toadstool nearly as well as outlines allow', () => {
  const s = scanSample(2, 105, [84, 150, 222]);
  expect(Math.min(...s.masks)).toBeGreaterThan(0.9);
  expect(s.score).toBeGreaterThan(s.ideal - 0.03);
  expect(s.score).toBeGreaterThan(0.84);
}, 240000);
