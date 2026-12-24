import { expect, it } from 'vitest';
import { compare, shootFree } from './freeHelper.ts';

it('scans the toadstool on a patterned cloth without the marker sheet', () => {
  const s = shootFree(2, 16, 'cloth'), r = s.set.solve(); expect(r.lost.length).toBeLessThan(3); expect(r.error).toBeLessThan(1.2);
  const { off, score, ideal, gap } = compare(s); console.log('toadstool without sheet: lost', r.lost.length, 'cameras off', off.toFixed(2), 'mm, overlap', score.toFixed(3), `(perfect outlines ${ideal.toFixed(3)})`, 'colour gap', gap.mid.toFixed(1));
  expect(off).toBeLessThan(3); expect(score).toBeGreaterThan(ideal - 0.05); expect(gap.mid).toBeLessThan(15);
}, 240000);
