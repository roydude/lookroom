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

function checkerboard(width: number, height: number) {
  return Uint8Array.from({ length: width * height * 4 }, (_, i) => {
    const p = i >> 2;
    return i % 4 === 3 || ((p % width) + Math.floor(p / width)) % 2 ? 255 : 0;
  });
}

it('keeps the radial core or tilt band sharp and inverts the exact region for focus-out', () => {
  const size = 101,
    data = checkerboard(size, size);
  const run = (mode: 'subject' | 'radial' | 'tilt', invert = false, amount = 75) =>
    renderRgba8(
      data,
      size,
      size,
      mergeRecipe(base, { effects: { focus: { mode, invert, amount, radius: 0.2 } } }),
    ).data;
  const radial = run('radial'),
    tilt = run('tilt'),
    inverse = run('radial', true);
  const index = (x: number, y: number) => (y * size + x) * 4;
  const center = index(50, 50),
    left = index(0, 50),
    top = index(50, 0);
  expect(radial[center]).toBe(0);
  expect(radial[left]).toBeGreaterThan(100);
  expect(tilt[left]).toBe(0);
  expect(tilt[top]).toBeGreaterThan(100);
  expect(inverse[center]).toBeGreaterThan(100);
  expect(inverse[left]).toBe(0);
  expect(Buffer.from(run('subject')).equals(Buffer.from(radial))).toBe(true);
  expect(Buffer.from(run('radial', false, 0)).equals(Buffer.from(data))).toBe(true);
  const moved = renderRgba8(
    data,
    size,
    size,
    mergeRecipe(base, { effects: { focus: { mode: 'radial', amount: 75, center: [0, 0.5], radius: 0.2 } } }),
  ).data;
  expect(moved[left]).toBe(0);
  expect(moved[center]).toBeGreaterThan(100);
});

it('excludes a one-pixel red subject before reducing the blur layer and preserves alpha', () => {
  const width = 384,
    height = 21,
    data = checkerboard(width, height),
    mask = new Uint8Array(width * height);
  for (let p = 0; p < mask.length; p++) {
    const inside = p % width === 191;
    mask[p] = data[p * 4] = inside ? 255 : 0;
    data[p * 4 + 1] = 0;
    if (inside) data[p * 4 + 2] = 0;
    data[p * 4 + 3] = p % 4 === 0 ? 60 : 255;
  }
  const rendered = renderRgba8(
    data,
    width,
    height,
    mergeRecipe(base, { effects: { focus: { mode: 'subject', amount: 100 } } }),
    { subjectMask: { data: mask, width, height } },
  ).data;
  expect(
    rendered.every((value, i) =>
      i % 4 === 0 ? value === mask[i / 4] : i % 4 === 3 ? value === data[i] : true,
    ),
  ).toBe(true);
  expect(rendered[190 * 4 + 2]).toBeGreaterThan(50);
  expect(rendered[191 * 4 + 2]).toBe(0);
});

it('maps a smaller source mask through crop and straighten, including a feathered boundary', () => {
  const width = 160,
    height = 100,
    data = checkerboard(width, height);
  const subjectMask = { data: Uint8Array.of(0, 0, 255, 255), width: 4, height: 1 };
  const focus = mergeRecipe(base, { effects: { focus: { mode: 'subject', amount: 100, feather: 100 } } });
  const run = (r: typeof base) => renderRgba8(data, width, height, r, { subjectMask }).data;
  const hard = run(mergeRecipe(focus, { effects: { focus: { feather: 0 } } })),
    soft = run(focus);
  expect(soft[86 * 4]).toBeGreaterThan(hard[86 * 4]);
  expect(soft[86 * 4]).toBeLessThan(soft[4 * 4]);
  const right = mergeRecipe(base, { geometry: { straighten: 8, crop: { x: 0.8, w: 0.2 } } });
  const edited = mergeRecipe(right, { effects: focus.effects });
  expect(Buffer.from(run(edited)).equals(Buffer.from(run(right)))).toBe(true);
  const left = mergeRecipe(base, { geometry: { straighten: 8, crop: { x: 0, w: 0.2 } } });
  expect(Buffer.from(run(mergeRecipe(left, { effects: focus.effects }))).equals(Buffer.from(run(left)))).toBe(
    false,
  );
});
