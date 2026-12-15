import type { Recipe } from '@lookroom/core';
import type { Frame, GeometryMap } from './geometry.js';
import { smooth } from './math.js';

/** One byte of foreground coverage per pixel, in uncropped photo coordinates. */
export interface SubjectMask {
  data: Uint8Array;
  width: number;
  height: number;
}

type Focus = Recipe['effects']['focus'];

function coverageAt(mask: SubjectMask, map: GeometryMap, x: number, y: number) {
  const { width, height, data } = mask;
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

// Blur RGB and the weight channel with the exact same kernel. Transposition
// lets both axes use the same running sums. Fractional taps keep changes in
// blur radius continuous even for small images.
function blurRows(src: Float32Array, dst: Float32Array, w: number, h: number, radius: number) {
  const r = Math.floor(radius),
    edge = radius - r;
  for (let y = 0; y < h; y++) {
    const start = y * w * 4,
      end = start + w * 4;
    for (let channel = 0; channel < 4; channel++) {
      let sum = 0;
      for (let k = start + channel; k < Math.min(end, start + 4 * r); k += 4) sum += src[k];
      for (let i = start + channel, j = y * 4 + channel; i < end; i += 4, j += 4 * h) {
        const left = i - 4 * (r + 1),
          right = i + 4 * r;
        if (right < end) sum += src[right];
        if (left >= start) sum -= src[left];
        dst[j] = sum + edge * ((left >= start ? src[left] : 0) + (right + 4 < end ? src[right + 4] : 0));
      }
    }
  }
}

export function applyFocus(
  { rgba, width, height }: Frame,
  focus: Focus,
  map: GeometryMap,
  mask?: SubjectMask,
) {
  if (!focus || focus.mode === 'off' || !focus.amount) return;
  const { mode, amount, feather, radius, invert } = focus;
  const subject =
    mode === 'subject' &&
    mask &&
    mask.width > 0 &&
    mask.height > 0 &&
    mask.data.length === mask.width * mask.height
      ? mask
      : undefined;
  const [cx, cy] = mode === 'subject' ? [0.5, 0.5] : focus.center;
  const softness = Math.max(1e-6, feather / 100);
  const spread = (Math.max(2, Math.max(width, height) * 0.018) * amount) / 100;
  const step = Math.max(1, Math.floor(spread / 1.5));
  const w = Math.ceil(width / step),
    h = Math.ceil(height / step);
  const layer = new Float32Array(w * h * 4),
    background = new Float32Array(width * height);
  // Pool only defocused pixels. Weight by coverage before downsampling so
  // even a one-pixel sharp subject cannot tint neighbouring background.
  for (let y = 0, p = 0; y < height; y++) {
    const row = Math.floor(y / step) * w,
      dy = (y + 0.5) / height - cy;
    for (let x = 0; x < width; x++, p++) {
      let sharpness;
      if (subject) {
        sharpness = smooth(0.5 + (coverageAt(subject, map, x, y) - 0.5) / softness);
      } else {
        const dx = (x + 0.5) / width - cx;
        const distance = mode === 'tilt' ? Math.abs(dy) : Math.sqrt(dx * dx + dy * dy);
        sharpness = smooth(0.5 + (1 - distance / radius) / softness);
      }
      const bg = invert ? sharpness : 1 - sharpness;
      background[p] = bg;
      if (!bg) continue;
      const i = p * 4,
        j = 4 * (row + Math.floor(x / step)),
        weight = bg * rgba[i + 3];
      layer[j] += rgba[i] * weight;
      layer[j + 1] += rgba[i + 1] * weight;
      layer[j + 2] += rgba[i + 2] * weight;
      layer[j + 3] += weight;
    }
  }
  const tmp = new Float32Array(layer.length);
  for (let pass = 0; pass < 2; pass++) {
    blurRows(layer, tmp, w, h, spread / step);
    blurRows(tmp, layer, h, w, spread / step);
  }
  // Upsample before normalising so sparse, partially covered cells don't
  // contribute more colour than well-supported neighbours.
  for (let y = 0, p = 0; y < height; y++) {
    const py = Math.max(0, Math.min(h - 1, (y + 0.5) / step - 0.5)),
      iy = py | 0,
      fy = py - iy,
      dy = iy + 1 < h ? w * 4 : 0;
    for (let x = 0; x < width; x++, p++) {
      const bg = background[p];
      if (!bg) continue;
      const px = Math.max(0, Math.min(w - 1, (x + 0.5) / step - 0.5)),
        ix = px | 0,
        fx = px - ix;
      const a = 4 * (iy * w + ix),
        b = ix + 1 < w ? a + 4 : a;
      const tl = (1 - fy) * (1 - fx),
        tr = (1 - fy) * fx,
        bl = fy * (1 - fx),
        br = fy * fx;
      const weight = tl * layer[a + 3] + tr * layer[b + 3] + bl * layer[a + dy + 3] + br * layer[b + dy + 3];
      if (weight <= 1e-7) continue;
      for (let c = 0; c < 3; c++) {
        const sum = tl * layer[a + c] + tr * layer[b + c] + bl * layer[a + dy + c] + br * layer[b + dy + c];
        const i = p * 4 + c;
        rgba[i] += bg * (sum / weight - rgba[i]);
      }
    }
  }
}
