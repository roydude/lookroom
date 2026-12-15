import { applyRecipeToImageData, type SubjectMask } from '@lookroom/engine/browser';
import { parseCubeLut, type Recipe } from '@lookroom/core';

export interface ExportJob {
  pixels: ImageData;
  recipe: Recipe;
  cube?: string;
  subjectMask?: SubjectMask;
  depthMap?: SubjectMask;
}
self.onmessage = ({ data: { pixels, recipe, cube, subjectMask, depthMap } }: MessageEvent<ExportJob>) => {
  try {
    const image = applyRecipeToImageData(pixels, recipe, {
      lut: cube ? parseCubeLut(cube) : undefined,
      subjectMask,
      depthMap,
    });
    self.postMessage({ image }, { transfer: [image.data.buffer] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
