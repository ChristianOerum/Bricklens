import { beforeAll, describe, expect, it } from 'vitest';
import { PARTS, TURNED, partIndex, turned } from '../src/catalog/parts.ts';
import { COLORS } from '../src/catalog/colors.ts';
import { SAMPLES } from '../src/import/samples.ts';
import { countParts, makeSteps } from '../src/instructions/steps.ts';
import { brickLinkXml, ldraw, ldrawLine, openProject, partsCsv, saveProject } from '../src/export/files.ts';
import type { PackResult, CellGrid } from '../src/engine/types.ts';
import { build, settings } from './helpers.ts';

let r: PackResult, grid: CellGrid;
beforeAll(async () => { ({ result: r, grid } = await build(SAMPLES[2].make(), 22)); }, 30000);

describe('instructions', () => {
  it('use every part exactly once and never build on air', () => {
    for (const size of [8, 20, 1e9]) {
      const steps = makeSteps(r, size), seen = new Set<number>();
      for (const s of steps) { for (const i of s.parts) { expect(seen.has(i)).toBe(false); seen.add(i); } }
      expect(seen.size).toBe(r.parts.length);
    }
    // Replay the build part by part: each must hold on to something that is already there.
    const steps = makeSteps(r, 12), studs = new Set<string>(), socks = new Set<string>();
    for (const s of steps) for (const i of s.parts) {
      const p = r.parts[i], t = turned(p.part, p.rot);
      const stands = p.y === 0 || t.sockets.some(([a, b]) => studs.has([p.x + a, p.y, p.z + b].join())), hangs = t.studs.some(([a, b]) => socks.has([p.x + a, p.y + t.h, p.z + b].join()));
      expect(s.under.includes(i) ? hangs : stands).toBe(true);
      for (const [a, b] of t.studs) studs.add([p.x + a, p.y + t.h, p.z + b].join());
      for (const [a, b] of t.sockets) socks.add([p.x + a, p.y, p.z + b].join());
    }
    const ys = steps.map((s) => s.y); expect(ys).toEqual(ys.slice().sort((a, b) => a - b));
  });
});

describe('files', () => {
  it('list the same quantities everywhere', () => {
    const total = countParts(r).reduce((a, c) => a + c.n, 0);
    expect(total).toBe(r.parts.length);
    const xml = brickLinkXml(r);
    expect([...xml.matchAll(/<MINQTY>(\d+)</g)].reduce((a, m) => a + +m[1], 0)).toBe(total);
    expect(xml.startsWith('<INVENTORY>')).toBe(true);
    expect(partsCsv(r).trim().split('\r\n').slice(1).reduce((a, l) => a + +l.split(',')[0].replace(/"/g, ''), 0)).toBe(total);
    expect(ldraw(r, makeSteps(r, 20), 'x').split('\r\n').filter((l) => l.startsWith('1 ')).length).toBe(total);
  });
  it('survive saving and opening', () => {
    const p = openProject(saveProject({ name: 'Test', settings: settings(), perStep: 12, stepDone: 3, result: r, grid }));
    expect(p.result.parts).toEqual(r.parts); expect(p.grid.bits).toEqual(grid.bits); expect(p.settings).toEqual(settings()); expect(p.stepDone).toBe(3);
    expect(() => openProject(new Uint8Array([1, 2, 3]))).toThrow(/damaged/);
  });
});

/** LDraw stud positions read from the official part files. */
const STUDS: Record<string, [number, number, number][]> = {
  '2420': [[0, 0, 0], [20, 0, 0], [0, 0, 20]], '2357': [[0, 0, 0], [20, 0, 0], [0, 0, 20]],
  '26601': [[10, 0, 10], [-10, 0, 10], [-10, 0, -10]], '3045': [[0, 0, 0]], '3046': [[0, 0, 0], [20, 0, 0], [0, 0, -20]],
  '3684': [[10, 0, 0], [-10, 0, 0]], '3665': [[0, 0, 0], [0, 0, -20]],
  '3001': [-30, -10, 10, 30].flatMap((x) => [-10, 10].map((z): [number, number, number] => [x, 0, z])),
};
/** A low point of the body, on the falling side. */
const LOW: Record<string, [number, number, number]> = { '3040': [0, 20, -30], '4286': [0, 20, -50], '60477': [0, 20, -70], '54200': [0, -4, -10], '11477': [0, -4, -20], '50950': [0, 20, -30], '61678': [0, 20, -40], '37352': [0, 20, -10] };

describe('LDraw positions match the official part files', () => {
  const place = (line: string, v: number[]) => { const n = line.split(' ').slice(2, 14).map(Number); return [0, 1, 2].map((i) => n[i] + n[3 + i * 3] * v[0] + n[4 + i * 3] * v[1] + n[5 + i * 3] * v[2]); };
  for (const [id, studs] of Object.entries(STUDS)) it(`studs of ${id}`, () => {
    for (const t of TURNED[partIndex.get(id)!]) {
      const p = { part: t.part, rot: t.rot, x: 3, y: 5, z: 2, color: 0 };
      const mine = t.studs.map(([a, b]) => [(p.x + a + 0.5) * 20, -(p.y + t.h) * 8, -(p.z + b + 0.5) * 20].join()).sort();
      expect(studs.map((s) => place(ldrawLine(p), s).join()).sort()).toEqual(mine);
    }
  });
  for (const [id, low] of Object.entries(LOW)) it(`falling side of ${id}`, () => {
    for (const t of TURNED[partIndex.get(id)!]) {
      const d = PARTS[t.part], got = place(ldrawLine({ part: t.part, rot: t.rot, x: 0, y: 0, z: 0, color: 0 }), low);
      const [X, Z] = [[d.w / 2, d.d], [d.d, d.w / 2], [d.w / 2, 0], [0, d.w / 2]][t.rot];
      expect(got.map((v) => v + 0)).toEqual([X * 20, -0.5 * 8, -Z * 20].map((v) => v + 0));
    }
  });
  it('has unique numbers and colours', () => {
    expect(new Set(PARTS.map((p) => p.id)).size).toBe(PARTS.length);
    expect(new Set(COLORS.map((c) => c.bl)).size).toBe(COLORS.length); expect(new Set(COLORS.map((c) => c.ld)).size).toBe(COLORS.length);
  });
});
