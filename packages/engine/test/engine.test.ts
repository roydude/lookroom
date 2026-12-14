import { expect, it } from 'vitest';
import { createDefaultRecipe, mergeRecipe, bakeRecipeToCubeLut, analyzeRgbaBuffer } from '@lookroom/core';
import {
  applyRecipeToFloat32RGBA as apply,
  renderRgba8,
  linearToSrgb,
  srgbToLinear,
  spline,
  computeExposureSyncDelta,
} from '@lookroom/engine';
import { fixture } from './fixtures.js';
const base = createDefaultRecipe();
it('preserves every byte and alpha with neutral settings and follows IEC transfer', () => {
  const data = Uint8Array.from({ length: 1024 }, (_, i) => Math.floor(i / 4));
  expect([...renderRgba8(data, 256, 1, base).data]).toEqual([...data]);
  expect(srgbToLinear(0.5)).toBeCloseTo(0.21404114, 7);
  expect(linearToSrgb(0.003)).toBeCloseTo(0.03876, 7);
  const input = new Float32Array([0.5, 0.5, 0.5, 0.25]);
  const out = apply(input, 1, 1, mergeRecipe(base, { light: { exposure: 1 }, amount: 0.5 }));
  expect(out.rgba[0]).toBeCloseTo(linearToSrgb(srgbToLinear(0.5) * 1.5), 6);
  expect(out.rgba[3]).toBe(0.25);
  expect(input[0]).toBe(0.5);
});
it('rotates an inscribed region and applies normalized custom crop even at amount zero', () => {
  const white = new Float32Array(200 * 100 * 4).fill(1);
  for (const straighten of [-45, -11, 0, 17, 44]) {
    const out = apply(
      white,
      200,
      100,
      mergeRecipe(base, {
        geometry: { straighten, crop: { aspect: '3:4', x: 0.1, w: 0.8 } },
        amount: 0,
        light: { exposure: -5 },
      }),
    );
    expect(out.rgba.every((x) => x === 1)).toBe(true);
    expect(Math.abs(out.width - out.height * 0.75)).toBeLessThan(1);
  }
});
it('limits cubic slopes and tetrahedrally interpolates a nonlinear cube', () => {
  const f = spline([
    [0, 0],
    [0.2, 0.9],
    [0.3, 0.91],
    [0.4, 0.91],
    [1, 0.5],
  ]);
  for (let j = 0; j < 100; j++) {
    expect(f(0.2 + j * 0.001)).toBeGreaterThanOrEqual(0.9);
    expect(f(0.2 + j * 0.001)).toBeLessThanOrEqual(0.91);
  }
  const lut = bakeRecipeToCubeLut(base, (r, g, b) => [r * g * b, g, b], 2);
  const out = apply(
    new Float32Array([0.8, 0.25, 0.5, 1]),
    1,
    1,
    mergeRecipe(base, { lut: { intensity: 1 } }),
    { lut },
  );
  expect(out.rgba[0]).toBeCloseTo(0.25, 6);
});
it('normalizes dark frames within exposure bounds', () => {
  function analyze(value: number) {
    return analyzeRgbaBuffer(Uint8Array.of(value, value, value, 255), 1, 1);
  }
  expect(computeExposureSyncDelta(analyze(190), analyze(25)).light?.exposure).toBe(0.75);
});
it('applies all detail controls and preserves deterministic grain for a fixed seed', () => {
  const { data, width, height } = fixture('food');
  const run = (seed: number) =>
    renderRgba8(data, width, height, mergeRecipe(base, { effects: { grain: { amount: 45, seed } } })).data;
  expect(Buffer.from(run(1)).equals(Buffer.from(run(2)))).toBe(false);
  for (const k of ['texture', 'dehaze', 'sharpening', 'clarity']) {
    const out = renderRgba8(data, width, height, mergeRecipe(base, { detail: { [k]: 25 } }));
    expect(Buffer.from(out.data).equals(Buffer.from(data))).toBe(false);
  }
});
