import { luma, unit } from './math.js';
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
export function mask({ rgba: a, width: w, height: h }: Frame, r: number, dark = false) {
  const values = new Float32Array(w * h);
  for (let i = 0, j = 0; i < a.length; i += 4, j++)
    values[j] = dark ? Math.min(a[i], a[i + 1], a[i + 2]) : luma(a[i], a[i + 1], a[i + 2]);
  return box(values, w, h, r);
}
export function local(frame: Frame, amount: number, radius: number, dehaze = false) {
  if (!amount) return;
  const a = frame.rgba,
    base = mask(frame, radius, dehaze);
  for (let i = 0, j = 0; i < a.length; i += 4, j++) {
    if (dehaze) {
      const gain = 1 / (1 - amount * unit(base[j]) * 0.75);
      for (let k = i; k < i + 3; k++) a[k] = 1 + (a[k] - 1) * gain;
    } else {
      const delta = (luma(a[i], a[i + 1], a[i + 2]) - base[j]) * amount;
      a[i] += delta;
      a[i + 1] += delta;
      a[i + 2] += delta;
    }
  }
}
