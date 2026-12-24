import aruco from 'js-aruco2';
import { lib } from '../lib.ts';

/** Marker sheet, in millimetres from its middle: x to the right, z towards the bottom of the page. */
export const MARK = 26;
export const SHEET = { halfW: 95, halfD: 129.5 };
/** Room for the object: half sizes of the free middle, and the tallest object. */
export interface Room { halfW: number; halfD: number; height: number }
export const ROOM: Room = { halfW: 64, halfD: 98, height: 260 };

const xs = [-82, -41, 0, 41, 82], zs = Array.from({ length: 7 }, (_, i) => -116.5 + (i * 233) / 6);
/** Centres of the 20 markers; the list index is the marker number. */
export const MARKERS: [number, number][] = [
  ...xs.map((x): [number, number] => [x, zs[0]]), ...zs.slice(1, 6).map((z): [number, number] => [82, z]),
  ...xs.slice().reverse().map((x): [number, number] => [x, zs[6]]), ...zs.slice(1, 6).reverse().map((z): [number, number] => [-82, z]),
];
/** Corners of a marker in the order the detector reports them. */
export const cornersOf = (id: number): [number, number][] => {
  const [x, z] = MARKERS[id], h = MARK / 2;
  return [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]];
};

let codes: string[] | null = null;
const code = (id: number) => (codes ??= new aruco.AR.Dictionary('ARUCO_MIP_36h12').codeList)[id];
/** Sheet colours to choose from. The app learns the real shade from each photo, so printers may differ. */
export const SHEET_COLORS = [['White', '#ffffff'], ['Green', '#48b868'], ['Blue', '#4f9ae8'], ['Pink', '#f07ab0']] as const;
/** The colour stops here: most printers cannot reach the edge of the page. A4 is longer than Letter. */
const FILL = { w: 98.5, letter: 133, a4: 143 };
/**
 * What is printed at a spot: 0 = black, 1 = sheet colour, 3 = bare paper on every page size,
 * 4 = depends on the page size, 2 = bare paper or table, -1 = off the sheet.
 */
export function printedAt(x: number, z: number): number {
  if (Math.abs(x) > 109 || Math.abs(z) > 149.5) return -1;
  const ax = Math.abs(x), az = Math.abs(z);
  if (ax > FILL.w) return ax < 103 && az < 137 ? 3 : 2;
  if (az > FILL.letter) return az < FILL.a4 ? 4 : 2;
  if (Math.abs(x) < 69 && Math.abs(z) < 103) return 1;
  for (let i = 0; i < MARKERS.length; i++) {
    const u = (x - MARKERS[i][0]) / MARK + 0.5, v = (z - MARKERS[i][1]) / MARK + 0.5;
    if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
    const a = Math.floor(u * 8), b = Math.floor(v * 8);
    if (a === 0 || b === 0 || a === 7 || b === 7) return 0;
    return code(i)[(b - 1) * 6 + a - 1] === '1' ? 1 : 0;
  }
  return 1;
}

/** Printable sheet as PDF. */
export async function sheetPdf(letter: boolean, color: string = '#ffffff'): Promise<Blob> {
  const { jsPDF } = await lib(() => import('jspdf'));
  const d = new jsPDF({ unit: 'mm', format: letter ? 'letter' : 'a4' }), cx = d.internal.pageSize.getWidth() / 2, cz = d.internal.pageSize.getHeight() / 2;
  if (color !== '#ffffff') { const h = letter ? FILL.letter : FILL.a4; d.setFillColor(color); d.rect(cx - FILL.w, cz - h, FILL.w * 2, h * 2, 'F'); }
  MARKERS.forEach(([x, z], i) => {
    const s = MARK / 8, X = cx + x - MARK / 2, Z = cz + z - MARK / 2;
    d.setFillColor('#000000'); d.rect(X, Z, MARK, MARK, 'F'); d.setFillColor(color);
    for (let b = 0; b < 6; b++) for (let a = 0; a < 6;) { // joined runs print without hairlines
      let n = 0; while (a + n < 6 && code(i)[b * 6 + a + n] === '1') n++;
      if (n) d.rect(X + (a + 1) * s, Z + (b + 1) * s, n * s, s, 'F'); a += n || 1;
    }
  });
  return d.output('blob');
}
