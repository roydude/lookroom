import { expect, it, vi, afterEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { analyzeRgbaBuffer, parseCubeLut, validateRecipe } from '@lookroom/core';
import { presets, luts } from '@lookroom/registry';
import { unzipSync } from 'fflate';
import { BrowserStudioAdapter } from '../src/browserAdapter';
import { localCopilot, generate, parseSuggestions } from '../src/copilot';
import { labels } from '../src/i18n';
import { decodeRecipe, encodeRecipe } from '../src/share';
import { buildZip } from '../src/images';

function scene(...pixels: number[][]) {
  return analyzeRgbaBuffer(new Uint8Array(pixels.flatMap((pixel) => [...pixel, 255])), pixels.length, 1);
}
const neutral = scene([125, 125, 125]),
  yellow = scene([189, 159, 42]),
  dark = scene([30, 30, 30]),
  backlit = scene([0, 0, 0], [255, 255, 255]);
const sample = async (name: string) => {
  const original = new Blob([name]);
  return { original, thumbnail: original, proxy: original, analysis: name === 'cafe' ? neutral : dark };
};
afterEach(() => vi.unstubAllGlobals());

it('matches bilingual prompts and produces four distinct validated looks', () => {
  for (const locale of ['ko', 'en'] as const)
    labels[locale].examples.forEach((prompt, i) => {
      const result = localCopilot(prompt, neutral, locale);
      expect(result.recipes).toHaveLength(4);
      for (const key of ['name', 'nameEn'] as const) {
        const titles = result.recipes.map((r) => r[key]!);
        expect(new Set(titles.map((title) => title.slice(0, 12))).size).toBe(4);
        expect(titles.every((title) => title.length <= 24)).toBe(true);
      }
      expect(result.recipes[0].category).toBe(['cafe', 'food', 'film', 'travel'][i]);
      expect(result.diagnosis).toContain(neutral.diagnosis[0][locale]);
      expect(new Set(result.recipes.map((r) => JSON.stringify(validateRecipe(r).light))).size).toBe(4);
    });
});
it('compensates for warm light, low luminance and clipped backlight', () => {
  const first = (a: typeof neutral) => localCopilot('cafe', a, 'en').recipes[0];
  expect(first(yellow).color.temperature).toBeLessThan(first(neutral).color.temperature);
  expect(first(dark).light.exposure).toBeGreaterThan(first(neutral).light.exposure);
  expect(first(backlit).light.shadows).toBeGreaterThan(first(neutral).light.shadows);
  expect(first(backlit).light.highlights).toBeLessThan(first(neutral).light.highlights);
});
it('validates provider values, falls back on failure and skips thumbnails locally', async () => {
  const proxy = vi.fn(async () => {
    throw Error('offline');
  });
  const local = await generate('cafe', neutral, 'en', 'local', '', proxy);
  expect(proxy).not.toHaveBeenCalled();
  const recipes = local.recipes.map(({ name, color, light }) => ({ name, color, light }));
  const response = () => parseSuggestions(JSON.stringify({ recipes, diagnosis: 'ok' }), local.recipes);
  expect(response().recipes).toHaveLength(4);
  recipes[0].light.exposure = 10;
  expect(response).toThrow();
  const result = await generate('cafe', neutral, 'en', 'gpt-4o-mini', 'test', proxy);
  expect(result.diagnosis).toContain(labels.en.fallback);
  expect(result.recipes).toHaveLength(4);
});
it('round-trips Korean recipe hashes and ignores invalid data', () => {
  const recipe = presets[0].recipe;
  const hash = encodeRecipe(recipe);
  expect(hash).toMatch(/^#recipe=[\w-]+$/);
  expect(decodeRecipe(hash)).toEqual(recipe);
  for (const invalid of ['', '#recipe=???', '#recipe=e30', '#recipe=a', '#other=foo'])
    expect(decodeRecipe(invalid)).toBeNull();
});
it('preserves both main and square thumbnail bytes in a ZIP', () => {
  const files = {
    '맛집-lookroom.jpg': new Uint8Array([255, 216, 255, 217]),
    '맛집-lookroom-thumb.jpg': new Uint8Array([1, 2, 3]),
  };
  const archive = buildZip(files);
  expect([...archive.slice(0, 4)]).toEqual([80, 75, 3, 4]);
  expect(unzipSync(archive)).toEqual(files);
});
it('supports session history, recipe reuse, photo selection and exposure sync without IndexedDB', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const adapter = new BrowserStudioAdapter(sample);
  const initial = await adapter.loadState();
  expect(adapter.volatile).toBe(true);
  expect(initial.photos).toHaveLength(3);
  expect(initial.variants).toHaveLength(4);
  const added = await adapter.addVariant({ recipe: { light: { contrast: 19 } } });
  const id = added.activeVariantId!;
  const updated = await adapter.updateVariant(id, { recipe: { light: { contrast: 29 } } });
  expect((await adapter.history('undo')).variants.at(-1)?.recipe.light.contrast).toBe(19);
  expect((await adapter.history('redo')).variants).toEqual(updated.variants);
  await adapter.saveMyRecipe('Signature', updated.variants.at(-1)!.recipe);
  const saved = adapter.myRecipes[0];
  const applied = await adapter.applyMyRecipe(saved.id);
  expect(applied.variants.at(-1)?.recipe.name).toBe('Signature');
  const synced = await adapter.syncTone(true);
  expect(synced.variants.at(-1)?.recipe.light.exposure).toBeGreaterThan(0);
  const selected = await adapter.select({ activePhotoId: 'food' });
  expect(selected.activeVariantId).toBe(synced.photos[1].activeVariantId);
  await adapter.removeMyRecipe(saved.id);
  expect(adapter.myRecipes).toHaveLength(0);
  await expect(adapter.addPhotos([new File(['x'], 'x.txt', { type: 'text/plain' })])).rejects.toThrow(/JPEG/);
});
it('persists look deletion and restores order and bindings on undo', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const adapter = new BrowserStudioAdapter(sample);
  const { variants } = await adapter.loadState();
  const before = await adapter.select({ activeVariantId: variants[1].id, compareTarget: variants[0].id });
  const removed = await adapter.deleteVariant(variants[1].id);
  expect(removed.activeVariantId).toBe(variants[0].id);
  expect(removed.compareTarget).toBe('original');
  expect(removed.photos[0].activeVariantId).toBe(variants[0].id);
  expect((await new BrowserStudioAdapter(sample).loadState()).variants).toEqual(removed.variants);
  const restored = await adapter.history('undo');
  expect(restored.variants).toEqual(before.variants);
  expect(restored.photos).toEqual(before.photos);
  expect(restored.compareTarget).toBe(before.compareTarget);
  expect((await adapter.history('redo')).variants).toEqual(removed.variants);
  await adapter.select({ activePhotoId: 'food' });
  const added = await adapter.addVariant({});
  const empty = await adapter.deleteVariant(added.activeVariantId!);
  expect(empty.activeVariantId).toBeNull();
  expect(empty.photos[1].activeVariantId).toBeNull();
  await expect(adapter.deleteVariant('original')).rejects.toThrow();
});
it('reopens persisted assets, variants, LUTs and signatures using IndexedDB', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const adapter = new BrowserStudioAdapter(sample);
  await adapter.loadState();
  for (const lut of luts) expect(parseCubeLut(await adapter.loadLut(lut.src)).size).toBe(17);
  const cube = await adapter.saveRecipe('cube', presets[0].recipe);
  const recipe = await adapter.importRecipe('cube', cube, 'test.cube');
  const added = await adapter.addVariant({ recipe });
  await adapter.saveMyRecipe('saved', recipe);
  const reopened = new BrowserStudioAdapter(async () => {
    throw Error('should not seed again');
  });
  expect((await reopened.loadState()).activeVariantId).toBe(added.activeVariantId);
  expect(reopened.volatile).toBe(false);
  expect(await reopened.loadLut(recipe.lut.src!)).toBe(cube);
  expect(await (await reopened.loadProxy('cafe')).text()).toBe('cafe');
  expect(reopened.myRecipes).toEqual(adapter.myRecipes);
  const xmp = await adapter.saveRecipe('xmp', presets[0].recipe);
  expect((await adapter.importRecipe('xmp', xmp, 'test')).light.exposure).toBeCloseTo(0.2);
});
it('maintains locale key parity', () =>
  expect(Object.keys(labels.ko).sort()).toEqual(Object.keys(labels.en).sort()));
