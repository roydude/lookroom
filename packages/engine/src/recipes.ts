import {
  clamp,
  mergeRecipe,
  bakeRecipeToCubeLut,
  serializeCubeLut,
  type Analysis,
  type RecipePatch,
  type Recipe,
  type CubeLut,
} from '@lookroom/core';
import { applyRecipeToFloat32RGBA } from './pipeline.js';
export function computeExposureSyncDelta(ref: Analysis, target: Analysis): RecipePatch {
  return {
    light: {
      exposure: clamp(
        1.5 * Math.log2((ref.meanLuminance + 0.025) / (target.meanLuminance + 0.025)),
        -0.75,
        0.75,
      ),
    },
    color: {
      temperature: clamp((ref.colorCast.warmCool - target.colorCast.warmCool) * 0.25, -8, 8),
      tint: clamp(
        (target.colorCast.green - target.colorCast.magenta - (ref.colorCast.green - ref.colorCast.magenta)) *
          0.25,
        -5,
        5,
      ),
    },
  };
}
export function synced(r: Recipe, ref: Analysis, target: Analysis) {
  const delta = computeExposureSyncDelta(ref, target);
  const recipe = mergeRecipe(r, {
    light: { exposure: clamp(r.light.exposure + delta.light!.exposure!, -5, 5) },
    color: {
      temperature: clamp(r.color.temperature + delta.color!.temperature!, -100, 100),
      tint: clamp(r.color.tint + delta.color!.tint!, -100, 100),
    },
  });
  return { recipe, delta };
}
export function recipeToCube(recipe: Recipe, lut?: CubeLut, size = 33) {
  // Transform the entire lattice in one pipeline invocation, excluding spatial operations.
  let pixels: Float32Array | undefined,
    index = 0;
  return serializeCubeLut(
    bakeRecipeToCubeLut(
      recipe,
      (_r, _g, _b, point) => {
        if (!pixels) {
          const grid = new Float32Array(4 * size ** 3);
          for (let i = 0; i < size ** 3; i++) {
            for (let c = 0; c < 3; c++) grid[i * 4 + c] = (Math.floor(i / size ** c) % size) / (size - 1);
            grid[i * 4 + 3] = 1;
          }
          pixels = applyRecipeToFloat32RGBA(grid, size * size, size, point, { lut }).rgba;
        }
        const rgb = pixels.subarray(index, index + 3);
        index += 4;
        return rgb;
      },
      size,
    ),
  );
}
