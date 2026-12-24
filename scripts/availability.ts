/**
 * Turns parts data into public/availability.json, which tells the app which part and colour
 * combinations were really made.
 *
 *   node scripts/availability.ts <folder with elements.csv and colors.csv>
 *
 * Expected columns: elements.csv has part_num and color_id, colors.csv has id and name
 * (the layout Rebrickable describes for its downloads). Check the terms of the data before you use it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { COLORS } from '../src/catalog/colors.ts';
import { PARTS } from '../src/catalog/parts.ts';

function rows(file: string): Record<string, string>[] {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), out: string[][] = [[]]; let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; } else if (c === '"') quoted = true;
    else if (c === ',') { out[out.length - 1].push(cell); cell = ''; } else if (c === '\n') { out[out.length - 1].push(cell); cell = ''; out.push([]); } else if (c !== '\r') cell += c;
  }
  if (cell || out[out.length - 1].length) out[out.length - 1].push(cell);
  const [head, ...rest] = out.filter((r) => r.length > 1); return rest.map((r) => Object.fromEntries(head.map((h, i) => [h.trim().toLowerCase(), r[i] ?? ''])));
}

const dir = process.argv[2]; if (!dir) { console.error('Usage: node scripts/availability.ts <folder with elements.csv and colors.csv>'); process.exit(1); }
const plain = (s: string) => s.toLowerCase().replace(/grey/g, 'gray').replace(/[^a-z]/g, ''), byName = new Map(COLORS.map((c) => [plain(c.name), c.bl])), colorOf = new Map<string, number>();
for (const r of rows(join(dir, 'colors.csv'))) { const bl = byName.get(plain(r.name)); if (bl !== undefined) colorOf.set(r.id, bl); }
const lost = COLORS.filter((c) => ![...colorOf.values()].includes(c.bl)).map((c) => c.name);

// The same part is listed under slightly different numbers (3245, 3245a, 3245b, 3245c); any of them counts.
const base = (s: string) => /^\d+/.exec(s)?.[0] ?? s, mine = new Map<string, Set<string>>();
for (const p of PARTS) for (const n of [p.id, p.bl, p.ld].map(base)) (mine.get(n) ?? mine.set(n, new Set()).get(n)!).add(p.id);
const made = new Map(PARTS.map((p) => [p.id, new Set<number>()]));
for (const r of rows(join(dir, 'elements.csv'))) {
  const c = colorOf.get(r.color_id); if (c === undefined || !/^\d+[a-z]?$/.test(r.part_num)) continue; // skips printed versions such as 3005pr0001
  for (const id of mine.get(base(r.part_num)) ?? []) made.get(id)!.add(c);
}
const none = PARTS.filter((p) => !made.get(p.id)!.size);
if (none.length > PARTS.length / 2) { console.error('Most parts were not found. Are these the right files? Nothing was written.'); process.exit(1); }
const file = join(import.meta.dirname, '..', 'public', 'availability.json');
// A part with no data at all is treated as available in every colour rather than as never made.
writeFileSync(process.argv[3] ?? file, JSON.stringify(Object.fromEntries(PARTS.map((p) => [p.id, made.get(p.id)!.size ? [...made.get(p.id)!].sort((a, b) => a - b) : COLORS.map((c) => c.bl)]))));
console.log(`${PARTS.length - none.length} of ${PARTS.length} parts matched.`, none.length ? `No data for: ${none.map((p) => `${p.name} (${p.id})`).join(', ')}.` : '', lost.length ? `Colours not found by name: ${lost.join(', ')}.` : '');
