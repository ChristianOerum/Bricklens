import { describe, expect, it } from 'vitest';
import { SAMPLES } from '../src/import/samples.ts';
import { Builder, SAMPLES as SIMPLE } from './shapes.ts';
import { popcount } from '../src/engine/types.ts';
import { build, problems, settings, signedVolume } from './helpers.ts';

const ball = () => new Builder().tint('#B40000').ball([0, 0, 0], [5, 5, 5]).build();

describe('filling the grid', () => {
  it('fills a ball to the right volume', async () => {
    const { grid } = await build(ball(), 16);
    let n = 0; for (const b of grid.bits) n += popcount(b);
    expect(n / 32 * 0.4 / (4 / 3 * Math.PI * 8 ** 3)).toBeCloseTo(1, 1);
  });
  it('ignores holes in the surface', async () => {
    const m = ball(), keep = m.pos.length / 9 - 130;
    const holed = { ...m, pos: m.pos.slice(0, keep * 9), mat: m.mat.slice(0, keep) };
    const vol = async (x: typeof m) => { const { grid } = await build(x, 16); let n = 0; for (const b of grid.bits) n += popcount(b); return n; };
    expect(Math.abs(await vol(holed) / await vol(m) - 1)).toBeLessThan(0.06);
  });
  it('keeps walls thinner than a brick', async () => {
    const m = new Builder().tint('#1E5AA8').block([0, 0, 0], [10, 8, 0.1]).build();
    const { result, grid } = await build(m, 20);
    expect(grid.bits.some((b) => b > 0)).toBe(true);
    expect(result.parts.length).toBeGreaterThan(5);
    expect(problems(result, settings())).toEqual([]);
  });
});

describe('building', () => {
  for (const s of [...SIMPLE, ...SAMPLES]) it(`${s.id} is sound, gap-free and in one piece`, async () => {
    expect(signedVolume(s.make())).toBeGreaterThan(0);
    const t = performance.now();
    const { result } = await build(s.make(), s.size);
    console.log(s.name, result.parts.length, 'parts', (performance.now() - t | 0), 'ms', { pieces: result.pieces, hang: result.hanging.reduce((a, b) => a + b, 0), weak: result.weak.length, tips: result.tips, dropped: result.dropped, hollow: result.hollowed });
    expect(problems(result, settings())).toEqual([]);
    expect(result.gaps).toEqual([]);
    expect(result.pieces).toBe(1);
  }, 30000);
  it('carries an overhang', async () => {
    const m = new Builder().tint('#00852B').block([0, 0, 0], [2, 6, 3]).block([0, 5, 0], [9, 7, 3]).build();
    const { result } = await build(m, 18);
    expect(problems(result, settings())).toEqual([]);
    expect(result.pieces).toBe(1);
  });
});
