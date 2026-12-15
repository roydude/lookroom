import { luma, unit, linearToSrgb, srgbToLinear } from './math.js';
import type { Frame } from './geometry.js';
// Running sums with clipped windows: constant work per pixel independent of radius.
function box(a: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(a.length),
    sums = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const offset = y * w;
    let sum = 0;
    for (let x = 0; x < Math.min(w, r); x++) sum += a[offset + x];
    for (let x = 0; x < w; x++) {
      if (x + r < w) sum += a[offset + x + r];
      if (x > r) sum -= a[offset + x - r - 1];
      tmp[offset + x] = sum / (Math.min(x + r + 1, w) - Math.max(0, x - r));
    }
  }
  for (let y = 0; y < Math.min(h, r); y++) for (let x = 0; x < w; x++) sums[x] += tmp[y * w + x];
  for (let y = 0; y < h; y++) {
    const count = Math.min(y + r + 1, h) - Math.max(0, y - r);
    for (let x = 0; x < w; x++) {
      if (y + r < h) sums[x] += tmp[(y + r) * w + x];
      if (y > r) sums[x] -= tmp[(y - r - 1) * w + x];
      a[y * w + x] = sums[x] / count;
    }
  }
  return a;
}
export function mask({ rgba: a, width: w, height: h }: Frame, r: number) {
  const values = new Float32Array(w * h);
  for (let i = 0, j = 0; i < a.length; i += 4, j++)
    values[j] = linearToSrgb(unit(luma(a[i], a[i + 1], a[i + 2])));
  return box(box(values, w, h, r), w, h, r);
}
export function local(frame: Frame, amount: number, radius: number, dehaze = false) {
  if (!amount) return;
  const a = frame.rgba,
    base = mask(frame, radius);
  for (let i = 0, j = 0; i < a.length; i += 4, j++) {
    const y = luma(a[i], a[i + 1], a[i + 2]);
    if (y <= 1e-5 || y >= 1) continue;
    const x = linearToSrgb(y);
    const d = x - base[j];
    // Suppress large steps across silhouettes, preserve small surface texture.
    const edge = d / (1 + 160 * d * d);
    const envelope = 4 * x * (1 - x);
    const delta = amount * envelope * (dehaze ? (x - 0.58) * 0.35 + edge * 0.5 : edge);
    const gain = Math.max(0.75, Math.min(1.35, (x + delta) / x));
    const ratio = Math.min(srgbToLinear(unit(x * gain)) / y, 1 / Math.max(a[i], a[i + 1], a[i + 2]));
    a[i] *= ratio;
    a[i + 1] *= ratio;
    a[i + 2] *= ratio;
  }
}
