import type { Recipe } from '@lookroom/core';
export interface Frame {
  rgba: Float32Array;
  width: number;
  height: number;
}
export function geometry(
  rgba: Float32Array,
  width: number,
  height: number,
  { straighten, crop }: Recipe['geometry'],
): Frame {
  const angle = (straighten * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  // Scale both axes together until all four inverse-mapped corners fit.
  const scale = Math.min(
    width / (width * c + height * Math.abs(s)),
    height / (height * c + width * Math.abs(s)),
  );
  const innerW = width * scale,
    innerH = height * scale;
  const cx = (crop.x + crop.w / 2 - 0.5) * innerW,
    cy = (crop.y + crop.h / 2 - 0.5) * innerH;
  let w = innerW * crop.w,
    h = innerH * crop.h;
  const [aw, ah] = crop.aspect.split(':').map(Number);
  const ratio = crop.aspect === 'original' ? width / height : aw / ah;
  if (ratio) {
    w = Math.min(w, h * ratio);
    h = Math.min(h, w / ratio);
  }
  const W = Math.max(1, Math.round(w)),
    H = Math.max(1, Math.round(h));
  if (!angle && W === width && H === height && cx === 0 && cy === 0) return { rgba, width, height };
  const result = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const u = ((x + 0.5 - W / 2) * w) / W + cx,
        v = ((y + 0.5 - H / 2) * h) / H + cy;
      const px = Math.max(0, Math.min(width - 1, c * u + s * v + (width - 1) / 2));
      const py = Math.max(0, Math.min(height - 1, -s * u + c * v + (height - 1) / 2));
      const ix = px | 0,
        iy = py | 0,
        fx = px - ix,
        fy = py - iy;
      const a = 4 * (iy * width + ix),
        b = a + (ix + 1 < width ? 4 : 0),
        dy = iy + 1 < height ? width * 4 : 0;
      for (let k = 0; k < 4; k++)
        result[(y * W + x) * 4 + k] =
          (1 - fy) * ((1 - fx) * rgba[a + k] + fx * rgba[b + k]) +
          fy * ((1 - fx) * rgba[a + dy + k] + fx * rgba[b + dy + k]);
    }
  return { rgba: result, width: W, height: H };
}
