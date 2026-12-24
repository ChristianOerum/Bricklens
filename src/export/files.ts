import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { PARTS, partIndex, turn } from '../catalog/parts.ts';
import { COLORS } from '../catalog/colors.ts';
import { countParts, type Step } from '../instructions/steps.ts';
import type { CellGrid, PackResult, PackSettings, PlacedPart } from '../engine/types.ts';

export function brickLinkXml(r: PackResult): string {
  const rows = countParts(r).map((c) => `<ITEM>\n<ITEMTYPE>P</ITEMTYPE>\n<ITEMID>${PARTS[c.part].bl}</ITEMID>\n<COLOR>${COLORS[c.color].bl}</COLOR>\n<MINQTY>${c.n}</MINQTY>\n</ITEM>`);
  return `<INVENTORY>\n${rows.join('\n')}\n</INVENTORY>\n`;
}

export function partsCsv(r: PackResult): string {
  const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`;
  const rows = countParts(r).map((c) => [c.n, PARTS[c.part].id, PARTS[c.part].bl, PARTS[c.part].name, COLORS[c.color].name, COLORS[c.color].bl].map(q).join(','));
  return '\ufeff' + ['"Quantity","Design number","BrickLink part","Part","Colour","BrickLink colour"', ...rows].join('\r\n') + '\r\n';
}

/** One LDraw line. LDraw has y pointing down and 20 units per stud, 8 per plate. */
export function ldrawLine(p: PlacedPart): string {
  const d = PARTS[p.part], [ox, oz] = turn(d.w, d.d, p.rot, d.origin[0], d.origin[2]);
  const x = (p.x + ox) * 20, y = -(p.y + d.origin[1]) * 8, z = -(p.z + oz) * 20;
  const a = ((p.rot + d.ldTurn) & 3) * (Math.PI / 2), c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a));
  const n = (v: number) => String(v === 0 ? 0 : v);
  return ['1', COLORS[p.color].ld, x, y, z, c, 0, -s, 0, 1, 0, s, 0, c].map((v) => (typeof v === 'number' ? n(v) : v)).join(' ') + ` ${d.ld}.dat`;
}
export function ldraw(r: PackResult, steps: Step[], name: string): string {
  const safe = name.replace(/[\r\n]/g, ' ');
  return [`0 ${safe}`, `0 Name: ${safe}.ldr`, '0 Author: Bricklens', ...steps.flatMap((s) => [...s.parts.map((i) => ldrawLine(r.parts[i])), '0 STEP']), ''].join('\r\n');
}

// ------------------------------------------------------------ project file

export interface Project {
  name: string;
  settings: PackSettings;
  perStep: number; stepDone: number;
  result: PackResult; grid: CellGrid;
}
const u8 = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

export function saveProject(p: Project): Uint8Array {
  const { result: r, grid: g, settings: s } = p;
  // Ids instead of indexes, so files survive catalogue changes.
  const meta = {
    // The app's first name marks project files, so older and newer files both open.
    app: 'studwork', v: 1, name: p.name, perStep: p.perStep, stepDone: p.stepDone,
    settings: { ...s, parts: s.parts.map((i) => PARTS[i].id), colors: s.colors.map((i) => COLORS[i].bl) },
    grid: [g.W, g.D, g.H],
    result: { ...r, parts: r.parts.map((q) => [PARTS[q.part].id, q.rot, q.x, q.y, q.z, COLORS[q.color].bl]), piece: [...r.piece], hanging: [...r.hanging] },
  };
  return zipSync({ 'project.json': strToU8(JSON.stringify(meta)), 'bits.bin': u8(g.bits), 'rgb.bin': g.rgb, 'has.bin': g.has }, { level: 6 });
}

export function openProject(data: Uint8Array): Project {
  const bad = () => new Error('This project file is damaged or was not made by this app.');
  let f: Record<string, Uint8Array>;
  try { f = unzipSync(data); } catch { throw bad(); }
  if (!f['project.json'] || !f['bits.bin']) throw bad();
  const m = JSON.parse(strFromU8(f['project.json']));
  if (m.app !== 'studwork') throw bad();
  if (m.v > 1) throw new Error('This project was saved by a newer version. Reload the page to update.');
  const col = new Map(COLORS.map((c, i) => [c.bl, i])), known = (a: (number | undefined)[]) => a.filter((v): v is number => v !== undefined);
  const [W, D, H] = m.grid;
  const parts: PlacedPart[] = m.result.parts.map((q: [string, number, number, number, number, number]) => {
    const part = partIndex.get(q[0]), color = col.get(q[5]);
    if (part === undefined || color === undefined) throw bad();
    return { part, rot: q[1], x: q[2], y: q[3], z: q[4], color };
  });
  const n = W * D * H;
  if (f['bits.bin'].length !== n * 4 || f['rgb.bin']?.length !== n * 3 || f['has.bin']?.length !== n) throw bad();
  return {
    name: String(m.name), perStep: m.perStep, stepDone: m.stepDone,
    settings: { ...m.settings, parts: known(m.settings.parts.map((i: string) => partIndex.get(i))), colors: known(m.settings.colors.map((i: number) => col.get(i))) },
    grid: { W, D, H, bits: new Uint32Array(f['bits.bin'].slice().buffer), rgb: f['rgb.bin'], has: f['has.bin'] },
    result: { ...m.result, parts, piece: Int32Array.from(m.result.piece), hanging: Uint8Array.from(m.result.hanging) },
  };
}

export function download(name: string, data: string | Uint8Array | Blob, type: string) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data as BlobPart], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export const fileName = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'model';
