import { applyRecipeToImageData, type SubjectMask } from '@lookroom/engine/browser';
import { parseCubeLut, type Recipe } from '@lookroom/core';

export interface ExportJob {
  pixels: ImageData;
  recipe: Recipe;
  cube?: string;
  subjectMask?: SubjectMask;
}
self.onmessage = ({ data: { pixels, recipe, cube, subjectMask } }: MessageEvent<ExportJob>) => {
  try {
    const image = applyRecipeToImageData(pixels, recipe, {
      lut: cube ? parseCubeLut(cube) : undefined,
      subjectMask,
    });
    self.postMessage({ image }, { transfer: [image.data.buffer] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
