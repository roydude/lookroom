import { channels, validateCube, wheels, type Recipe, type CubeLut } from '@lookroom/core';
import { linearToSrgb, srgbToLinear, luma, unit, smooth } from './math.js';

function hueChannel(h: number) {
  if (h >= 360) h -= 360;
  return unit(Math.abs(h - 180) / 60 - 1);
}
export function mixer(recipe: Recipe) {
  const edits = channels.map((k) => recipe.hsl[k]);
  if (edits.every((v) => !v.h && !v.s && !v.l)) return null;
  const centers = [0, 30, 60, 120, 180, 240, 280, 320, 360];
  const table = new Float32Array(3601 * 3);
  for (let j = 0; j <= 3600; j++) {
    const h = j / 10;
    let i = 0;
    while (h > centers[i + 1]) i++;
    const t = 0.5 - 0.5 * Math.cos((Math.PI * (h - centers[i])) / (centers[i + 1] - centers[i]));
    const a = edits[i],
      b = edits[(i + 1) % 8];
    table[j * 3] = (a.h + (b.h - a.h) * t) * 0.45;
    table[j * 3 + 1] = (a.s + (b.s - a.s) * t) * 0.01;
    table[j * 3 + 2] = (a.l + (b.l - a.l) * t) * 0.01;
  }
  return (a: Float32Array, i: number) => {
    const r = linearToSrgb(unit(a[i])),
      g = linearToSrgb(unit(a[i + 1])),
      b = linearToSrgb(unit(a[i + 2]));
    const hi = Math.max(r, g, b),
      lo = Math.min(r, g, b),
      d = hi - lo;
    if (d < 1e-7) return;
    let h = 60 * (hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d);
    if (h < 0) h += 360;
    const j = Math.round(h * 10) * 3;
    if (!table[j] && !table[j + 1] && !table[j + 2]) return;
    const l = (hi + lo) * 0.5,
      s = d / (1 - Math.abs(2 * l - 1));
    h += table[j];
    if (h < 0) h += 360;
    if (h >= 360) h -= 360;
    const light = l + table[j + 2] * Math.min(l, 1 - l) * Math.min(1, d * 10);
    const shift = table[j + 1];
    const saturation = s + s * shift * (shift > 0 ? (1 - s) * (1 - 0.6 * s) : 1);
    const chroma = (1 - Math.abs(2 * light - 1)) * unit(saturation);
    const base = light - 0.5 * chroma;
    a[i] = srgbToLinear(base + chroma * hueChannel(h));
    a[i + 1] = srgbToLinear(base + chroma * hueChannel(h + 240));
    a[i + 2] = srgbToLinear(base + chroma * hueChannel(h + 120));
  };
}
export function grading(recipe: Recipe) {
  const tones = wheels.map((k) => recipe.colorGrading[k]);
  if (tones.every((t) => !t.sat && !t.lum)) return null;
  const table = new Float32Array(4097 * 3);
  for (let j = 0; j <= 4096; j++) {
    const y = j / 4096,
      sh = 1 - smooth((y - 0.08) / 0.45),
      hi = smooth((y - 0.53) / 0.45);
    const weights = [sh, 1 - sh - hi, hi];
    for (let c = 0; c < 3; c++)
      for (let k = 0; k < 3; k++) {
        const { hue, sat, lum } = tones[k];
        table[3 * j + c] +=
          weights[k] *
          4 *
          y *
          (1 - y) *
          (lum * 0.002 + 0.32 * (hueChannel(hue + [0, 240, 120][c]) - 0.5) * sat * 0.01);
      }
  }
  return (a: Float32Array, i: number) => {
    const j = 3 * Math.round(linearToSrgb(unit(luma(a[i], a[i + 1], a[i + 2]))) * 4096);
    for (let c = 0; c < 3; c++) a[i + c] = srgbToLinear(unit(linearToSrgb(unit(a[i + c])) + table[j + c]));
  };
}
// Sort fractional coordinates and their strides to choose one of six tetrahedra.
export function tetrahedral(lut: CubeLut, intensity: number) {
  validateCube(lut);
  const { data, size, domainMin: min, domainMax: max } = lut,
    n = size - 1;
  const scales = min.map((v, i) => n / (max[i] - v));
  return (a: Float32Array, i: number) => {
    const x = Math.min(n, Math.max(0, (linearToSrgb(unit(a[i])) - min[0]) * scales[0]));
    const y = Math.min(n, Math.max(0, (linearToSrgb(unit(a[i + 1])) - min[1]) * scales[1]));
    const z = Math.min(n, Math.max(0, (linearToSrgb(unit(a[i + 2])) - min[2]) * scales[2]));
    const ix = Math.min(n - 1, x | 0),
      iy = Math.min(n - 1, y | 0),
      iz = Math.min(n - 1, z | 0);
    let u = x - ix,
      v = y - iy,
      w = z - iz,
      du = 3,
      dv = 3 * size,
      dw = 3 * size * size,
      tmp;
    if (u < v) {
      tmp = u;
      u = v;
      v = tmp;
      tmp = du;
      du = dv;
      dv = tmp;
    }
    if (v < w) {
      tmp = v;
      v = w;
      w = tmp;
      tmp = dv;
      dv = dw;
      dw = tmp;
    }
    if (u < v) {
      tmp = u;
      u = v;
      v = tmp;
      tmp = du;
      du = dv;
      dv = tmp;
    }
    const start = 3 * (ix + size * (iy + size * iz));
    for (let k = 0; k < 3; k++) {
      const p = start + k;
      const value =
        (1 - u) * data[p] + (u - v) * data[p + du] + (v - w) * data[p + du + dv] + w * data[p + du + dv + dw];
      a[i + k] += intensity * (srgbToLinear(value) - a[i + k]);
    }
  };
}
export function selective(a: Float32Array, recipe: Recipe, lut?: CubeLut) {
  const mix = mixer(recipe),
    grade = grading(recipe),
    cube = lut && recipe.lut.intensity ? tetrahedral(lut, recipe.lut.intensity) : null;
  const sat = recipe.color.saturation * 0.01,
    vib = recipe.color.vibrance * 0.01;
  if (!mix && !grade && !cube && !sat && !vib) return;
  for (let i = 0; i < a.length; i += 4) {
    if (mix) mix(a, i);
    if (grade) grade(a, i);
    if (cube) cube(a, i);
    if (sat || vib) {
      const r = a[i],
        g = a[i + 1],
        b = a[i + 2],
        y = luma(r, g, b);
      const max = Math.max(r, g, b),
        min = Math.min(r, g, b);
      const muted = 1 - unit((max - min) / (max + 0.02));
      const warm = smooth((r - b) * 8) * smooth((r - g + 0.02) * 10);
      const requested = (1 + vib * muted * muted * (1 - 0.7 * warm)) * (1 + sat);
      // Limit positive saturation to remaining RGB headroom around luminance.
      const room = Math.max(0, Math.min((1 - max) / Math.max(max - y, 1e-6), min / Math.max(y - min, 1e-6)));
      const gain = requested <= 1 ? requested : 1 + ((requested - 1) * room) / (room + requested - 1);
      a[i] = y + (r - y) * gain;
      a[i + 1] = y + (g - y) * gain;
      a[i + 2] = y + (b - y) * gain;
    }
  }
}
