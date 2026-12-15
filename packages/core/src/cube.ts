import { mergeRecipe, type Recipe } from './recipe.js';
export type RGB = [number, number, number];
export interface CubeLut {
  title: string;
  size: number;
  domainMin: RGB;
  domainMax: RGB;
  data: Float32Array;
}
function checkSize(size: number) {
  if (!Number.isInteger(size) || size < 2 || size > 256) throw new Error('Invalid LUT_3D_SIZE');
}
export function validateCube(lut: CubeLut) {
  checkSize(lut.size);
  if (
    lut.data.length !== 3 * lut.size ** 3 ||
    !lut.data.every(Number.isFinite) ||
    !lut.domainMin.every(
      (x, i) => Number.isFinite(x) && Number.isFinite(lut.domainMax[i]) && x < lut.domainMax[i],
    )
  )
    throw new Error('Invalid cube data or domain');
  return lut;
}
export function parseCubeLut(text: string): CubeLut {
  const lut: CubeLut = {
    title: '',
    size: 0,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    data: new Float32Array(),
  };
  let i = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('TITLE ')) {
      lut.title = line
        .slice(6)
        .trim()
        .replace(/^"(.*)"(?:\s*#.*)?$/, '$1');
      continue;
    }
    const parts = line.split('#')[0].trim().split(/\s+/);
    if (parts[0] === 'LUT_3D_SIZE') {
      if (lut.size || parts.length !== 2) throw new Error('Invalid size header');
      lut.size = Number(parts[1]);
      checkSize(lut.size);
      lut.data = new Float32Array(3 * lut.size ** 3);
      continue;
    }
    const domain = parts[0].startsWith('DOMAIN_') ? parts.shift() : null;
    const rgb = parts.map(Number) as RGB;
    if (rgb.length !== 3 || !rgb.every(Number.isFinite)) throw new Error('Invalid cube row');
    if (domain === 'DOMAIN_MIN') lut.domainMin = rgb;
    else if (domain === 'DOMAIN_MAX') lut.domainMax = rgb;
    else if (domain || i >= lut.data.length) throw new Error('Unexpected cube row');
    else {
      lut.data.set(rgb, i);
      i += 3;
    }
  }
  if (i !== lut.data.length) throw new Error('Missing cube rows');
  return validateCube(lut);
}
export function serializeCubeLut(lut: CubeLut) {
  validateCube(lut);
  const rows = [
    'TITLE "' + lut.title.replace(/["\r\n]/g, '') + '"',
    'LUT_3D_SIZE ' + lut.size,
    'DOMAIN_MIN ' + lut.domainMin.join(' '),
    'DOMAIN_MAX ' + lut.domainMax.join(' '),
  ];
  for (let i = 0; i < lut.data.length; i += 3) rows.push(lut.data.subarray(i, i + 3).join(' '));
  return rows.join('\n') + '\n';
}
// A 3D LUT can represent pointwise color only. Red varies fastest in .cube files.
export function bakeRecipeToCubeLut(
  recipe: Recipe,
  applyPointFn: (r: number, g: number, b: number, recipe: Recipe) => ArrayLike<number>,
  size = 33,
): CubeLut {
  checkSize(size);
  const point = mergeRecipe(recipe, {
    geometry: { straighten: 0, crop: { x: 0, y: 0, w: 1, h: 1, aspect: 'free' } },
    detail: { texture: 0, clarity: 0, dehaze: 0, sharpening: 0 },
    effects: { focus: { mode: 'off' }, grain: { amount: 0 }, vignette: { amount: 0 } },
  });
  const data = new Float32Array(3 * size ** 3),
    m = size - 1;
  let i = 0;
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) {
        const rgb = applyPointFn(r / m, g / m, b / m, point);
        for (let c = 0; c < 3; c++) data[i++] = rgb[c];
      }
  return validateCube({ title: recipe.name, size, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data });
}
