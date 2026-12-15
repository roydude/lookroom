import { expect, it } from 'vitest';
import { createDefaultRecipe, mergeRecipe, bakeRecipeToCubeLut, analyzeRgbaBuffer } from '@lookroom/core';
import {
  applyRecipeToFloat32RGBA as apply,
  renderRgba8,
  linearToSrgb,
  srgbToLinear,
  spline,
  computeExposureSyncDelta,
  focusBlurMap,
  geometryMap,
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

it('keeps bright anti-aliased portrait edges out of the dark background before reduction', () => {
  const width = 640,
    height = 32;
  const mask = { width, height, data: new Uint8Array(width * height) };
  const input = new Float32Array(width * height * 4);
  for (let p = 0; p < mask.data.length; p++) {
    const distance = Math.abs((p % width) - 320) - 80;
    mask.data[p] =
      distance < -1 ? 255 : distance === -1 ? 200 : distance === 0 ? 135 : distance === 1 ? 65 : 0;
    input.fill(distance <= 0 ? 1 : 0.05, p * 4, p * 4 + 3);
    input[p * 4 + 3] = 1;
  }
  const recipe = mergeRecipe(base, { effects: { focus: { mode: 'subject', amount: 60 } } });
  const out = apply(input, width, height, recipe, { subjectMask: mask }).rgba;
  expect(out[4 * 320]).toBe(1);
  for (const side of [-1, 1]) {
    for (let d = 2; d <= 8; d++) {
      const i = 4 * (16 * width + 320 + side * (80 + d));
      for (const v of out.subarray(i, i + 3)) {
        expect(v).toBeGreaterThan(0.04);
        expect(v).toBeLessThan(0.12);
      }
    }
  }
  // A gap made solely of ambiguous pixels has no clean samples to normalise.
  mask.data.fill(255);
  mask.data[320] = 150;
  const gap = apply(input, width, height, recipe, { subjectMask: mask }).rgba;
  expect(gap[4 * 320]).toBe(1);
  expect(gap.every(Number.isFinite)).toBe(true);
});

it('grounds a standing subject but leaves the whole background soft when the frame cuts off the base', () => {
  const width = 400,
    height = 400;
  const recipe = mergeRecipe(base, { effects: { focus: { mode: 'subject', amount: 60 } } });
  const at = (x: number, y: number) => y * width + x;
  const mask = { width, height, data: new Uint8Array(width * height) };
  const data = checkerboard(width, height);
  const run = (top: number, bottom: number) => {
    for (let y = top; y < bottom; y++) mask.data.fill(255, at(160, y), at(240, y));
    return {
      map: focusBlurMap(width, height, recipe, mask),
      image: renderRgba8(data, width, height, recipe, { subjectMask: mask }).data,
    };
  };
  const standing = run(140, 320);
  const upper = at(244, 100),
    beside = at(244, 318),
    below = at(200, 322);
  expect(standing.map[at(200, 318)]).toBe(0);
  expect(standing.map[upper]).toBe(1);
  expect(standing.map[at(390, 318)]).toBe(1);
  for (const p of [beside, below]) {
    expect(standing.map[p]).toBeGreaterThanOrEqual(0.12);
    expect(standing.map[p]).toBeLessThan(0.15);
    expect(standing.image[4 * p]).toBeLessThan(standing.image[4 * upper] * 0.8);
  }
  expect(standing.map[at(244, 270)]).toBeGreaterThan(standing.map[beside]);
  expect(standing.map[at(244, 270)]).toBeLessThan(standing.map[upper]);
  expect(standing.map[at(200, 370)]).toBeGreaterThan(standing.map[below]);
  const cropped = mergeRecipe(recipe, { geometry: { crop: { h: 0.8 } } });
  expect(focusBlurMap(width, height, cropped, mask)[beside]).toBe(1);
  const close = run(80, 396);
  expect(close.map[beside]).toBe(1);
  expect(close.image[4 * beside]).toBeGreaterThan(standing.image[4 * beside]);
  expect(close.map[at(244, 394)]).toBe(1);
});

it('grows a point highlight from a gentle portrait blur to a wide optical disc', () => {
  const width = 600,
    height = 81;
  const input = Float32Array.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 1 : 0));
  const point = 4 * (40 * width + 300);
  input.fill(1, point, point + 3);
  const subjectMask = { width, height, data: new Uint8Array(width * height) };
  const radius = (amount: number) => {
    const recipe = mergeRecipe(base, { effects: { focus: { mode: 'subject', amount, bokeh: 0 } } });
    const out = apply(input, width, height, recipe, { subjectMask }).rgba;
    // The mean squared distance in a uniform disc is radius² / 2.
    let energy = 0,
      moment = 0;
    for (let p = 0; p < width * height; p++) {
      const value = srgbToLinear(out[p * 4]);
      energy += value;
      moment += value * (((p % width) - 300) ** 2 + (Math.floor(p / width) - 40) ** 2);
    }
    return Math.sqrt((2 * moment) / energy);
  };
  const gentle = radius(30),
    portrait = radius(50),
    strong = radius(100);
  expect(gentle).toBeGreaterThan(3);
  expect(gentle).toBeLessThan(5);
  expect(portrait).toBeGreaterThan(gentle);
  expect(portrait).toBeLessThan(9);
  expect(strong).toBeGreaterThan(portrait);
  expect(strong).toBeGreaterThan(14);
  expect(strong).toBeLessThan(16);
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
  expect(soft[82 * 4]).toBeGreaterThan(hard[82 * 4]);
  expect(soft[82 * 4]).toBeLessThan(soft[4 * 4]);
  const right = mergeRecipe(base, { geometry: { straighten: 8, crop: { x: 0.8, w: 0.2 } } });
  const edited = mergeRecipe(right, { effects: focus.effects });
  expect(Buffer.from(run(edited)).equals(Buffer.from(run(right)))).toBe(true);
  const left = mergeRecipe(base, { geometry: { straighten: 8, crop: { x: 0, w: 0.2 } } });
  expect(Buffer.from(run(mergeRecipe(left, { effects: focus.effects }))).equals(Buffer.from(run(left)))).toBe(
    false,
  );
});

it('racks focus between planes, suppresses near/far bleed, and accepts an explicit focus depth', () => {
  const width = 480,
    height = 48;
  const data = checkerboard(width, height);
  const mask = {
    width,
    height,
    data: Uint8Array.from({ length: width * height }, (_, p) => (p % width < width / 2 ? 255 : 0)),
  };
  // Near red and far blue abut. Both should soften when focused in between.
  for (let p = 0; p < mask.data.length; p++) data[4 * p + (mask.data[p] ? 2 : 0)] = 0;
  const run = (x: number, focusDepth: number | null = null, mode: 'subject' | 'depth' = 'depth') =>
    renderRgba8(
      data,
      width,
      height,
      mergeRecipe(base, {
        effects: { focus: { mode, amount: 78, center: [x, 0.5], focusDepth, maskRef: 'depth-rack' } },
      }),
      { subjectMask: mask },
    ).data;
  const near = run(0.25),
    far = run(0.75),
    middle = run(0.25, 0.5);
  expect(near[4 * 120]).toBe(0);
  expect(far[4 * 120]).toBeGreaterThan(100);
  expect(near[4 * 360 + 2]).toBeGreaterThan(100);
  expect(far[4 * 360 + 2]).toBe(0);
  expect(middle[4 * 238]).toBeGreaterThan(100);
  expect(middle[4 * 239 + 2]).toBe(0);
  expect(middle[4 * 240]).toBe(0);
  expect(middle[4 * 240 + 2]).toBeGreaterThan(100);
  expect(Buffer.from(run(0.75, null, 'subject')).equals(Buffer.from(far))).toBe(true);
});

it('excludes a bright depth transition from a gently blurred background', () => {
  const width = 480,
    height = 24;
  const data = new Uint8Array(width * height);
  const input = new Float32Array(data.length * 4);
  for (let p = 0; p < data.length; p++) {
    const x = p % width;
    // A mixed edge at CoC 0.30 sits next to a background at CoC 0.45.
    data[p] = x < 239 ? 255 : x === 239 ? 228 : 215;
    input.fill(x <= 239 ? 1 : 0.05, 4 * p, 4 * p + 3);
    input[4 * p + 3] = 1;
  }
  const recipe = mergeRecipe(base, {
    effects: { focus: { mode: 'depth', focusDepth: 1, focalRange: 0, amount: 80 } },
  });
  const out = apply(input, width, height, recipe, { subjectMask: { width, height, data } }).rgba;
  expect(out[4 * (12 * width + 240)]).toBeCloseTo(0.05, 5);
});

it('uses the 5×5 source neighborhood and the exact cropped field for the overlay', () => {
  const width = 101,
    height = 51;
  const mask = { width, height, data: new Uint8Array(width * height).fill(102) };
  const center = 25 * width + 50;
  mask.data[center] = 252;
  const recipe = mergeRecipe(base, {
    effects: { focus: { mode: 'depth', amount: 60, focalRange: 0, feather: 35 } },
  });
  const overlay = focusBlurMap(width, height, recipe, mask);
  expect(overlay[0]).toBeCloseTo(150 / 25 / 255 / 0.35, 6);
  expect(overlay[center]).toBe(1);
  const inverse = mergeRecipe(recipe, { effects: { focus: { invert: true } } });
  expect(focusBlurMap(width, height, inverse, mask)[0]).toBeCloseTo(1 - overlay[0], 6);
  for (const patch of [{ mode: 'off' } as const, { amount: 0 }]) {
    expect(
      focusBlurMap(width, height, mergeRecipe(recipe, { effects: { focus: patch } }), mask).every(
        (x) => x === 0,
      ),
    ).toBe(true);
  }
  const cropped = mergeRecipe(recipe, {
    geometry: { straighten: 11, crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.55 } },
  });
  const map = geometryMap(width, height, cropped.geometry);
  expect(focusBlurMap(width, height, cropped, mask)).toHaveLength(map.W * map.H);
  const x = 12,
    y = 7;
  const [u, v] = map.outputPoint((map.sourceX(x, y) + 0.5) / width, (map.sourceY(x, y) + 0.5) / height);
  expect(u).toBeCloseTo((x + 0.5) / map.W, 10);
  expect(v).toBeCloseTo((y + 0.5) / map.H, 10);
  expect(map.outputPoint(1, 1)[0]).toBeGreaterThan(1);
});

it('widens the optical disc with distance and leaves the selected range sharp', () => {
  const width = 600,
    height = 121;
  const mask = {
    width,
    height,
    data: Uint8Array.from(
      { length: width * height },
      (_, p) => [255, 235, 203, 180, 0][Math.floor((p % width) / 120)],
    ),
  };
  const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : 0));
  const at = (plane: number, dx = 0) => 4 * (60 * width + plane * 120 + 60 + dx);
  for (let p = 0; p < 5; p++) data.fill(255, at(p), at(p) + 3);
  const recipe = mergeRecipe(base, {
    effects: { focus: { mode: 'depth', amount: 90, center: [0.1, 0.5], focalRange: 24 } },
  });
  const blur = focusBlurMap(width, height, recipe, mask);
  const image = apply(
    Float32Array.from(data, (x) => x / 255),
    width,
    height,
    recipe,
    { subjectMask: mask },
  ).rgba;
  expect(image[at(0)]).toBe(1);
  expect(image[at(1)]).toBe(1);
  expect(blur[at(2) / 4]).toBeLessThan(blur[at(3) / 4]);
  expect(blur[at(3) / 4]).toBeLessThan(blur[at(4) / 4]);
  expect(image[at(2)]).toBeLessThan(image[at(1)]);
  expect(image[at(2)]).toBeGreaterThan(image[at(3)]);
  expect(image[at(3)]).toBeGreaterThan(image[at(4)]);
  expect(image[at(2, 10)]).toBe(0);
  expect(image[at(4, 10)]).toBeGreaterThan(0.005);
});

it('forms a circular disc and intensifies bright points in linear light without shifting flat colors', () => {
  const size = 255;
  const pixel = (x: number, y: number) => 4 * ((127 + y) * size + 127 + x);
  const data = Float32Array.from({ length: size * size * 4 }, (_, i) => (i % 4 === 3 ? 1 : 0));
  data.fill(1, pixel(0, 0), pixel(0, 0) + 3);
  const run = (bokeh: number) =>
    apply(
      data,
      size,
      size,
      mergeRecipe(base, {
        effects: { focus: { mode: 'radial', center: [0, 0], radius: 0.08, amount: 100, bokeh } },
      }),
    ).rgba;
  const plain = run(0),
    boost = run(100);
  expect(plain[pixel(6, 0)]).toBeGreaterThan(0.005);
  expect(plain[pixel(0, 6)]).toBe(plain[pixel(6, 0)]);
  expect(plain[pixel(6, 6)]).toBeLessThan(plain[pixel(6, 0)] * 0.25);
  expect(boost[pixel(5, 0)]).toBeGreaterThan(plain[pixel(5, 0)]);
  data.fill(0.93);
  expect(run(100).every((x) => Math.abs(x - 0.93) < 1e-5)).toBe(true);
});

it('does not invent a circular blur or tint before a referenced map is available', () => {
  const data = checkerboard(80, 48);
  for (const mode of ['depth', 'subject'] as const) {
    const recipe = mergeRecipe(base, {
      effects: { focus: { mode, maskRef: 'depth-waiting', amount: 60, invert: true } },
    });
    expect(focusBlurMap(80, 48, recipe).some(Boolean)).toBe(false);
    expect(Buffer.from(renderRgba8(data, 80, 48, recipe).data).equals(Buffer.from(data))).toBe(true);
  }
});

it('pulls golden highlights and opens brown wood without losing linear chromaticity', () => {
  for (const [rgb, light] of [
    [[0.97, 0.74, 0.24], { highlights: -35 }],
    [[0.34, 0.21, 0.11], { shadows: 25 }],
  ] as const) {
    const input = Float32Array.of(...rgb, 1);
    const out = apply(input, 1, 1, mergeRecipe(base, { light })).rgba;
    if ('highlights' in light) expect(out[0]).toBeLessThan(input[0]);
    else expect(out[0]).toBeGreaterThan(input[0]);
    expect(out[2]).toBeGreaterThan(0.08);
    for (const c of [1, 2])
      expect(srgbToLinear(out[c]) / srgbToLinear(out[0])).toBeCloseTo(
        srgbToLinear(input[c]) / srgbToLinear(input[0]),
        6,
      );
  }
  const blacks = Uint8Array.of(0, 0, 0, 255, 30, 18, 8, 255);
  expect([...renderRgba8(blacks, 2, 1, mergeRecipe(base, { light: { shadows: 100 } })).data]).toEqual([
    ...blacks,
  ]);
});

it('uses perceptual channel curves and compresses saturation on already vivid orange', () => {
  const input = Float32Array.of(0.5, 0.3, 0.1, 1);
  const curve = mergeRecipe(base, {
    curves: {
      red: [
        [0, 0],
        [0.5, 0.62],
        [1, 1],
      ],
    },
  });
  expect(apply(input, 1, 1, curve).rgba[0]).toBeCloseTo(0.62, 6);
  const orange = Float32Array.of(0.96, 0.5, 0.04, 1);
  const mixed = apply(
    orange,
    1,
    1,
    mergeRecipe(base, { hsl: { orange: { s: 60 } }, color: { vibrance: 70 } }),
  ).rgba;
  expect(mixed[2]).toBeGreaterThan(0.01);
  expect(mixed[0]).toBeLessThan(1);
  expect(mixed[1]).toBeCloseTo(0.5, 2);
});

it('keeps a high-contrast sky and ridge free of clarity rings', () => {
  const width = 400;
  const input = Uint8Array.from(
    { length: 4 * width * 10 },
    (_, i) => ((i >> 2) % width < 200 ? [43, 53, 37, 255] : [194, 225, 250, 255])[i % 4],
  );
  const out = renderRgba8(input, width, 10, mergeRecipe(base, { detail: { clarity: 15 } })).data;
  expect(out.every((v, i) => Math.abs(v - input[i]) <= 2)).toBe(true);
});

it('locks the median depth inside a crisp subject and graduates adjacent, middle and far planes', () => {
  const width = 400,
    height = 20;
  const mask = {
    width,
    height,
    data: Uint8Array.from({ length: width * height }, (_, p) => (p % width < 80 ? 255 : 0)),
  };
  const depth = {
    width,
    height,
    data: Uint8Array.from(mask.data, (_, p) => {
      const x = p % width;
      return x < 10 ? 0 : x < 120 ? 160 : x < 200 ? 80 : x < 300 ? 0 : 255;
    }),
  };
  const recipe = mergeRecipe(base, {
    effects: { focus: { mode: 'subject', amount: 80, maskRef: 'vision-a-b', depthRef: 'depth-a' } },
  });
  const field = focusBlurMap(width, height, recipe, mask, depth);
  expect(field[5]).toBe(0);
  expect(field[90]).toBe(0);
  expect(field[170]).toBeGreaterThan(0);
  expect(field[170]).toBeLessThan(field[220]);
  expect(field[220]).toBe(1);
  expect(field[340]).toBeGreaterThan(0);
  const input = checkerboard(width, height);
  for (let p = 0; p < width * height; p++) input[4 * p + (p % width < 300 ? 0 : 2)] = 0;
  const rendered = renderRgba8(input, width, height, recipe, { subjectMask: mask, depthMap: depth }).data;
  expect([...rendered.slice(0, 4 * 120)]).toEqual([...input.slice(0, 4 * 120)]);
  expect(rendered[4 * 299]).toBe(0);
  expect(rendered[4 * 300 + 2]).toBe(0);
  expect(rendered[4 * 220 + 2]).toBeGreaterThan(50);
});
