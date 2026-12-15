import { analyzeRgbaBuffer, type Analysis, type Recipe } from '@lookroom/core';
import type { SubjectMask } from '@lookroom/engine/browser';
import type { ExportJob } from './export.worker';
import { zipSync } from 'fflate';
export interface Asset {
  original: Blob;
  proxy: Blob;
  thumbnail: Blob;
  analysis: Analysis;
}
function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' })!;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}
async function decode(blob: Blob, edge = Infinity, maxWidth = Infinity) {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height), maxWidth / bitmap.width);
    const ctx = surface(bitmap.width * scale, bitmap.height * scale);
    ctx.drawImage(bitmap, 0, 0, ctx.canvas.width, ctx.canvas.height);
    return ctx;
  } finally {
    bitmap.close();
  }
}
const jpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error('JPEG encoding failed'))),
      'image/jpeg',
      quality / 100,
    ),
  );
export async function prepare(original: Blob): Promise<Asset> {
  const ctx = await decode(original, 1600);
  const { width, height } = ctx.canvas;
  const analysis = analyzeRgbaBuffer(ctx.getImageData(0, 0, width, height).data, width, height);
  const proxy = await jpeg(ctx.canvas, 95);
  const thumbnail = await jpeg((await decode(proxy, 240)).canvas, 86);
  return { original, proxy, thumbnail, analysis };
}
export async function preview(blob: Blob) {
  return (await decode(blob, 512)).canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
}
export async function renderPhoto(
  original: Blob,
  recipe: Recipe,
  width: number,
  quality: number,
  aspect: '1:1' | '3:2' | 'none',
  cube?: string,
  subjectMask?: SubjectMask,
  depthMap?: SubjectMask,
) {
  // Bound the working set for uncropped web exports. Rotations and crops
  // need the full frame to compute the final bounds without losing detail.
  const { crop, straighten } = recipe.geometry;
  const full =
    straighten !== 0 || crop.w !== 1 || crop.h !== 1 || crop.aspect !== 'free' || aspect !== 'none';
  const ctx = await decode(original, Infinity, full ? Infinity : width);
  const pixels = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.canvas.width = 0;
  const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
  const image = await new Promise<ImageData>((resolve, reject) => {
    worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.image));
    worker.onerror = reject;
    worker.postMessage({ pixels, recipe, cube, subjectMask, depthMap } satisfies ExportJob, [
      pixels.data.buffer,
    ]);
  }).finally(() => worker.terminate());
  const source = surface(image.width, image.height);
  source.putImageData(image, 0, 0);
  const w = Math.min(width, image.width);
  const out = surface(w, (w * image.height) / image.width);
  out.drawImage(source.canvas, 0, 0, w, out.canvas.height);
  const main = await jpeg(out.canvas, quality);
  let thumb;
  if (aspect !== 'none') {
    const ratio = aspect === '1:1' ? 1 : 1.5;
    const cw = Math.min(image.width, image.height * ratio),
      ch = cw / ratio;
    const tw = Math.min(cw, recipe.export.thumbnail.size);
    const crop = surface(tw, tw / ratio);
    crop.drawImage(
      source.canvas,
      (image.width - cw) / 2,
      (image.height - ch) / 2,
      cw,
      ch,
      0,
      0,
      crop.canvas.width,
      crop.canvas.height,
    );
    thumb = await jpeg(crop.canvas, quality);
  }
  return { main, thumb, width: w, height: out.canvas.height };
}
export function buildZip(files: Record<string, Uint8Array>) {
  return zipSync(files, { level: 0 });
}
export async function download(files: Map<string, Blob>, target: string) {
  let [name, blob] = files.entries().next().value!;
  if (files.size > 1) {
    const entries: Record<string, Uint8Array> = {};
    for (const [path, file] of files) entries[path] = new Uint8Array(await file.arrayBuffer());
    blob = new Blob([new Uint8Array(buildZip(entries))], { type: 'application/zip' });
    const today = new Date();
    name =
      'lookroom-' +
      target +
      '-' +
      [today.getFullYear(), today.getMonth() + 1, today.getDate()]
        .map((n) => String(n).padStart(2, '0'))
        .join('') +
      '.zip';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
