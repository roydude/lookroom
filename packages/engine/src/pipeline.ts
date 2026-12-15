import { assertDimensions, type CubeLut, type Recipe } from '@lookroom/core';
import {
  unit,
  smooth,
  luma,
  adaptation,
  decode,
  decoded,
  encodeByte,
  linearToSrgb,
  srgbToLinear,
  curveFn,
} from './math.js';
import { applyFocus, type SubjectMask } from './focus.js';
import { geometryMap, geometry, type Frame } from './geometry.js';
import { mask, local } from './local.js';
import { selective } from './selective.js';
export { srgbToLinear, linearToSrgb, spline } from './math.js';
export type { Frame } from './geometry.js';
export { geometryMap } from './geometry.js';
export { focusBlurMap, type SubjectMask } from './focus.js';
export interface PipelineOptions {
  subjectMask?: SubjectMask;
  depthMap?: SubjectMask;
  lut?: CubeLut;
}
export type ApplyOptions = PipelineOptions;
function globalTone(a: Float32Array, r: Recipe) {
  if (!r.color.temperature && !r.color.tint) {
    if (!r.light.exposure) return;
    const gain = 2 ** r.light.exposure;
    for (let i = 0; i < a.length; i += 4) {
      a[i] *= gain;
      a[i + 1] *= gain;
      a[i + 2] *= gain;
    }
    return;
  }
  const m = adaptation(r.color, r.light.exposure);
  for (let i = 0; i < a.length; i += 4) {
    const red = a[i],
      g = a[i + 1],
      b = a[i + 2];
    a[i] = red * m[0] + g * m[1] + b * m[2];
    a[i + 1] = red * m[3] + g * m[4] + b * m[5];
    a[i + 2] = red * m[6] + g * m[7] + b * m[8];
  }
}
function recover(frame: Frame, r: Recipe, radius: number) {
  const a = frame.rgba,
    { highlights, shadows, whites, blacks, contrast } = r.light;
  const master = curveFn(r.curves.luma),
    red = curveFn(r.curves.red),
    green = curveFn(r.curves.green),
    blue = curveFn(r.curves.blue);
  const base = highlights || shadows ? mask(frame, radius) : null;
  if (
    !base &&
    !whites &&
    !blacks &&
    !contrast &&
    !master &&
    !red &&
    !green &&
    !blue &&
    !r.light.exposure &&
    !r.color.temperature &&
    !r.color.tint
  )
    return;
  for (let i = 0; i < a.length; i += 4) {
    const y = luma(a[i], a[i + 1], a[i + 2]);
    const x = linearToSrgb(unit(y));
    let t = x;
    if (base) {
      const d = base[i >> 2] - x;
      const guide = x + d / (1 + 400 * d * d);
      t +=
        shadows * 0.002 * smooth((y - 0.015) / 0.06) * (1 - smooth((guide - 0.24) / 0.42)) +
        highlights * 0.0019 * smooth((guide - 0.46) / 0.54);
    }
    t +=
      whites * 0.0016 * smooth((x - 0.65) / 0.35) +
      blacks * 0.0015 * (1 - smooth(x / 0.39)) +
      contrast * 0.01 * x * (1 - x) * (x - 0.46);
    if (master) t = master(t);
    // Scale linear RGB together. Fade out the gain near the noise floor.
    // An untouched luminance must remain exact. A transfer-function round
    // trip can otherwise toggle highlight compression by a rounding bit.
    const target = t === x ? unit(y) : srgbToLinear(unit(t));
    const ratio = 1 + (target / Math.max(y, 1e-5) - 1) * smooth(y / 0.005);
    const peak = ratio * Math.max(a[i], a[i + 1], a[i + 2]);
    // Roll saturated peaks off together. Only very bright luminance can
    // mix towards neutral, so a single hot red channel never washes out food.
    let gain = ratio,
      white = 0;
    if (peak > 0.88 && (peak > 1 || highlights < 0 || ratio > 1 || r.light.exposure > 0)) {
      const over = peak - 0.88;
      const shoulder = 0.88 + over / Math.sqrt(1 + (over / 0.12) ** 2);
      const neutral = smooth((target - 0.88) / 0.12);
      gain *= (shoulder / peak) * (1 - neutral);
      white = target * neutral;
    }
    const R = a[i] * gain + white,
      G = a[i + 1] * gain + white,
      B = a[i + 2] * gain + white;
    a[i] = red ? srgbToLinear(red(linearToSrgb(unit(R)))) : R;
    a[i + 1] = green ? srgbToLinear(green(linearToSrgb(unit(G)))) : G;
    a[i + 2] = blue ? srgbToLinear(blue(linearToSrgb(unit(B)))) : B;
  }
}
function noise(x: number, y: number, seed: number) {
  let n = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77) ^ Math.imul(seed, 0xc2b2ae3d);
  // Avalanche both coordinates so adjacent rows do not share a repeating XOR pattern.
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296 - 0.5;
}
function valueNoise(x: number, y: number, seed: number) {
  const gx = Math.floor(x),
    gy = Math.floor(y);
  const u = smooth(x - gx),
    v = smooth(y - gy);
  const top = noise(gx, gy, seed) * (1 - u) + noise(gx + 1, gy, seed) * u;
  const bottom = noise(gx, gy + 1, seed) * (1 - u) + noise(gx + 1, gy + 1, seed) * u;
  return top + (bottom - top) * v;
}
function finish(frame: Frame, original: Float32Array, r: Recipe, bytes?: Uint8ClampedArray) {
  const { rgba: a, width: w, height: h } = frame,
    { grain, vignette: v } = r.effects;
  const scale = 1 + grain.size * 0.03;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      let gain = 1,
        grainValue = 0;
      if (grain.amount) {
        const coarse = valueNoise(x / scale, y / scale, grain.seed),
          fine = noise(x, y, grain.seed + 1),
          luminance = unit(luma(a[i], a[i + 1], a[i + 2])),
          envelope = 0.25 + 0.75 * 4 * luminance * (1 - luminance);
        grainValue = (0.8 * coarse + 0.2 * fine) * envelope * grain.amount * 0.0012;
      }
      if (v.amount) {
        const u = (2 * x + 1) / w - 1,
          t = (2 * y + 1) / h - 1;
        const radial = Math.sqrt(0.5 * (u * u + t * t));
        gain +=
          v.amount * 0.01 * smooth(0.5 + (radial - v.midpoint * 0.01) / Math.max(0.001, v.feather * 0.01));
      }
      for (let j = i; j < i + 3; j++) {
        const edited = (a[j] + grainValue) * gain;
        const value = unit(r.amount === 1 ? edited : original[j] + (edited - original[j]) * r.amount);
        if (bytes) bytes[j] = encodeByte(value);
        else a[j] = linearToSrgb(value);
      }
      if (bytes) bytes[i + 3] = Math.round(a[i + 3] * 255);
    }
}
function processLinear(
  linear: Float32Array,
  width: number,
  height: number,
  recipe: Recipe,
  options: PipelineOptions,
) {
  if (recipe.amount && recipe.lut.src && recipe.lut.intensity && !options.lut)
    throw new Error('Supply the parsed LUT for ' + recipe.lut.src);
  const map = geometryMap(width, height, recipe.geometry);
  const frame = geometry(linear, map);
  const a = frame.rgba,
    original = recipe.amount === 1 ? a : a.slice();
  if (recipe.amount) {
    const radius = Math.max(2, Math.round(Math.max(frame.width, frame.height) / 140));
    globalTone(a, recipe);
    recover(frame, recipe, radius);
    local(frame, recipe.detail.dehaze * 0.01, radius, true);
    local(frame, recipe.detail.clarity * 0.009, radius);
    local(frame, recipe.detail.texture * 0.008, 2);
    selective(a, recipe, options.lut);
    local(frame, recipe.detail.sharpening * 0.01, 1);
    applyFocus(frame, recipe.effects.focus, map, options.subjectMask, options.depthMap);
  }
  return { frame, original };
}
// Input and return are straight-alpha normalized sRGB. The caller's buffer stays immutable.
export function applyRecipeToFloat32RGBA(
  rgba: Float32Array,
  width: number,
  height: number,
  recipe: Recipe,
  options: PipelineOptions = {},
): Frame {
  assertDimensions(rgba.length, width, height);
  const linear = new Float32Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    linear[i] = decode(rgba[i]);
    linear[i + 1] = decode(rgba[i + 1]);
    linear[i + 2] = decode(rgba[i + 2]);
    linear[i + 3] = unit(rgba[i + 3]);
  }
  const { frame, original } = processLinear(linear, width, height, recipe, options);
  finish(frame, original, recipe);
  return frame;
}
export function renderRgba8(
  data: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  recipe: Recipe,
  options: PipelineOptions = {},
) {
  assertDimensions(data.length, width, height);
  const linear = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    linear[i] = decoded[data[i]];
    linear[i + 1] = decoded[data[i + 1]];
    linear[i + 2] = decoded[data[i + 2]];
    linear[i + 3] = data[i + 3] / 255;
  }
  const { frame, original } = processLinear(linear, width, height, recipe, options);
  const bytes = new Uint8ClampedArray(frame.rgba.length);
  finish(frame, original, recipe, bytes);
  return { data: bytes, width: frame.width, height: frame.height };
}
