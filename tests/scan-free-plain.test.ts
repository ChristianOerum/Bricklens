import { expect, it } from 'vitest';
import { shootFree } from './freeHelper.ts';

it('explains what to do when a plain table gives nothing to go by', () => {
  const s = shootFree(0, 12, 'plain'); expect(s.spots.some((n) => n < 150)).toBe(true);
  expect(() => s.set.solve()).toThrow(/busy pattern/);
}, 240000);
