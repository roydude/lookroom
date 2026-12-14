import type { Recipe } from '@lookroom/core';
export const unit = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (x: number) => {
  const t = unit(x);
  return t * t * (3 - 2 * t);
};
export const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
export const srgbToLinear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
export const linearToSrgb = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
export const decoded = Float32Array.from({ length: 256 }, (_, i) => srgbToLinear(Math.fround(i / 255)));
export function decode(x: number) {
  const i = Math.round(x * 255);
  return Math.fround(i / 255) === x ? decoded[i] : srgbToLinear(x);
}
// Compose Bradford adaptation in linear sRGB: M^-1 diag(L,M,S) M,
// where M = Bradford * sRGB-to-XYZ (D65). Positive tint suppresses green.
export function adaptation({ temperature, tint }: Recipe['color'], exposure: number) {
  const M = [
    0.42272529, 0.49134532, 0.02735794, 0.05569978, 0.96153405, 0.02318381, 0.02138264, 0.08764187,
    0.98050813,
  ];
  const [a, b, c, d, e, f, g, h, i] = M;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const inv = [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ];
  const gains = [
    2 ** (0.002 * temperature + 0.0006 * tint),
    2 ** (-0.0005 * temperature - 0.002 * tint),
    2 ** (-0.006 * temperature + 0.001 * tint),
  ];
  return Float32Array.from(M, (_, j) => {
    const row = Math.floor(j / 3) * 3,
      col = j % 3;
    let x = 0;
    for (let k = 0; k < 3; k++) x += inv[row + k] * gains[k] * M[k * 3 + col];
    return (x / det) * 2 ** exposure;
  });
}
// Monotone piecewise cubic Hermite. The Fritsch-Carlson slope limiter
// applies to each interval, including flat runs and local extrema.
export function spline(points: [number, number][]) {
  const n = points.length;
  const d = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const m = points.map((_, i) =>
    i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2,
  );
  for (let i = 0; i < n - 1; i++) {
    if (!d[i]) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const scale = 3 / Math.hypot(m[i] / d[i], m[i + 1] / d[i]);
    if (scale < 1) {
      m[i] *= scale;
      m[i + 1] *= scale;
    }
  }
  return (x: number) => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n - 1][0]) return points[n - 1][1];
    let i = 0;
    while (x > points[i + 1][0]) i++;
    const [x0, y0] = points[i],
      span = points[i + 1][0] - x0,
      t = (x - x0) / span;
    return y0 + (points[i + 1][1] - y0) * smooth(t) + span * t * (1 - t) * ((1 - t) * m[i] - t * m[i + 1]);
  };
}
export function curveFn(points: [number, number][]) {
  if (
    points.length === 2 &&
    points[0][0] === 0 &&
    points[0][1] === 0 &&
    points[1][0] === 1 &&
    points[1][1] === 1
  )
    return null;
  const f = spline(points);
  const table = Float32Array.from({ length: 4097 }, (_, i) => f(i / 4096));
  return (x: number) => {
    const p = unit(x) * 4096,
      i = Math.min(p | 0, 4095);
    return table[i] + (table[i + 1] - table[i]) * (p - i);
  };
}

// Monotonic transfer: an entire bin is exact when both endpoints quantize
// identically. At byte boundaries evaluate the IEC function at full precision.
const quantize = (x: number) => Math.round(Math.fround(linearToSrgb(x)) * 255);
const encoded = Uint8Array.from({ length: 65538 }, (_, i) => quantize(i / 65536));
export function encodeByte(x: number) {
  const i = (x * 65536) | 0;
  return encoded[i] === encoded[i + 1] ? encoded[i] : quantize(x);
}
