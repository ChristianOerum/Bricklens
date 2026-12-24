import { describe, expect, it } from 'vitest';
import { PARTS } from '../src/catalog/parts.ts';
import { partGeometry } from '../src/view/partMesh.ts';

/** Signed volume, and the area of everything that lies flat on the ground. */
const measure = (i: number, open: boolean) => {
  const a = partGeometry(i, open).body.attributes.position.array; let volume = 0, ground = 0;
  for (let k = 0; k < a.length; k += 9) {
    volume += (a[k] * (a[k + 4] * a[k + 8] - a[k + 5] * a[k + 7]) + a[k + 1] * (a[k + 5] * a[k + 6] - a[k + 3] * a[k + 8]) + a[k + 2] * (a[k + 3] * a[k + 7] - a[k + 4] * a[k + 6])) / 6;
    if (a[k + 1] + a[k + 4] + a[k + 7] < 1e-6) ground += ((a[k + 5] - a[k + 2]) * (a[k + 6] - a[k]) - (a[k + 3] - a[k]) * (a[k + 8] - a[k + 2])) / 2;
  }
  return { volume, ground, finite: a.every(Number.isFinite) };
};

describe('undersides', () => {
  for (const [i, p] of PARTS.entries()) it(`${p.name} is hollow from below`, () => {
    const open = measure(i, true), shut = measure(i, false);
    expect(open.finite).toBe(true);
    expect(open.volume).toBeGreaterThan(0);
    expect(open.volume).toBeLessThan(shut.volume * 0.97);
    // The rim, tubes and pins face down and leave most of the floor open.
    expect(Math.abs(open.ground)).toBeGreaterThan(0.1);
    expect(Math.abs(open.ground)).toBeLessThan(Math.abs(shut.ground) * 0.9);
  });
  it('gives a 2×4 brick three tubes and a 1×4 brick three pins', () => {
    // Area inside the rim, with the hairline gap around each part scaled back out.
    const within = (id: string, w: number, d: number) => (Math.abs(measure(PARTS.findIndex((p) => p.id === id), true).ground) * w * d) / ((w - 0.024) * (d - 0.024)) - (w * d - (w - 0.38) * (d - 0.38));
    const circle = (r: number, sides: number) => (sides / 2) * r * r * Math.sin((2 * Math.PI) / sides);
    expect(within('3001', 4, 2) / (circle(0.407, 14) - circle(0.3, 14))).toBeCloseTo(3, 2);
    expect(within('3010', 4, 1) / circle(0.2, 10)).toBeCloseTo(3, 2);
  });
});
