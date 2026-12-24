/** Solid brick colours with BrickLink and LDraw codes. */
export interface ColorDef { name: string; hex: string; bl: number; ld: number; on: boolean }

const row = (name: string, hex: string, bl: number, ld: number, on = true): ColorDef => ({ name, hex, bl, ld, on });

export const COLORS: ColorDef[] = [
  row('White', '#F4F4F4', 1, 15), row('Light Bluish Gray', '#969696', 86, 71),
  row('Dark Bluish Gray', '#646464', 85, 72), row('Black', '#1B2A34', 11, 0),
  row('Tan', '#D7BA8C', 2, 19), row('Dark Tan', '#897D62', 69, 28),
  row('Light Nougat', '#FFC995', 90, 78), row('Nougat', '#BB805A', 28, 92),
  row('Medium Nougat', '#AA7D55', 150, 84), row('Reddish Brown', '#5F3109', 88, 70),
  row('Dark Brown', '#352100', 120, 308), row('Dark Orange', '#91501C', 68, 484),
  row('Orange', '#D67923', 4, 25), row('Bright Light Orange', '#FCAC00', 110, 191),
  row('Yellow', '#FAC80A', 3, 14), row('Bright Light Yellow', '#FFEC6C', 103, 226),
  row('Yellowish Green', '#E2F99A', 158, 326, false), row('Lime', '#A5CA18', 34, 27),
  row('Bright Green', '#58AB41', 36, 10), row('Green', '#00852B', 6, 2),
  row('Dark Green', '#00451A', 80, 288), row('Olive Green', '#77774E', 155, 330),
  row('Sand Green', '#708E7C', 48, 378), row('Dark Turquoise', '#069D9F', 39, 3),
  row('Light Aqua', '#D3F2EA', 152, 323, false), row('Medium Azure', '#68C3E2', 156, 322),
  row('Dark Azure', '#469BC3', 153, 321), row('Bright Light Blue', '#9DC3F7', 105, 212),
  row('Medium Blue', '#7396C8', 42, 73), row('Blue', '#1E5AA8', 7, 1),
  row('Dark Blue', '#19325A', 63, 272), row('Sand Blue', '#70819A', 55, 379),
  row('Lavender', '#CDA4DE', 154, 31), row('Medium Lavender', '#A06EB9', 157, 30, false),
  row('Dark Purple', '#441A91', 89, 85), row('Magenta', '#901F76', 71, 26),
  row('Dark Pink', '#D3359D', 47, 5), row('Bright Pink', '#FF9ECD', 104, 29),
  row('Coral', '#FF6D77', 220, 353), row('Red', '#B40000', 5, 4), row('Dark Red', '#720012', 59, 320),
];

export const hexToRgb = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
