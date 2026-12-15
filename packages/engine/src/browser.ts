import type { Recipe, CubeLut } from '@lookroom/core';
import { renderRgba8, type ApplyOptions } from './pipeline.js';
export * from './pipeline.js';
export function applyRecipeToImageData(
  imageData: ImageData,
  recipe: Recipe,
  options: ApplyOptions | CubeLut = {},
): ImageData {
  const { data, width, height } = renderRgba8(
    imageData.data,
    imageData.width,
    imageData.height,
    recipe,
    'domainMin' in options ? { lut: options } : options,
  );
  return new ImageData(data, width, height);
}
export function downscaleImageData(image: ImageData, maxLongEdge = 1600) {
  if (!Number.isInteger(maxLongEdge) || maxLongEdge < 1) throw new RangeError('Invalid proxy size');
  const { width: w, height: h, data } = image;
  const scale = maxLongEdge / Math.max(w, h);
  if (scale >= 1) return image;
  const W = Math.max(1, Math.round(w * scale)),
    H = Math.max(1, Math.round(h * scale));
  const out = new ImageData(W, H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const x0 = Math.round((x * w) / W),
        x1 = Math.round(((x + 1) * w) / W),
        y0 = Math.round((y * h) / H),
        y1 = Math.round(((y + 1) * h) / H);
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) sum += data[4 * (v * w + u) + c];
        out.data[(y * W + x) * 4 + c] = sum / ((x1 - x0) * (y1 - y0));
      }
    }
  return out;
}
export * from './recipes.js';
