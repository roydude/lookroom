import { applyRecipeToImageData, downscaleImageData, type SubjectMask } from '@lookroom/engine/browser';
import { parseCubeLut, type CubeLut, type Recipe } from '@lookroom/core';
const luts = new Map<string, CubeLut>();
const images = new Map<number, ImageData>();
let subjectMask: SubjectMask | undefined;
type Job = { subjectMask: SubjectMask | undefined } | { source: Blob | ImageData } | { recipe: Recipe; edge: number; cube?: string };
self.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    if ('subjectMask' in data) {
      subjectMask = data.subjectMask;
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
    const image = applyRecipeToImageData(images.get(edge)!, recipe, {lut:name ? luts.get(name) : undefined,subjectMask});
    self.postMessage({ image }, { transfer: [image.data.buffer] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
