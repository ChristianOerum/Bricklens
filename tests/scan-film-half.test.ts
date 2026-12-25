import { expect, it } from 'vitest';
import { compare, record, tell } from './filmHelper.ts';

it('makes a whole model from half a walk', () => {
  const s = record(0, 20, 'wood', {}, 150, 180), r = s.set.solve(); expect(r.lost.length).toBeLessThan(3); expect(Math.abs(r.around - 180)).toBeLessThan(15);
  const c = compare(s); tell('duck, half a round', r.lost.length, c); expect(c.off).toBeLessThan(3); expect(c.score).toBeGreaterThan(0.85); expect(c.gap).toBeLessThan(15);
  // Nothing of the back was filmed, yet it must not be left grey.
  const { col } = s.set.shape(90); expect(col).toBeDefined(); if (col) { let grey = 0; for (let i = 0; i < col.length; i += 3) if (col[i] === 150 && col[i + 1] === 150 && col[i + 2] === 150) grey++; expect(grey / (col.length / 3)).toBeLessThan(0.01); }
}, 240000);

it('still makes something of a third of a walk, without stretching it', () => {
  const s = record(2, 14, 'wood', {}, 150, 120), r = s.set.solve(); expect(r.around).toBeLessThan(150);
  const c = compare(s); tell('toadstool, a third of a round', r.lost.length, c); expect(c.score).toBeGreaterThan(0.6);
}, 240000);
