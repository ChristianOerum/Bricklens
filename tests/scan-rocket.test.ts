import { expect, it } from 'vitest';
import { scanSample } from './scanHelper.ts';

it('scans the rocket from simulated photos', () => {
  const s = scanSample(1, 125, [82, 178, 104]);
  expect(Math.min(...s.masks)).toBeGreaterThan(0.9);
  expect(s.score).toBeGreaterThan(0.9);
}, 240000);
