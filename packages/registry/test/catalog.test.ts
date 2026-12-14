import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseCubeLut, validateRecipe } from '@lookroom/core';
import { catalog, getCatalogItem, searchCatalog, presets, luts } from '@lookroom/registry';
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
