import { expect, it } from 'vitest';
import { careful, fits, type Points } from '../src/scan/aim.ts';
import { CUT } from '../src/scan/pipeline.ts';
import { compare, drawn, rough, tell } from './filmHelper.ts';

it('keeps every picture of an uneven walk halfway around', () => {
  const s = rough(0, 20, 180), ask = s.set.place(), good = drawn(s, ask.map((a) => a.id)), r = s.set.cut(good); expect(r.lost.length).toBe(0); expect(Math.abs(r.around - 180)).toBeLessThan(20);
  expect(ask.length).toBeGreaterThan(CUT);
  // The points for the outline tool must lie on the object.
  for (const a of ask) { const { w, h } = s.set.items.find((i) => i.id === a.id)!.small, t = s.best.get(a.id)!; expect(a.points.some(([x, y]) => t[Math.floor(x * w) + Math.floor(y * h) * w])).toBe(true); }
  const c = compare(s); tell('duck, rough half round, drawn outlines', r.lost.length, c); expect(c.score).toBeGreaterThan(0.85); expect(c.gap).toBeLessThan(15);

  // Outlines that miss half of the object are noticed, and the new points for them reach the missing half.
  const cut = (k: number, keep: (x: number, y: number) => boolean) => { const g = good[k]; return { ...g, like: g.like.map((v, i) => (keep(i % g.w, Math.floor(i / g.w)) ? v : 0)) }; }, mid = good.map(({ w, h, like }) => { let a = h, b = 0; like.forEach((v, i) => { if (v > 127) { const y = Math.floor(i / w); if (y < a) a = y; if (y > b) b = y; } }); return (a + b) / 2; });
  expect(s.set.check(good.map((g) => ({ ...g })))).toHaveLength(0);
  s.set.place(); const wrong = [2, 7, 11], mixed = good.map((g, k) => (wrong.includes(k) ? cut(k, (_, y) => y > mid[k]) : { ...g })), again = s.set.check(mixed); expect(again.map((a) => a.id).sort()).toEqual(wrong.map((k) => good[k].id).sort());
  for (const a of again) {
    const k = good.findIndex((g) => g.id === a.id), { w, h, like } = good[k], asked: Points[] = []; expect(a.points.length).toBeGreaterThan(3); expect(a.points.some(([, y]) => y * h < mid[k])).toBe(true); expect(a.points.filter(([x, y]) => like[Math.floor(x * w) + Math.floor(y * h) * w] > 60).length).toBeGreaterThanOrEqual(a.points.length * 0.8);
    // A tool that first gives half, or everything, is asked a second time with more points.
    for (const first of [mixed[k].like, new Uint8Array(w * h).fill(255)]) { asked.length = 0; const r = careful((p) => { asked.push(p); return asked.length > 1 ? like : first; }, a, w, h); expect(r.like === like, `picture ${a.id}`).toBe(true); expect(asked[1].length).toBeGreaterThan(asked[0].length); } expect(fits(like, w, h, a).sure).toBeGreaterThan(0.95);
  }
  // Pictures that stay wrong are left out, without spoiling the shape.
  s.set.check([]); s.set.cut([]); expect(s.set.traced().length).toBe(good.length - wrong.length); expect(compare(s).score).toBeGreaterThan(0.85);
  // Even one that nobody noticed does not leave an empty shape.
  s.set.cut(good.map((g) => ({ ...g, sure: 1 }))); s.set.items.find((i) => i.mask)!.mask!.fill(0); expect(s.set.shape(60).pos.length).toBeGreaterThan(3000);
}, 240000);

it('makes something of an uneven quarter round, by colour alone', () => {
  const s = rough(0, 12, 80); s.set.place(); const r = s.set.solve(() => {}, true); expect(r.lost.length).toBeLessThan(2);
  const c = compare(s); tell('duck, rough quarter round, by colour', r.lost.length, c); expect(c.score).toBeGreaterThan(0.45);
}, 240000);
