import { expect, it } from 'vitest';
import { compare, record, tell } from './filmHelper.ts';

// The space under the wide cap is hidden from most angles, so outlines alone can never be perfect here.
it('scans the toadstool by daylight, and survives two bad outlines', () => {
  const s = record(2, 48, 'wood', {}, 130), r = s.set.solve(); expect(r.lost.length).toBeLessThan(4); expect(r.error).toBeLessThan(1.2);
  const c = compare(s); tell('toadstool by daylight', r.lost.length, c); expect(c.off).toBeLessThan(4); expect(c.score).toBeGreaterThan(c.ideal - 0.08); expect(c.gap).toBeLessThan(15);
  // Rub out half of the object in two pictures: they must be reported and not ruin the shape.
  const bad = [6, 17].map((k) => s.set.traced()[k]); for (const { id, w, mask } of bad) {
    let n = 0, x = 0, y = 0, top = 1e9; mask.forEach((v, i) => { if (v) { n++; x += i % w; y += (i / w) | 0; top = Math.min(top, (i / w) | 0); } }); s.set.brush(id, [{ x: x / n, y: top, r: y / n - top, add: false }]);
  }
  const doubt = s.set.traced().filter((t) => t.doubt).map((t) => t.id), after = compare(s).score; console.log('two bad outlines', bad.map((b) => b.id).join(), 'flagged', doubt.join(), 'overlap', after.toFixed(3));
  for (const b of bad) expect(doubt).toContain(b.id); expect(doubt.length).toBeLessThan(5); expect(after).toBeGreaterThan(c.score - 0.05);
}, 300000);
