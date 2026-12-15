import type { Recipe } from '@lookroom/core';
import { geometryMap, type Frame, type GeometryMap } from './geometry.js';
import { luma, smooth, unit } from './math.js';

/** One byte of foreground coverage or relative depth (255 nearest) per pixel, in uncropped photo coordinates. */
export interface SubjectMask {
  data: Uint8Array;
  width: number;
  height: number;
}

type Focus = Recipe['effects']['focus'];

function coverageAt(mask: SubjectMask, map: GeometryMap, x: number, y: number) {
  const { width, height, data } = mask;
  if (map.identity && width === map.width && height === map.height) return data[y * width + x] / 255;
  const u = map.identity ? x : map.sourceX(x, y);
  const v = map.identity ? y : map.sourceY(x, y);
  const px = Math.max(0, Math.min(width - 1, ((u + 0.5) * width) / map.width - 0.5));
  const py = Math.max(0, Math.min(height - 1, ((v + 0.5) * height) / map.height - 0.5));
  const ix = px | 0,
    iy = py | 0,
    fx = px - ix,
    fy = py - iy;
  const a = iy * width + ix,
    b = ix + 1 < width ? a + 1 : a,
    dy = iy + 1 < height ? width : 0;
  return (
    ((1 - fy) * ((1 - fx) * data[a] + fx * data[b]) + fy * ((1 - fx) * data[a + dy] + fx * data[b + dy])) /
    255
  );
}

// Sample in the source map, not the proxy. Changing preview resolution or
// cropping the frame must not move the plane selected by a tap.
function sampleDepth(mask: SubjectMask, [cx, cy]: Focus['center']) {
  const { width, height, data } = mask;
  const x = Math.min(width - 1, Math.floor(cx * width)),
    y = Math.min(height - 1, Math.floor(cy * height));
  let sum = 0,
    n = 0;
  for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v++)
    for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u++) {
      sum += data[v * width + u];
      n++;
    }
  return sum / (255 * n);
}

function validMask(mask?: SubjectMask) {
  return mask && mask.width > 0 && mask.height > 0 && mask.data.length === mask.width * mask.height
    ? mask
    : undefined;
}
function isDepth(focus: Focus) {
  return focus.mode === 'depth' || (focus.mode === 'subject' && focus.maskRef?.startsWith('depth-'));
}

// Keep the sign internally so that foreground and background at equal
// distances from the focal plane never share a blur layer.
function defocus(map: GeometryMap, focus: Focus, mask?: SubjectMask) {
  const { W, H } = map;
  const result = new Float32Array(W * H);
  // A pending pack or missing instance is not a circular selection. Preserve
  // the original radial fallback only for unbound legacy subject recipes.
  if (!mask && (isDepth(focus) || (focus.mode === 'subject' && focus.maskRef))) return result;
  const {
    mode,
    center: [cx, cy],
    feather,
    radius,
    invert,
  } = focus;
  const softness = Math.max(1e-6, feather / 100);
  if (mask && isDepth(focus)) {
    const plane = focus.focusDepth ?? sampleDepth(mask, focus.center);
    const halfRange = (focus.focalRange ?? 24) / 200;
    const falloff = 0.14 + 0.6 * softness;
    for (let y = 0, p = 0; y < H; y++)
      for (let x = 0; x < W; x++, p++) {
        const distance = coverageAt(mask, map, x, y) - plane;
        const coc = unit((Math.abs(distance) - halfRange) / falloff);
        result[p] = invert ? 1 - coc : distance < 0 ? -coc : coc;
      }
    return result;
  }
  for (let y = 0, p = 0; y < H; y++) {
    const dy = (y + 0.5) / H - cy;
    for (let x = 0; x < W; x++, p++) {
      let sharpness;
      if (mask && mode === 'subject') {
        sharpness = smooth(0.5 + (coverageAt(mask, map, x, y) - 0.5) / softness);
      } else {
        const dx = (x + 0.5) / W - cx;
        const distance = mode === 'tilt' ? Math.abs(dy) : Math.sqrt(dx * dx + dy * dy);
        sharpness = smooth(0.5 + (1 - distance / radius) / softness);
      }
      result[p] = invert ? sharpness : 1 - sharpness;
    }
  }
  return result;
}

/** Output-space blur coverage, from 0 (sharp) to 1 (fully defocused). */
export function focusBlurMap(width: number, height: number, recipe: Recipe, mask?: SubjectMask) {
  const map = geometryMap(width, height, recipe.geometry);
  const focus = recipe.effects.focus;
  if (!recipe.amount || !focus?.amount || focus.mode === 'off') return new Float32Array(map.W * map.H);
  const values = defocus(map, focus, validMask(mask));
  if (isDepth(focus)) for (let i = 0; i < values.length; i++) values[i] = Math.abs(values[i]);
  return values;
}

interface Layer {
  step: number;
  w: number;
  h: number;
  radius: number;
  pixels: Float32Array;
}

const border = 6;

// Bound the aperture diameter on each pyramid level. The extra border is
// zero weight, so edges use the visible portion of the disc only.
function layer(width: number, height: number, spread: number): Layer {
  // Cap working memory even for low amounts on full-resolution exports.
  const tapsRadius = Math.max(4, Math.min(border, spread / 6));
  const step = Math.max(
    Math.ceil(Math.max(width, height) / 1800),
    spread > 2 ? 2 : 1,
    Math.ceil(spread / tapsRadius),
  );
  const radius = Math.max(1, spread / step);
  const w = Math.ceil(width / step) + 2 * border,
    h = Math.ceil(height / step) + 2 * border;
  return { step, w, h, radius, pixels: new Float32Array(w * h * 4) };
}

function accumulate(
  { step, w, pixels }: Layer,
  x: number,
  y: number,
  rgba: Float32Array,
  i: number,
  weight: number,
) {
  const j = 4 * ((border + Math.floor(y / step)) * w + border + Math.floor(x / step));
  pixels[j] += rgba[i] * weight;
  pixels[j + 1] += rgba[i + 1] * weight;
  pixels[j + 2] += rgba[i + 2] * weight;
  pixels[j + 3] += weight;
}

// Circular aperture in linear RGB. Fractional rim weights soften the
// rasterised edge while keeping point highlights flat across the disc.
function blur(layer: Layer) {
  const { w, h, radius, pixels } = layer;
  const out = new Float32Array(pixels.length);
  const offsets: number[] = [],
    weights: number[] = [];
  for (let y = -border; y <= border; y++)
    for (let x = -border; x <= border; x++) {
      const weight = unit(radius + 0.5 - Math.sqrt(x * x + y * y));
      if (!weight) continue;
      offsets.push(4 * (y * w + x));
      weights.push(weight);
    }
  for (let y = border; y < h - border; y++) {
    for (let i = 4 * (y * w + border), end = 4 * ((y + 1) * w - border); i < end; i += 4) {
      if (!pixels[i + 3]) continue;
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let k = 0; k < offsets.length; k++) {
        const j = i + offsets[k],
          weight = weights[k];
        r += weight * pixels[j];
        g += weight * pixels[j + 1];
        b += weight * pixels[j + 2];
        a += weight * pixels[j + 3];
      }
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = a;
    }
  }
  layer.pixels = out;
}

// Bilinear upsample before normalisation. Each level contributes the
// difference from the original, so the two CoC weights can be summed.
function composite(
  { step, w, pixels }: Layer,
  x: number,
  y: number,
  rgb: Float32Array,
  i: number,
  mix: number,
  r: number,
  g: number,
  b: number,
) {
  const px = (x + 0.5) / step + border - 0.5,
    py = (y + 0.5) / step + border - 0.5;
  const ix = px | 0,
    iy = py | 0,
    fx = px - ix,
    fy = py - iy;
  const a = 4 * (iy * w + ix),
    c = a + 4 * w;
  const tl = (1 - fy) * (1 - fx),
    tr = (1 - fy) * fx,
    bl = fy * (1 - fx),
    br = fy * fx;
  const weight = tl * pixels[a + 3] + tr * pixels[a + 7] + bl * pixels[c + 3] + br * pixels[c + 7];
  if (weight <= 1e-7) return;
  const scale = mix / weight;
  rgb[i] += scale * (tl * pixels[a] + tr * pixels[a + 4] + bl * pixels[c] + br * pixels[c + 4]) - mix * r;
  rgb[i + 1] +=
    scale * (tl * pixels[a + 1] + tr * pixels[a + 5] + bl * pixels[c + 1] + br * pixels[c + 5]) - mix * g;
  rgb[i + 2] +=
    scale * (tl * pixels[a + 2] + tr * pixels[a + 6] + bl * pixels[c + 2] + br * pixels[c + 6]) - mix * b;
}

// Fractional index in the blur pyramid. Near zero interpolate with
// the original rather than running an extra full-resolution tiny kernel.
function band(coc: number, first: number) {
  if (first === 2) return 2 + coc;
  if (first === 1 || coc > 0.5) return 1 + 2 * coc;
  return 4 * coc;
}

export function applyFocus(
  { rgba, width, height }: Frame,
  focus: Focus,
  map: GeometryMap,
  mask?: SubjectMask,
) {
  if (!focus?.amount || focus.mode === 'off') return;
  const source = validMask(mask);
  const field = defocus(map, focus, source);
  const depth = source && isDepth(focus);
  const spread = (Math.max(3, Math.max(width, height) * 0.047) * focus.amount) / 100;
  const first = !depth || focus.amount <= 10 || spread < 2 ? 2 : focus.amount <= 22 || spread < 4 ? 1 : 0;
  const boost = (focus.bokeh ?? 35) * 0.04;
  const layers: Layer[] = [];
  // Depth bands at 1/4, 1/2 and full radius. Splat to adjacent levels
  // before reduction to suppress bleed from sharp faces and nearer edges.
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++) {
      const signed = field[p];
      const coc = Math.abs(signed);
      if (coc < 1e-7) continue;
      const i = p * 4;
      const specular = smooth((luma(rgba[i], rgba[i + 1], rgba[i + 2]) - 0.66) / 0.34);
      const weight = rgba[i + 3] * (1 + specular * boost);
      const base = signed < 0 ? 3 : 0;
      const index = band(coc, first);
      const level = Math.ceil(index) - 1;
      const mix = index - level;
      const high = (layers[base + level] ??= layer(width, height, (spread * (1 << level)) / 4));
      accumulate(high, x, y, rgba, i, mix * weight);
      if (level > first && mix < 1) {
        const low = (layers[base + level - 1] ??= layer(width, height, (spread * (1 << level)) / 8));
        accumulate(low, x, y, rgba, i, (1 - mix) * weight);
      }
    }
  }
  layers.forEach(blur);
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++) {
      const signed = field[p];
      const coc = Math.abs(signed);
      if (coc < 1e-7) continue;
      const i = p * 4,
        r = rgba[i],
        g = rgba[i + 1],
        b = rgba[i + 2];
      const base = signed < 0 ? 3 : 0;
      const index = band(coc, first);
      const level = Math.ceil(index) - 1;
      const mix = index - level;
      composite(layers[base + level], x, y, rgba, i, mix * Math.min(1, spread), r, g, b);
      if (level > first && mix < 1) composite(layers[base + level - 1], x, y, rgba, i, 1 - mix, r, g, b);
    }
  }
}
