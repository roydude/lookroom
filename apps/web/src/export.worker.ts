import { applyRecipeToImageData } from '@lookroom/engine/browser';
import { parseCubeLut, type Recipe } from '@lookroom/core';

export interface ExportJob {
  pixels: ImageData;
  recipe: Recipe;
  cube?: string;
}
self.onmessage = ({ data: { pixels, recipe, cube } }: MessageEvent<ExportJob>) => {
  try {
    const image = applyRecipeToImageData(pixels, recipe, cube ? parseCubeLut(cube) : undefined);
    self.postMessage({ image }, { transfer: [image.data.buffer] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
