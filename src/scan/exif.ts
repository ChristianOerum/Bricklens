/** Lens details from a JPEG's camera data, so photos taken with different lenses are not mixed. Empty if there are none. */
export function lensOf(buf: ArrayBuffer): string {
  try {
    const d = new DataView(buf); if (d.getUint16(0) !== 0xffd8) return '';
    for (let p = 2; p + 4 < d.byteLength;) {
      const mark = d.getUint16(p), len = d.getUint16(p + 2);
      if (mark === 0xffe1 && d.getUint32(p + 4) === 0x45786966) {
        const b = p + 10, le = d.getUint16(b) === 0x4949, u16 = (o: number) => d.getUint16(b + o, le), u32 = (o: number) => d.getUint32(b + o, le);
        const find = (dir: number, tag: number) => { for (let i = 0, n = u16(dir); i < n; i++) if (u16(dir + 2 + i * 12) === tag) return dir + 2 + i * 12; return -1; };
        const sub = find(u32(4), 0x8769); if (sub < 0) return ''; const dir = u32(sub + 8), f = find(dir, 0x920a), eq = find(dir, 0xa405);
        const at = f < 0 ? 0 : u32(f + 8);
        return `${f < 0 ? '' : (u32(at) / u32(at + 4)).toFixed(2)}/${eq < 0 ? '' : u16(eq + 8)}`;
      }
      if ((mark & 0xff00) !== 0xff00 || mark === 0xffda) return ''; p += 2 + len;
    }
  } catch { /* cut short or damaged: treat as unknown */ }
  return '';
}
