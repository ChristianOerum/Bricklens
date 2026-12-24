import { COLORS } from '../catalog/colors.ts';
import { PARTS } from '../catalog/parts.ts';
import { lib } from '../lib.ts';
import type { PackResult } from '../engine/types.ts';
import { drawMap } from '../view/map.ts';
import { stepBox, type Thumbs, type Viewer } from '../view/viewer.ts';
import { countParts, type PartCount, type Step } from './steps.ts';

const latin = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, '?');

/** Printable booklet: cover, two steps per page, full parts list. */
export async function makePdf(o: {
  name: string; result: PackResult; colors: Int16Array; steps: Step[]; stepOf: Int32Array; viewer: Viewer; thumbs: Thumbs;
  letter: boolean; progress: (f: number) => void; cancelled: () => boolean;
}): Promise<Blob | null> {
  const { jsPDF } = await lib(() => import('jspdf'));
  const { result: r, colors, steps, stepOf, viewer, thumbs } = o;
  const doc = new jsPDF({ unit: 'mm', format: o.letter ? 'letter' : 'a4', compress: true });
  const PW = doc.internal.pageSize.getWidth(), PH = doc.internal.pageSize.getHeight(), M = 12;
  const text = (s: string, x: number, y: number, size: number, bold = false, grey = false) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(grey ? 90 : 20); doc.text(latin(s), x, y); };
  const painted: PackResult = { ...r, parts: r.parts.map((p, i) => ({ ...p, color: colors[i] })) };
  const many = steps.length > 160, IW = many ? 620 : 860, IH = Math.round(IW * 0.82);
  const bw = (PW - M * 2) * 0.54, bh = bw * 0.82;

  viewer.showBricks({ result: r, colors }, true);
  const cover = PW - M * 2;
  doc.addImage(viewer.snapshot(1200, 1080), 'JPEG', M, 44, cover, cover * 0.9);
  text(o.name, M, 24, 26, true);
  text(`${r.parts.length} parts · ${steps.length} steps · ${(r.W * 0.8).toFixed(1)} × ${(r.D * 0.8).toFixed(1)} × ${(r.H * 0.32).toFixed(1)} cm`.replace(/·/g, '-'), M, 33, 12, false, true);
  text('Unofficial fan design. LEGO® is a trademark of the LEGO Group of companies, which does not sponsor, authorize or endorse it.', M, PH - 9, 7.5, false, true);

  const thumb = (c: PartCount, x: number, y: number, s: number) => doc.addImage(thumbs.get(c.part, COLORS[c.color].hex), 'PNG', x, y, s, s, `${c.part}-${c.color}`, 'FAST');
  const map = document.createElement('canvas'), block = (PH - M * 2) / 2;
  for (let i = 0; i < steps.length; i++) {
    if (o.cancelled()) return null;
    if (i % 2 === 0) doc.addPage();
    const s = steps[i], y = M + (i % 2) * block;
    if (i % 2) { doc.setDrawColor(200); doc.line(M, y - 2, PW - M, y - 2); }
    text(`${i + 1}`, M, y + 9, 24, true);
    text(`Layer ${s.layer}`, M + 8 + String(i + 1).length * 5, y + 9, 11, false, true);
    viewer.showBricks({ result: r, colors, stepOf, step: i }, false);
    doc.addImage(viewer.snapshot(IW, IH, stepBox(r, stepOf, i)), 'JPEG', M, y + 12, bw, bh);
    drawMap(map, r, colors, steps, stepOf, i, 420, 420, 1.6);
    const mw = PW - M * 2 - bw - 5, k = Math.min(mw / map.width, bh / map.height);
    doc.addImage(map.toDataURL('image/jpeg', 0.85), 'JPEG', M + bw + 5, y + 12, map.width * k, map.height * k);
    const list = countParts(painted, s.parts), cols = 7, cell = (PW - M * 2) / cols;
    const roomRows = 2, shown = list.slice(0, cols * roomRows);
    shown.forEach((c, n) => { const x = M + (n % cols) * cell, yy = y + 15 + bh + Math.floor(n / cols) * 13; thumb(c, x, yy, 11); text(`${c.n}x`, x + 12, yy + 5.2, 10, true); text(PARTS[c.part].id, x + 12, yy + 9, 7, false, true); });
    if (list.length > shown.length) text(`+ ${list.length - shown.length} more kinds, see the plan`, PW - M - 44, y + 9, 7.5, false, true);
    if (s.under.length) text(`Dashed orange: push ${s.under.length === 1 ? 'this part' : `these ${s.under.length} parts`} on from below.`, M + 44, y + 9, 8.5, true);
    o.progress((i + 1) / steps.length);
    if (i % 3 === 0) await new Promise((q) => setTimeout(q));
  }
  doc.addPage(); text('All parts', M, M + 8, 20, true);
  let x = M, y = M + 16; const cw = (PW - M * 2) / 3;
  for (const c of countParts(painted)) {
    if (y > PH - M - 14) { y = M + 16; x += cw; if (x > PW - M - cw + 1) { doc.addPage(); x = M; y = M; } }
    thumb(c, x, y, 12); text(`${c.n}x`, x + 13, y + 5, 10, true);
    text(PARTS[c.part].name, x + 24, y + 5, Math.min(8, 8 * (cw - 26) / (PARTS[c.part].name.length * 1.42))); text(`${PARTS[c.part].bl} · ${COLORS[c.color].name}`.replace('·', '-'), x + 13, y + 9.5, 7, false, true); y += 14;
  }
  return doc.output('blob');
}
