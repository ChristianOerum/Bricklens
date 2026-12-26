import { expect, it } from 'vitest';
import { compare, drawn, rough, tell } from './filmHelper.ts';

it('keeps every picture of an uneven walk halfway around', () => {
  const s = rough(0, 20, 180), ask = s.set.place(), r = s.set.cut(drawn(s, ask.map((a) => a.id))); expect(r.lost.length).toBe(0); expect(Math.abs(r.around - 180)).toBeLessThan(20);
  // The points for the outline tool must lie on the object.
  for (const a of ask) { const { w, h } = s.set.items.find((i) => i.id === a.id)!.small; expect(a.points.some(([x, y]) => s.best.get(a.id)![Math.floor(x * w) + Math.floor(y * h) * w])).toBe(true); }
  const c = compare(s); tell('duck, rough half round, drawn outlines', r.lost.length, c); expect(c.score).toBeGreaterThan(0.85); expect(c.gap).toBeLessThan(15);
}, 240000);

it('makes something of an uneven quarter round, by colour alone', () => {
  const s = rough(0, 12, 80); s.set.place(); const r = s.set.solve(() => {}, true); expect(r.lost.length).toBeLessThan(2);
  const c = compare(s); tell('duck, rough quarter round, by colour', r.lost.length, c); expect(c.score).toBeGreaterThan(0.45);
}, 240000);
