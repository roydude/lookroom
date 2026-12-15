import {
  applyRecipeToImageData,
  downscaleImageData,
  focusBlurMap,
  type SubjectMask,
} from '@lookroom/engine/browser';
import { parseCubeLut, type CubeLut, type Recipe } from '@lookroom/core';
const luts = new Map<string, CubeLut>();
const images = new Map<number, ImageData>();
const masks = new Map<string, SubjectMask>();
type Job =
  | { ref: string; mask?: SubjectMask }
  | { source: Blob | ImageData }
  | { recipe: Recipe; depthRef?: string | null; edge: number; cube?: string; overlay?: boolean };
self.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    if ('ref' in data) {
      if (data.mask) masks.set(data.ref, data.mask);
      else masks.delete(data.ref);
      return;
    }
    if ('source' in data) {
      let image: ImageData;
      if (data.source instanceof ImageData) image = data.source;
      else {
        const bitmap = await createImageBitmap(data.source);
        const { width, height } = bitmap;
        const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        image = ctx.getImageData(0, 0, width, height);
      }
      images.set(0, image);
      self.postMessage({ image });
      return;
    }
    const { recipe, edge, cube } = data;
    const name = recipe.lut.src;
    if (name && cube) luts.set(name, parseCubeLut(cube));
    if (!images.has(edge)) images.set(edge, downscaleImageData(images.get(0)!, edge));
    const source = images.get(edge)!;
    const subjectMask = masks.get(recipe.effects.focus.maskRef ?? '');
    const depthMap = masks.get(data.depthRef ?? recipe.effects.focus.depthRef ?? '');
    const image = applyRecipeToImageData(source, recipe, {
      lut: name ? luts.get(name) : undefined,
      subjectMask,
      depthMap,
    });
    let overlay: ImageData | undefined;
    const transfer = [image.data.buffer];
    if (data.overlay) {
      const coverage = focusBlurMap(source.width, source.height, recipe, subjectMask, depthMap);
      overlay = new ImageData(image.width, image.height);
      for (let p = 0; p < coverage.length; p++) {
        overlay.data[4 * p] = 245;
        overlay.data[4 * p + 1] = 62;
        overlay.data[4 * p + 2] = 104;
        overlay.data[4 * p + 3] = 120 * coverage[p];
      }
      transfer.push(overlay.data.buffer);
    }
    self.postMessage({ image, overlay }, { transfer });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
