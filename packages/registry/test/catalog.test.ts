import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  parseCubeLut,
  validateRecipe,
  mergeRecipe,
  createDefaultRecipe,
  analyzeRgbaBuffer,
} from '@lookroom/core';
import {
  catalog,
  getCatalogItem,
  searchCatalog,
  presets,
  luts,
  references,
  matchReferences,
} from '@lookroom/registry';
it('ships 12 distinct bilingual recipes and 3 usable 17³ cubes', () => {
  expect(new Set(catalog.map((item) => item.id)).size).toBe(15);
  expect(presets.length).toBe(12);
  for (const item of presets) {
    expect(validateRecipe(item.recipe)).toEqual(item.recipe);
    expect(item.intentEn).toBeTruthy();
    expect(item.tags.length).toBeGreaterThan(1);
  }
  expect(luts.length).toBe(3);
  for (const lut of luts) {
    const cube = parseCubeLut(readFileSync(lut.url, 'utf8'));
    expect(cube.size).toBe(17);
    expect(getCatalogItem(lut.id + '.cube')).toBe(lut);
  }
});
it('combines multilingual search terms, categories and kinds', () => {
  expect(searchCatalog({ query: '제주 바다', category: 'travel' })[0].id).toBe('travel-jeju-ocean');
  expect(searchCatalog({ query: 'CAFE white', kind: 'preset' })[0].id).toBe('cafe-clean-white');
  expect(searchCatalog({ query: '포트라', kind: 'lut' })[0].id).toBe('portra-warm');
});

it('matches eight editorial references across languages and validates every starting point', () => {
  expect(new Set(references.map((r) => r.id)).size).toBe(8);
  for (const ref of references) {
    const recipe = mergeRecipe(createDefaultRecipe(), ref.referenceRecipe);
    expect(recipe.effects.focus.amount).toBe(0);
    expect(recipe.light.contrast).toBeGreaterThanOrEqual(10);
    expect(recipe.light.blacks).toBeLessThanOrEqual(-8);
    expect(recipe.light.whites).toBeGreaterThanOrEqual(6);
    expect(recipe.detail.sharpening).toBeGreaterThanOrEqual(10);
    expect(recipe.detail.clarity).toBeLessThanOrEqual(ref.guardrails.maxClarity);
    expect(recipe.detail.dehaze).toBeLessThanOrEqual(ref.guardrails.maxDehaze);
  }
  for (const [query, expected] of [
    ['치킨 음식 보정', 'editorial-bistro-food'],
    ['portrait skin', 'kodak-portra-portrait'],
    ['제주 바다 풍경', 'coastal-editorial-landscape'],
    ['clean natural product', 'clean-natural-polish'],
  ]) {
    const matched = matchReferences(query);
    expect(matched).toHaveLength(2);
    expect(matched[0].id).toBe(expected);
  }
  expect(matchReferences('', undefined, 0)).toEqual([]);
  const night = analyzeRgbaBuffer(Uint8Array.of(0, 0, 0, 255), 1, 1);
  expect(matchReferences('', { ...night, sceneHint: 'night' }, 1)[0].id).toBe('night-cinematic-neon');
});

it('diagnoses low contrast despite isolated outliers and distinguishes muted daylight from backlight', () => {
  const gray = (values: number[]) =>
    analyzeRgbaBuffer(Uint8Array.from(values.flatMap((v) => [v, v, v, 255])), values.length, 1);
  const flat = gray([0, ...Array(50).fill(112), ...Array(50).fill(142), 255]);
  expect(flat.dynamicRange).toBeCloseTo(1);
  expect(flat.flatContrast).toBe(true);
  expect(flat.diagnosis.some((note) => note.en.includes('Low contrast'))).toBe(true);
  expect(flat.starterDelta.light?.contrast).toBeGreaterThanOrEqual(10);
  const muted = analyzeRgbaBuffer(
    Uint8Array.of(43, 40, 39, 255, 132, 125, 120, 255, 218, 206, 200, 255, 153, 145, 137, 255),
    4,
    1,
  );
  expect(muted.flatContrast).toBe(false);
  expect(muted.possibleHaze).toBe(true);
  expect(gray([20, 235])).toMatchObject({ flatContrast: false, possibleHaze: false, sceneHint: 'backlit' });
});

it.each([
  ['흐린 날 전신 인물', 'kodak-portra-portrait', 30],
  ['close-up portrait', 'kodak-portra-portrait', 38],
  ['overcast street travel', 'fuji-classic-street', 30],
  ['clean natural', 'clean-natural-polish', 30],
  ['food editorial', 'editorial-bistro-food', 28],
  ['해안 바다 풍경', 'coastal-editorial-landscape', 18],
] as const)('matches crisp tonal and focus limits for %s', (query, id, focus) => {
  const flat = analyzeRgbaBuffer(Uint8Array.of(118, 113, 110, 255, 150, 140, 135, 255), 2, 1);
  const [ref] = matchReferences(query, flat);
  expect(ref.id).toBe(id);
  expect(ref.guardrails).toMatchObject({ maxClarity: 12, maxFocusAmount: focus });
  expect(ref.guardrails.maxDehaze).toBeGreaterThanOrEqual(12);
  expect(ref.guardrails.maxDehaze).toBeLessThanOrEqual(14);
  const { light, color, detail } = mergeRecipe(createDefaultRecipe(), ref.referenceRecipe);
  expect(color.saturation).toBeGreaterThanOrEqual(0);
  for (const [value, min, max] of [
    [light.contrast, 10, 16],
    [light.whites, 8, 14],
    [light.blacks, -12, -8],
    [color.vibrance, 12, 18],
    [detail.clarity, 5, 8],
    [detail.dehaze, 5, 8],
    [detail.texture, 6, 10],
    [detail.sharpening, 12, 18],
  ]) {
    expect(value).toBeGreaterThanOrEqual(min);
    expect(value).toBeLessThanOrEqual(max);
  }
});

it.each(['film-kodak-portra', 'portrait-backlit-airy', 'travel-fuji-fresh', 'food-appetizing-warm'])(
  'keeps %s luminous without global desaturation',
  (id) => {
    const { light, color, detail } = presets.find((preset) => preset.id === id)!.recipe;
    expect(light.blacks).toBeLessThanOrEqual(-8);
    expect(light.whites).toBeGreaterThanOrEqual(8);
    expect(light.contrast).toBeGreaterThanOrEqual(10);
    expect(color.saturation).toBeGreaterThanOrEqual(0);
    expect(color.vibrance).toBeGreaterThanOrEqual(12);
    expect(detail.dehaze).toBeGreaterThanOrEqual(5);
    expect(detail.sharpening).toBeGreaterThanOrEqual(12);
  },
);
