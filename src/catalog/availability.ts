import { PARTS } from './parts.ts';
import { COLORS } from './colors.ts';

/**
 * Which part and colour combinations were really made. Filled from
 * `availability.json` when that file has been generated; otherwise unknown.
 */
let table: Uint8Array | null = null;

export function setAvailability(data: Record<string, number[]> | null) {
  if (!data || !Object.keys(data).length) { table = null; return; }
  table = new Uint8Array(PARTS.length * COLORS.length);
  const byBl = new Map(COLORS.map((c, i) => [c.bl, i]));
  PARTS.forEach((p, i) => {
    for (const bl of data[p.id] ?? []) { const c = byBl.get(bl); if (c !== undefined) table![i * COLORS.length + c] = 1; }
  });
}
export const availabilityKnown = () => table !== null;
export const isMade = (part: number, color: number) => !table || table[part * COLORS.length + color] === 1;
