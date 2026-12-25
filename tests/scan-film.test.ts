import { expect, it } from 'vitest';
import { compare, record, tell } from './filmHelper.ts';

it('scans a recording on an ordinary wooden table by the light of the phone', () => {
  const s = record(0, 48, 'wood', { torch: 0.6, shine: 0.12, smear: 0.5 }), r = s.set.solve(); expect(r.lost.length).toBeLessThan(4);
  const c = compare(s); tell('duck by phone light', r.lost.length, c); expect(c.off).toBeLessThan(4); expect(c.score).toBeGreaterThan(c.ideal - 0.08);
}, 300000);
