import { describe, expect, it } from 'vitest';
import { GROUPS, PARTS, PRESETS } from '../src/catalog/parts.ts';
import { COLORS } from '../src/catalog/colors.ts';
import { SAMPLES } from '../src/import/samples.ts';
import { build, everyPart, problems, settings } from './helpers.ts';

const duck = SAMPLES[0].make();
describe('switching parts and colours off', () => {
  for (const g of GROUPS) it.concurrent(`without ${g.name}`, async () => {
    const o = { parts: everyPart.filter((i) => PARTS[i].group !== g.id) };
    const { result } = await build(duck, 18, o);
    expect(problems(result, settings(o))).toEqual([]);
    expect(result.gaps.length).toBe(0);
    // A sheet one brick thick cannot interlock without plates; the app has to say so.
    if (g.id === 'plate') expect(result.pieces === 1 || result.suggestions.includes('3023')).toBe(true);
    else expect(result.pieces).toBe(1);
  }, 40000);
  for (const p of PRESETS) it.concurrent(`preset ${p.name}`, async () => {
    const o = { parts: everyPart.filter((i) => p.test(PARTS[i])) };
    const { result } = await build(duck, 18, o);
    expect(problems(result, settings(o))).toEqual([]);
    expect(result.pieces).toBe(1);
  }, 40000);
  it('bricks only, no plates', async () => {
    const o = { parts: everyPart.filter((i) => PARTS[i].group === 'brick') };
    const { result } = await build(duck, 18, o);
    expect(problems(result, settings(o))).toEqual([]);
    expect(result.gaps.length).toBe(0);
    expect(result.parts.every((p) => p.y % 3 === 0)).toBe(true);
  }, 40000);
  it('reports gaps and a fix when nothing small is on', async () => {
    const o = { parts: everyPart.filter((i) => ['3020', '3001', '3003'].includes(PARTS[i].id)) };
    const { result } = await build(duck, 18, o);
    expect(problems(result, settings(o))).toEqual([]);
    expect(result.gaps.length).toBeGreaterThan(0);
    expect(result.suggestions).toContain('3024');
  }, 40000);
  it('two colours only', async () => {
    const o = { colors: [COLORS.findIndex((c) => c.name === 'Red'), COLORS.findIndex((c) => c.name === 'White')] };
    const { result } = await build(duck, 18, o);
    expect(problems(result, settings(o))).toEqual([]);
  }, 40000);
  it('limits the number of colours', async () => {
    const { result } = await build(SAMPLES[2].make(), 20, { maxColors: 3 });
    expect(new Set(result.parts.map((p) => p.color)).size).toBeLessThanOrEqual(3);
  }, 40000);
});
