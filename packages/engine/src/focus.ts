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

// Measure the plane on the original depth grid, independent of crop or proxy.
// A median rejects depth errors on hair, reflective surfaces and small props.
function subjectPlane(matte: SubjectMask, depth: SubjectMask) {
  const bins = new Uint32Array(256);
  let count = 0;
  for (let y = 0, p = 0; y < depth.height; y++) {
    const row = Math.floor(((y + 0.5) * matte.height) / depth.height) * matte.width;
    for (let x = 0; x < depth.width; x++, p++) {
      if (matte.data[row + Math.floor(((x + 0.5) * matte.width) / depth.width)] <= 153) continue;
      bins[depth.data[p]]++;
      count++;
    }
  }
  if (!count) return;
  for (let i = 0, n = 0; i < bins.length; i++) {
    n += bins[i];
    if (n * 2 >= count) return i / 255;
  }
}

function validMask(mask?: SubjectMask) {
  return mask && mask.width > 0 && mask.height > 0 && mask.data.length === mask.width * mask.height
    ? mask
    : undefined;
}
function isDepth(focus: Focus) {
  return focus.mode === 'depth' || (focus.mode === 'subject' && focus.maskRef?.startsWith('depth-'));
}

interface Defocus {
  field: Float32Array;
  ground?: { lateral: Float32Array; vertical: Float32Array };
}

// Keep the matte separate from the ground's optical radius. A sharp patch
// of ground can still supply clean background colour to its neighbours.
function subjectField(map: GeometryMap, mask: SubjectMask, invert: boolean, softness: number): Defocus {
  const { W, H } = map;
  const field = new Float32Array(W * H);
  const edge = Math.min(3 * softness, 0.68 + 0.22 * softness);
  let left = W,
    right = 0,
    top = H,
    bottom = 0;
  for (let y = 0, p = 0; y < H; y++)
    for (let x = 0; x < W; x++, p++) {
      const coverage = coverageAt(mask, map, x, y);
      const sharpness = smooth(0.5 + (coverage - 0.5) / edge);
      field[p] = invert ? sharpness : 1 - sharpness;
      if (!invert && coverage > 0.5) {
        left = Math.min(left, x);
        right = Math.max(right, x + 1);
        top = Math.min(top, y);
        bottom = y + 1;
      }
    }
  const base = bottom / H;
  const height = (bottom - top) / H;
  if (invert || base >= 0.96 || height <= 0.12) return { field };

  // Separable falloff in output space, including after crop and rotation.
  const lateral = new Float32Array(W),
    vertical = new Float32Array(H);
  const above = Math.max(0.26, height * (0.94 + 0.2 * softness));
  const below = Math.max(0.2, height * (0.48 + 0.2 * softness));
  const side = W * Math.max(0.22, height * 0.72);
  for (let x = 0; x < W; x++) {
    const dx = Math.max(left - (x + 0.5), x + 0.5 - right, 0);
    lateral[x] = 1 - smooth(dx / side);
  }
  for (let y = 0; y < H; y++) {
    const dy = (y + 0.5) / H - base;
    vertical[y] = 0.88 * (1 - smooth(Math.abs(dy) / (dy < 0 ? above : below)));
  }
  return { field, ground: { lateral, vertical } };
}

function groundFactor(ground: Defocus['ground'], x: number, y: number) {
  return ground ? 1 - ground.lateral[x] * ground.vertical[y] : 1;
}

// Positive is behind the focal plane, negative is in front. Opposite
// sides at equal distances must never share a blur layer.
function defocus(map: GeometryMap, focus: Focus, mask?: SubjectMask, depthMap?: SubjectMask): Defocus {
  const { W, H } = map;
  const {
    mode,
    center: [cx, cy],
    feather,
    radius,
    invert,
  } = focus;
  const softness = Math.max(1e-6, feather / 100);
  const optical = mode === 'subject' || mode === 'depth';
  // Legacy depth-only recipes carry their distance map in the first slot.
  const depth = optical ? (depthMap ?? (isDepth(focus) && !focus.depthRef ? mask : undefined)) : undefined;
  const matte = mask && !focus.maskRef?.startsWith('depth-') && mask !== depth ? mask : undefined;
  if (optical && matte && !depth) return subjectField(map, matte, invert, softness);
  const field = new Float32Array(W * H);
  if (depth) {
    const plane =
      focus.focusDepth ?? (matte && subjectPlane(matte, depth)) ?? sampleDepth(depth, focus.center);
    const halfRange = (focus.focalRange ?? 36) / 200;
    const falloff = 0.14 + 0.6 * softness;
    for (let y = 0, p = 0; y < H; y++)
      for (let x = 0; x < W; x++, p++) {
        const distance = plane - coverageAt(depth, map, x, y);
        const outside = matte ? 1 - smooth((coverageAt(matte, map, x, y) - 0.12) / 0.48) : 1;
        const coc = outside * unit((Math.abs(distance) - halfRange) / falloff);
        field[p] = (distance < 0 ? -1 : 1) * (invert ? 1 - coc : coc);
      }
    return { field };
  }
  // Preserve radial fallback only for unbound legacy subject recipes.
  if (optical && (isDepth(focus) || focus.maskRef || focus.depthRef)) return { field };
  for (let y = 0, p = 0; y < H; y++) {
    const dy = (y + 0.5) / H - cy;
    for (let x = 0; x < W; x++, p++) {
      const dx = (x + 0.5) / W - cx;
      const distance = mode === 'tilt' ? Math.abs(dy) : Math.sqrt(dx * dx + dy * dy);
      const sharpness = smooth(0.5 + (1 - distance / radius) / softness);
      field[p] = invert ? sharpness : 1 - sharpness;
    }
  }
  return { field };
}

/** Output-space blur coverage, from 0 (sharp) to 1 (fully defocused). */
export function focusBlurMap(
  width: number,
  height: number,
  recipe: Recipe,
  mask?: SubjectMask,
  depthMap?: SubjectMask,
) {
  const map = geometryMap(width, height, recipe.geometry);
  const focus = recipe.effects.focus;
  if (!recipe.amount || !focus?.amount || focus.mode === 'off') return new Float32Array(map.W * map.H);
  const { field, ground } = defocus(map, focus, validMask(mask), validMask(depthMap));
  if (ground) {
    for (let y = 0, p = 0; y < map.H; y++)
      for (let x = 0; x < map.W; x++, p++) field[p] *= groundFactor(ground, x, y);
  } else if (isDepth(focus) || depthMap) for (let i = 0; i < field.length; i++) field[i] = Math.abs(field[i]);
  return field;
}

interface Layer {
  step: number;
  w: number;
  h: number;
  radius: number;
  pixels: Float32Array;
  gaps?: Uint8Array;
}

const border = 7;

// Bound the aperture diameter on each pyramid level. The extra border is
// zero weight, so edges use the visible portion of the disc only.
function layer(width: number, height: number, spread: number): Layer {
  // Cap working memory even for low amounts on full-resolution exports.
  const tapsRadius = Math.max(5, Math.min(border, spread / 4));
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

function accumulate(layer: Layer, x: number, y: number, rgba: Float32Array, i: number, weight: number) {
  const { step, w, pixels } = layer;
  const j = 4 * ((border + Math.floor(y / step)) * w + border + Math.floor(x / step));
  // Excluded edge cells still need a sample from surrounding clean donors.
  if (!weight) {
    (layer.gaps ??= new Uint8Array(w * layer.h))[j / 4] = 1;
    return;
  }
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
      if (!pixels[i + 3] && !layer.gaps?.[i / 4]) continue;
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
  if (weight <= 1e-7) return; // No clean donors. Leave this share of the original intact.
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

// Small CoC can mean a gently defocused surface. Reject its colour only
// at a discontinuity towards the focal plane or a nearer object.
function depthPurity(field: Float32Array, p: number, x: number, width: number) {
  const coc = field[p];
  if (coc >= 0.8) return 1;
  const nearest = Math.min(
    coc,
    x > 0 ? field[p - 1] : coc,
    x + 1 < width ? field[p + 1] : coc,
    p >= width ? field[p - width] : coc,
    p + width < field.length ? field[p + width] : coc,
  );
  const cutoff = Math.min(0.35, coc - nearest);
  return smooth((coc - cutoff) / (0.8 - cutoff));
}

export function applyFocus(
  { rgba, width, height }: Frame,
  focus: Focus,
  map: GeometryMap,
  mask?: SubjectMask,
  depthMap?: SubjectMask,
) {
  if (!focus?.amount || focus.mode === 'off') return;
  const source = validMask(mask);
  const distanceMap = validMask(depthMap);
  const { field, ground } = defocus(map, focus, source, distanceMap);
  const optical = focus.mode === 'subject' || focus.mode === 'depth';
  const depth = optical && (distanceMap || (source && isDepth(focus) && !focus.depthRef));
  const matte = optical && source && !depth;
  const dual = optical && distanceMap && source && !focus.maskRef?.startsWith('depth-');
  const subject = matte && !focus.invert;
  const t = focus.amount / 100;
  const curved = t * (0.38 + 0.62 * t);
  const spread = Math.max(2.5, Math.max(width, height) * 0.024) * curved;
  const first = spread < 2 || (!matte && !depth) ? 2 : depth && (focus.amount <= 22 || spread < 4) ? 1 : 0;
  const boost = (focus.bokeh ?? 22) * 0.04;
  const layers: Layer[] = [];
  // Depth bands at 1/4, 1/2 and full radius. Splat to adjacent levels
  // before reduction to suppress bleed from sharp faces and nearer edges.
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p++) {
      const signed = field[p];
      if (Math.abs(signed) < 1e-7) continue;
      const coc = subject ? groundFactor(ground, x, y) : Math.abs(signed);
      // Gate before downsampling and highlight enhancement. In a matte,
      // even half-covered pixels can carry bright foreground colours.
      const purity = subject
        ? smooth((signed - 0.55) / 0.4)
        : depth && !focus.invert && signed > 0
          ? depthPurity(field, p, x, width)
          : 1;
      const i = p * 4;
      const specular = smooth((luma(rgba[i], rgba[i + 1], rgba[i + 2]) - 0.66) / 0.34);
      const clean = dual && !focus.invert ? 1 - smooth(coverageAt(source, map, x, y) / 0.25) : 1;
      const weight = clean * purity * rgba[i + 3] * (1 + specular * boost);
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
      if (Math.abs(signed) < 1e-7) continue;
      const coc = subject ? groundFactor(ground, x, y) : Math.abs(signed);
      const opacity = subject ? signed : 1;
      const i = p * 4,
        r = rgba[i],
        g = rgba[i + 1],
        b = rgba[i + 2];
      const base = signed < 0 ? 3 : 0;
      const index = band(coc, first);
      const level = Math.ceil(index) - 1;
      const mix = index - level;
      composite(layers[base + level], x, y, rgba, i, opacity * mix * Math.min(1, spread), r, g, b);
      if (level > first && mix < 1)
        composite(layers[base + level - 1], x, y, rgba, i, opacity * (1 - mix), r, g, b);
    }
  }
}
