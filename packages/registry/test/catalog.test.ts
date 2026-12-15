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
    expect(mergeRecipe(createDefaultRecipe(), ref.referenceRecipe).effects.focus.amount).toBe(0);
    expect(ref.guardrails.maxClarity).toBeLessThanOrEqual(8);
    expect(ref.guardrails.maxDehaze).toBeLessThanOrEqual(10);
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
