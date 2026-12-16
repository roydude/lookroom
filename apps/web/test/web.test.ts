import { expect, it, vi, afterEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { packInstalled } from '@lookroom/studio';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { BrowserStore } from '../src/storage';
import {
  createDefaultRecipe,
  mergeRecipe,
  analyzeRgbaBuffer,
  parseCubeLut,
  promotionCandidates,
  validateRecipe,
} from '@lookroom/core';
import { presets, luts } from '@lookroom/registry';
import { unzipSync } from 'fflate';
import { BrowserStudioAdapter } from '../src/browserAdapter';
import { localCopilot, generate, parseSuggestions } from '../src/copilot';
import { labels } from '../src/i18n';
import { decodeRecipe, encodeRecipe } from '../src/share';
import { buildZip } from '../src/images';
import * as images from '../src/images';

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
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('defaults to one look and produces four distinct validated looks on explicit request', () => {
  for (const locale of ['ko', 'en'] as const)
    labels[locale].examples.forEach((prompt, i) => {
      expect(localCopilot(prompt, neutral, locale).recipes).toHaveLength(1);
      const result = localCopilot(prompt + (locale === 'ko' ? ' 4종' : ' 4 looks'), neutral, locale);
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
  expect(response().recipes).toHaveLength(1);
  recipes[0].light.exposure = 10;
  expect(response).toThrow();
  const result = await generate('cafe', neutral, 'en', 'gpt-4o-mini', 'test', proxy);
  expect(result.diagnosis).toContain(labels.en.fallback);
  expect(result.recipes).toHaveLength(1);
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
  expect(initial.variants).toHaveLength(1);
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
it('removes photos in one snapshot and restores the last photo, its blobs and looks on undo', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const store = new BrowserStore();
  const adapter = new BrowserStudioAdapter(sample, store);
  const initial = await adapter.loadState();
  await expect(adapter.removePhoto('missing')).rejects.toThrow();
  const remaining = await adapter.removePhoto('food');
  expect(remaining.activeVariantId).toBe(initial.activeVariantId);
  expect((await adapter.loadHistory())[0]).toMatchObject({ action: 'delete', photoName: 'food.jpg' });
  await adapter.select({ activePhotoId: 'coast' });
  const before = await adapter.removePhoto('coast');
  expect(before.activePhotoId).toBe('cafe');
  expect(before.activeVariantId).toBe(initial.activeVariantId);
  const empty = await adapter.removePhoto('cafe');
  expect(empty).toMatchObject({
    photos: [],
    variants: [],
    activePhotoId: null,
    activeVariantId: null,
    compareTarget: 'original',
    historyCount: before.historyCount + 1,
  });
  expect((await adapter.loadHistory())[0]).toMatchObject({
    action: 'delete',
    label: '사진 목록에서 제외',
    labelEn: 'Removed photo from list',
    photoName: 'cafe.jpg',
  });
  expect((await new BrowserStudioAdapter(sample).loadState()).photos).toEqual([]);
  const restored = await adapter.history('undo');
  expect(restored.photos).toEqual(before.photos);
  expect(restored.variants).toEqual(before.variants);
  expect(restored.activeVariantId).toBe(before.activeVariantId);
  expect(await (await adapter.loadProxy('cafe')).text()).toBe('cafe');
  expect(await (await adapter.loadThumbnail('cafe')).text()).toBe('cafe');
  expect(await (await store.read<{ original: Blob }>('cafe'))!.original.text()).toBe('cafe');
  expect((await adapter.history('redo')).photos).toEqual([]);
});
it('persists look deletion and restores order and bindings on undo', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const adapter = new BrowserStudioAdapter(sample);
  await adapter.loadState();
  const { variants } = await adapter.addVariant({ name: 'Second' });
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
it('commits one reversible IndexedDB snapshot per bulk deletion or instant delete command', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const adapter = new BrowserStudioAdapter(sample);
  await adapter.loadState();
  await adapter.addVariant({ photoId: 'food' });
  await adapter.addVariant({ photoId: 'cafe' });
  const before = await adapter.addVariant({ name: 'Third' });
  const [first, other, second, active] = before.variants;
  await expect(adapter.deleteVariants([active.id, 'original'])).rejects.toThrow();
  expect(await adapter.loadState()).toEqual(before);
  const deleted = await adapter.deleteVariants([first.id, active.id, first.id]);
  expect(deleted.variants).toEqual([other, second]);
  expect(deleted.historyCount).toBe(before.historyCount + 1);
  expect((await adapter.loadHistory())[0]).toMatchObject({
    action: 'delete',
    label: '보정안 2개 삭제',
    labelEn: 'Deleted 2 variants',
  });
  expect((await new BrowserStudioAdapter(sample).loadState()).variants).toEqual(deleted.variants);
  expect((await adapter.history('undo')).variants).toEqual(before.variants);
  expect((await adapter.history('redo')).variants).toEqual(deleted.variants);
  await adapter.history('undo');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  adapter.commandSettings = { model: 'gpt-4o-mini', key: 'test' };
  for (const [prompt, remaining, summary] of [
    ['keep only this variant', [other, active], '남길 보정안 외에 삭제할 항목이 없어요'],
    ['delete all variants', [other], '삭제할 보정안이 없어요'],
  ] as const) {
    const start = await adapter.loadState();
    const result = await adapter.runCommand({ prompt, locale: 'en' });
    expect(result).toMatchObject({
      engine: 'local',
      canUndo: true,
      summary: 'Deleted ' + (4 - remaining.length) + ' variants',
    });
    expect(result.state.variants).toEqual(remaining);
    expect(result.state.historyCount).toBe(start.historyCount + 1);
    expect((await adapter.loadHistory())[0]).toMatchObject({ actor: 'instant', action: 'delete' });
    const noop = await adapter.runCommand({ prompt, locale: 'ko' });
    expect(noop.summary).toBe(summary);
    expect(noop.canUndo).toBe(false);
    expect(noop.state).toEqual(result.state);
    const restored = await adapter.history('undo');
    expect(restored.variants).toEqual(before.variants);
    expect(restored.photos).toEqual(before.photos);
    expect((await new BrowserStudioAdapter(sample).loadState()).variants).toEqual(before.variants);
  }
  expect(fetch).not.toHaveBeenCalled();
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
  expect((await adapter.importRecipe('xmp', xmp, 'test')).light.exposure).toBeCloseTo(
    presets[0].recipe.light.exposure,
  );
});
it('maintains locale key parity', () =>
  expect(Object.keys(labels.ko).sort()).toEqual(Object.keys(labels.en).sort()));

it('runs instant commands in memory and only prefills export, even with a remote model selected', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const adapter = new BrowserStudioAdapter(sample);
  adapter.commandSettings = { model: 'gpt-4o-mini', key: 'test' };
  const save = vi.spyOn(adapter, 'exportPhotos');
  const before = await adapter.loadState();
  const request = (prompt: string) => adapter.runCommand({ locale: 'ko', prompt });
  const grid = await request('그리드');
  expect(grid).toMatchObject({ engine: 'local', state: { compareMode: 'grid' } });
  const result = await request('보정 강도 70%');
  expect(result.engine).toBe('local');
  expect(result.state.variants.find((v) => v.id === before.activeVariantId)?.recipe.amount).toBe(0.7);
  const prefill = await request('네이버 블로그 966 내보내기');
  expect(prefill.exportPrefill).toMatchObject({ target: 'naver-blog', width: 966 });
  expect(prefill.state.revision).toBe(result.state.revision);
  expect(save).not.toHaveBeenCalled();
  expect((await request('undo')).state.variants).toEqual(before.variants);
  expect((await request('redo')).state.variants).toEqual(result.state.variants);
  await adapter.updateShortcuts({ action: 'save', phrase: '내 기본값', recipePatch: { amount: 0.5 } });
  expect((await request('내 기본값')).dictionary.shortcuts[0].hits).toBe(1);
  expect(fetch).not.toHaveBeenCalled();
});

it('persists normalized shortcut execution, usage and deletion across IndexedDB sessions', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const adapter = new BrowserStudioAdapter(sample);
  const saved = await adapter.updateShortcuts({
    action: 'save',
    phrase: 'My Sunday',
    recipePatch: { light: { shadows: 23 } },
  });
  const fresh = new BrowserStudioAdapter(sample);
  const ran = await fresh.runCommand({ locale: 'en', prompt: '  my    SUNDAY  ' });
  expect(ran.engine).toBe('local');
  expect(ran.state.variants.find((v) => v.id === ran.state.activeVariantId)?.recipe.light.shadows).toBe(23);
  const reopened = new BrowserStudioAdapter(sample);
  expect((await reopened.loadShortcuts()).shortcuts[0].hits).toBe(1);
  await reopened.updateShortcuts({ action: 'delete', id: saved.shortcuts[0].id });
  expect((await new BrowserStudioAdapter(sample).loadShortcuts()).shortcuts).toEqual([]);
});

it('tracks accepted smart commands, cancels a repeated command on undo and promotes only by consent', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const adapter = new BrowserStudioAdapter(sample);
  const before = await adapter.loadState();
  const req = { locale: 'ko', prompt: '성수동 브런치 4종' } as const;
  const first = await adapter.runCommand(req);
  expect(first.engine).toBe('smart');
  expect(first.state.variants.length).toBe(before.variants.length + 4);
  expect(first.state.historyCount).toBe(before.historyCount + 1);
  expect(promotionCandidates(first.dictionary)).toHaveLength(0);
  const second = await adapter.runCommand(req);
  expect(promotionCandidates(second.dictionary)).toHaveLength(1);
  expect(second.dictionary.shortcuts).toHaveLength(0);
  expect((await adapter.history('undo')).variants).toEqual(first.state.variants);
  const fresh = new BrowserStudioAdapter(sample);
  expect(promotionCandidates(await fresh.loadShortcuts())).toHaveLength(0);
  const next = await fresh.runCommand(req);
  const [{ normalized }] = promotionCandidates(next.dictionary);
  await fresh.updateShortcuts({ action: 'accept', normalized });
  const repeated = await fresh.runCommand(req);
  expect(repeated.engine).toBe('local');
  expect(repeated.state.variants.length).toBe(next.state.variants.length + 4);
});

it('sends only opted-in commands to BYOK, validates results and rejects stale completions', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const adapter = new BrowserStudioAdapter(sample);
  const preview = vi.spyOn(images, 'preview').mockResolvedValue('preview');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const req = { prompt: 'amount 75%', locale: 'en', forceAi: true } as const;
  const initial = await adapter.loadState();
  await adapter.updateVariant(initial.activeVariantId!, { recipe: { name: 'private name' } });
  await adapter.runCommand(req);
  expect(preview).not.toHaveBeenCalled();
  adapter.commandSettings = { model: 'gpt-4o-mini', key: 'private key' };
  const answer = (command: unknown) =>
    Response.json({ choices: [{ message: { content: JSON.stringify(command) } }] });
  fetch.mockResolvedValueOnce(answer({ summary: 'Custom', recipePatch: { light: { contrast: 17 } } }));
  const run = await adapter.runCommand(req);
  expect(run.engine).toBe('byok');
  expect(run.state.variants.find((v) => v.id === run.state.activeVariantId)?.recipe.light.contrast).toBe(17);
  expect(preview).toHaveBeenCalledTimes(1);
  const body = fetch.mock.calls[0][1].body;
  expect(body).toContain('preview');
  expect(body).not.toMatch(/private name|private key|cafe\.jpg/);
  fetch.mockResolvedValueOnce(answer({ summary: 'Unsafe', recipePatch: { amount: 900 }, download: true }));
  expect((await adapter.runCommand(req)).engine).toBe('smart-fallback');
  fetch.mockResolvedValueOnce(answer({ summary: 'Missing', applyPreset: 'not-in-catalog' }));
  expect((await adapter.runCommand(req)).engine).toBe('smart-fallback');
  fetch.mockImplementationOnce(async () => {
    await adapter.select({ activePhotoId: 'food' });
    return answer({ summary: 'Stale', recipePatch: { amount: 0.4 } });
  });
  await expect(adapter.runCommand(req)).rejects.toThrow(/Stale/);
  expect((await adapter.loadState()).activePhotoId).toBe('food');
});

it('undoes a compound BYOK preset, tone sync and comparison as a single edit', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.spyOn(images, 'preview').mockResolvedValue('preview');
  const result = {
    summary: 'Warm film',
    applyPreset: 'film-kodak-portra',
    syncTone: false,
    uiActions: [{ type: 'compareMode', value: 'grid' }, { type: 'openExport' }],
    exportPrefill: { target: 'original', scope: 'all', thumbnail: '3:2', syncExposure: false },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ content: [{ text: JSON.stringify(result) }] })),
  );
  const adapter = new BrowserStudioAdapter(sample);
  const before = await adapter.loadState();
  const save = vi.spyOn(adapter, 'exportPhotos');
  adapter.commandSettings = { model: 'claude-haiku-4-5', key: 'test' };
  const command = await adapter.runCommand({
    locale: 'en',
    prompt: 'Show a warm film on all photos and prepare export',
  });
  expect(command).toMatchObject({
    engine: 'byok',
    canUndo: true,
    exportPrefill: result.exportPrefill,
    state: { compareMode: 'grid', historyCount: 1 },
  });
  for (const p of command.state.photos)
    expect(command.state.variants.find((v) => v.id === p.activeVariantId)?.recipe.id).toBe(
      result.applyPreset,
    );
  expect(save).not.toHaveBeenCalled();
  await expect(adapter.runCommand({ locale: 'en', prompt: 'redo' })).rejects.toThrow(/Nothing/);
  const restored = await adapter.history('undo');
  expect(restored.photos).toEqual(before.photos);
  expect(restored.variants).toEqual(before.variants);
  expect(restored.compareMode).toBe(before.compareMode);
});

it('formats browser history with stable IDs, undo and redo status and changed fields only', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const adapter = new BrowserStudioAdapter(sample);
  const run = (prompt: string) => adapter.runCommand({ prompt, locale: 'ko' });
  expect(await adapter.loadHistory()).toEqual([]);
  await run('네이버 966');
  expect(await adapter.loadHistory()).toEqual([]);
  const instant = await run('노란기 -20');
  const ref = instant.state.activeVariantId!;
  await adapter.updateVariant(ref, { recipe: { light: { shadows: 18 } } });
  await adapter.updateVariant(ref, { recipe: { light: { shadows: 0 } } });
  const items = await adapter.loadHistory();
  expect(items).toHaveLength(3);
  for (const item of items) expect(new Date(item.timestamp).toISOString()).toBe(item.timestamp);
  expect(items[2]).toMatchObject({
    actor: 'instant',
    action: 'edit',
    label: '노란기 -20',
    labelEn: 'Yellow -20',
    chips: ['노란기 -20'],
    chipsEn: ['Yellow -20'],
    photoName: 'cafe.jpg',
  });
  expect(items[1]).toMatchObject({ actor: 'user', chips: ['그림자 +18'] });
  expect(items[0]).toMatchObject({ actor: 'user', chips: ['그림자 0'] });
  await adapter.history('undo');
  await adapter.history('undo');
  const restored = await adapter.history('redo');
  expect(restored.historyCount).toBe(6);
  expect((await adapter.loadHistory())[0]).toMatchObject({
    actor: 'user',
    action: 'redo',
    chips: ['그림자 +18'],
  });
  await run('성수동 브런치 4종');
  await run('undo');
  const branch = await adapter.loadHistory();
  expect(branch[0]).toMatchObject({ actor: 'instant', action: 'undo' });
  expect(branch[1]).toMatchObject({ actor: 'agent', action: 'edit', undone: true });
  expect(branch[5]).toMatchObject({ id: items[0].id, undone: true });
  expect(branch[6]).toMatchObject({ id: items[1].id, undone: false });
});

it('keeps UI-only actions out of the browser recipe stack and limits the timeline to 50 events', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const adapter = new BrowserStudioAdapter(sample);
  const run = (prompt: string) => adapter.runCommand({ prompt, locale: 'en' });
  const before = await adapter.loadState();
  await run('contrast +10');
  const theme = await run('dark');
  expect(theme.uiCommandId).toBeTruthy();
  await adapter.history('undo', theme.uiCommandId);
  expect(await adapter.loadHistory()).toMatchObject([
    { action: 'undo' },
    { actor: 'instant', label: 'dark', undone: true },
    { actor: 'instant', label: 'contrast +10', undone: false },
  ]);
  expect((await adapter.history('undo')).variants).toEqual(before.variants);
  await run('filmstrip');
  await adapter.history('redo');
  expect((await adapter.loadHistory()).at(-1)?.undone).toBe(false);
  for (let i = 0; i < 47; i++) await run('filmstrip');
  const items = await adapter.loadHistory();
  expect(items).toHaveLength(50);
  expect(items.at(-1)?.action).toBe('undo');
  expect(new Set(items.map((item) => item.id)).size).toBe(50);
  expect((await adapter.history('undo')).variants).toEqual(before.variants);
});

it('keeps depth and instance PNGs independent, rebinds depth for each export and omits IDs in shares', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const adapter = new BrowserStudioAdapter(sample);
  const before = await adapter.loadState();
  const png = new Blob(
    [
      Uint8Array.from(
        atob(
          'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAD0lEQVR4nGP4//8/AwMDAA74Av7Ji4P1AAAAAElFTkSuQmCC',
        ),
        (c) => c.charCodeAt(0),
      ),
    ],
    { type: 'image/png' },
  );
  expect(await adapter.focusCapabilities()).toEqual({
    nativeSubject: false,
    platform: 'web',
  });
  expect(await adapter.loadSubjectMask('depth-cafe')).toBeNull();
  await adapter.saveSubjectMask('depth-cafe', png);
  await adapter.saveSubjectMask('vision-cafe-point', new Blob(['instance']));
  expect((await adapter.loadState()).revision).toBe(before.revision);
  const reopened = new BrowserStudioAdapter(sample);
  expect(await (await reopened.loadSubjectMask('vision-cafe-point'))?.text()).toBe('instance');
  const cached = await reopened.loadSubjectMask('depth-cafe');
  expect(cached?.type).toBe('image/png');
  expect(await cached?.arrayBuffer()).toEqual(await png.arrayBuffer());
  expect(await reopened.loadSubjectMask('depth-food')).toBeNull();
  const { state, engine } = await reopened.runCommand({
    prompt: '인물 모드 50',
    locale: 'ko',
  });
  expect(engine).toBe('local');
  const recipe = state.variants.find((v) => v.id === state.activeVariantId)!.recipe;
  expect(recipe.effects.focus).toMatchObject({
    mode: 'subject',
    amount: 50,
    maskRef: 'depth-cafe',
  });
  expect(decodeRecipe(encodeRecipe(recipe))?.effects.focus).toMatchObject({
    mode: 'subject',
    maskRef: null,
  });
  const synced = await reopened.syncTone(false);
  expect(synced.variants.find((v) => v.photoId === 'food')?.recipe.effects.focus.maskRef).toBe('depth-food');
  const render = vi.spyOn(images, 'renderPhoto').mockResolvedValue({
    main: new Blob(),
    thumb: undefined,
    width: 2,
    height: 1,
  });
  vi.spyOn(images, 'download').mockResolvedValue(undefined);
  const bitmap = vi.fn(async () => ({ width: 2, height: 1, close: vi.fn() }));
  vi.stubGlobal('createImageBitmap', bitmap);
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return {
          drawImage: vi.fn(),
          getImageData: () => ({
            data: Uint8ClampedArray.of(255, 255, 255, 255, 0, 0, 0, 255),
          }),
        };
      }
    },
  );
  await reopened.exportPhotos({ recipe, photoIds: ['cafe', 'food'] });
  expect(bitmap).toHaveBeenCalledTimes(1);
  expect(render.mock.calls[0][6]).toEqual({
    width: 2,
    height: 1,
    data: Uint8Array.of(255, 0),
  });
  expect(render.mock.calls[1][1].effects.focus.maskRef).toBe('depth-food');
  expect(render.mock.calls[1][6]).toBeUndefined();
  const depth = await reopened.runCommand({
    prompt: 'depth blur 60',
    locale: 'en',
  });
  const focused = depth.state.variants.find((v) => v.id === depth.state.activeVariantId)!;
  expect(focused.recipe.effects.focus).toMatchObject({
    mode: 'depth',
    amount: 60,
    maskRef: 'depth-cafe',
  });
  await reopened.exportPhotos({ photoIds: ['cafe'] });
  expect(render.mock.calls[2][6]).toEqual(render.mock.calls[0][6]);
  expect((await reopened.history('undo')).variants.find((v) => v.id === focused.id)?.recipe).toEqual(recipe);
});

it('requires the q8 depth model and both configs in the new cache before silent extraction', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const base = 'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/';
  const files = ['config.json', 'preprocessor_config.json', 'onnx/model.onnx'];
  const open = vi.fn(async () => ({
    keys: async () => files.map((name) => ({ url: base + name })),
  }));
  vi.stubGlobal('caches', { open });
  expect(await packInstalled()).toBe(false);
  expect(open).toHaveBeenCalledWith('lookroom-depth-v2-v1');
  files.push('onnx/model_quantized.onnx');
  expect(await packInstalled()).toBe(true);
  files.shift();
  expect(await packInstalled()).toBe(false);
  expect(fetch).not.toHaveBeenCalled();
});

it('uses the AI-selected point for Web focus and keeps local mask references out of BYOK', async () => {
  vi.stubGlobal('indexedDB', undefined);
  vi.spyOn(images, 'preview').mockResolvedValue('preview');
  const adapter = new BrowserStudioAdapter(sample);
  const before = await adapter.loadState();
  const id = before.activeVariantId!;
  const subject = await adapter.updateVariant(id, {
    recipe: {
      effects: {
        focus: { mode: 'subject', amount: 45, maskRef: 'vision-other-point' },
      },
    },
  });
  expect(subject.variants.find((v) => v.id === id)?.recipe.effects.focus.maskRef).toBe('depth-cafe');
  const target = {
    mode: 'depth',
    center: [0.27, 0.74],
    amount: 63,
    focalRange: 14,
    bokeh: 60,
  };
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      content: [
        {
          text: JSON.stringify({
            summary: 'Focus on the front plate',
            focusTarget: target,
          }),
        },
      ],
    }),
  );
  vi.stubGlobal('fetch', fetch);
  adapter.commandSettings = { model: 'claude-haiku-4-5', key: 'test' };
  const { state, engine } = await adapter.runCommand({
    locale: 'en',
    prompt: 'Focus on the front plate',
    forceAi: true,
  });
  expect(engine).toBe('byok');
  expect(state.variants.find((v) => v.id === id)?.recipe.effects.focus).toMatchObject({
    ...target,
    maskRef: 'depth-cafe',
    focusDepth: null,
  });
  const text = JSON.parse(fetch.mock.calls[0][1].body).messages[0].content[1].text;
  expect(text).toContain('"nativeSubject":false');
  expect(text).not.toMatch(/depth-cafe|vision-other-point/);
  expect((await adapter.history('undo')).variants).toEqual(subject.variants);
});

it('renames without changing focus, undoes the rename and hydrates old IndexedDB recipes', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const store = new BrowserStore();
  const adapter = new BrowserStudioAdapter(sample, store);
  const state = await adapter.loadState();
  const old = JSON.parse(JSON.stringify(state, (key, value) => (key === 'focus' ? undefined : value)));
  await store.write({ workspace: old, myRecipes: [old.variants[0].recipe] });
  const reopened = new BrowserStudioAdapter(sample);
  expect((await reopened.loadState()).variants[0].recipe.effects.focus.mode).toBe('off');
  expect(reopened.myRecipes[0].effects.focus.mode).toBe('off');
  const id = state.activeVariantId!;
  const focused = await reopened.updateVariant(id, {
    recipe: { effects: { focus: { mode: 'tilt', amount: 75 } } },
  });
  const renamed = await reopened.updateVariant(id, {
    name: 'New name',
    recipe: {},
  });
  expect(renamed.variants[0]).toEqual({
    ...focused.variants[0],
    name: 'New name',
  });
  expect((await reopened.loadHistory())[0].labelEn).toBe('Renamed look');
  expect((await reopened.history('undo')).variants).toEqual(focused.variants);
  expect((await new BrowserStudioAdapter(sample).loadState()).variants).toEqual(focused.variants);
});

it('renders masked subject focus in the browser export worker while preserving foreground texture', async () => {
  const postMessage = vi.fn();
  vi.stubGlobal('self', { postMessage });
  vi.stubGlobal(
    'ImageData',
    class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    },
  );
  await import('../src/export.worker');
  const width = 80,
    height = 32;
  const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) =>
    i % 4 === 3 || i % 8 < 4 ? 255 : 0,
  );
  const recipe = mergeRecipe(createDefaultRecipe(), {
    effects: { focus: { mode: 'subject', amount: 100 } },
  });
  const subjectMask = { width: 2, height: 1, data: Uint8Array.of(255, 0) };
  self.onmessage!(
    new MessageEvent('message', {
      data: { pixels: { data, width, height }, recipe, subjectMask },
    }),
  );
  const output = postMessage.mock.calls[0][0].image.data;
  expect(output.slice(0, 40)).toEqual(data.slice(0, 40));
  expect(output.slice(-40)).not.toEqual(data.slice(-40));

  const depth = {
    width: 16,
    height: 1,
    data: new Uint8Array(16).fill(255, 0, 8),
  };
  for (const mode of ['subject', 'depth'] as const) {
    const focused = mergeRecipe(recipe, {
      effects: {
        focus: {
          mode,
          maskRef: 'depth-cafe',
          center: [0.9, 0.5],
          focalRange: 20,
          bokeh: 80,
        },
      },
    });
    self.onmessage!(
      new MessageEvent('message', {
        data: {
          pixels: { data, width, height },
          recipe: focused,
          subjectMask: depth,
        },
      }),
    );
    const rendered = postMessage.mock.lastCall![0].image.data;
    expect(rendered.slice(0, 40)).not.toEqual(data.slice(0, 40));
    expect(rendered.slice(-40)).toEqual(data.slice(-40));
  }
});

const chrome =
  process.env.CHROME_PATH ??
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    chromium.executablePath(),
  ].find((path) => existsSync(path));

it.skipIf(!chrome)(
  'Web Subject and Depth share a consent gate, live progress and a reusable tap-to-focus map',
  async () => {
    const server = await preview({
      root: fileURLToPath(new URL('..', import.meta.url)),
      preview: { host: '127.0.0.1', port: 0 },
    });
    try {
      const browser = await chromium.launch({ executablePath: chrome });
      try {
        const page = await browser.newPage();
        page.setDefaultTimeout(8000);
        const requests: string[] = [];
        // Keep the suite offline. The worker stub pauses until progress is observed.
        let finish!: () => void;
        const hold = new Promise<void>((resolve) => (finish = resolve));
        await page.route('**/depth-ready', async (route) => {
          await hold;
          await route.fulfill({ status: 204 });
        });
        await page.route(/subject\.worker|transformers\.web|ort-wasm|huggingface\.co/, (route) => {
          requests.push(route.request().url());
          if (!route.request().url().includes('subject.worker')) return route.abort();
          return route.fulfill({
            contentType: 'text/javascript',
            body: `self.onmessage = async ({ data }) => {
              if (!data.download || data.packCache !== 'lookroom-depth-v2-v1') throw Error('Invalid job');
              postMessage({ status: 'downloading', percent: 37 });
              await fetch('/depth-ready');
              const canvas = new OffscreenCanvas(16, 1);
              const ctx = canvas.getContext('2d');
              ctx.fillRect(0, 0, 8, 1);
              ctx.fillStyle = 'white';
              ctx.fillRect(8, 0, 8, 1);
              postMessage(await canvas.convertToBlob({ type: 'image/png' }));
            }`,
          });
        });
        await page.goto(server.resolvedUrls!.local[0]);
        const controls = page.locator('.lr-focus:visible');
        const button = (name: string) => controls.getByRole('button', { name, exact: true });
        await button('피사체').click();
        await controls.getByText(/깊이 포커스 팩이 필요해요/).waitFor();
        await button('깊이').click();
        await button('다운로드 후 적용').waitFor();
        expect(requests).toEqual([]);
        await page.locator('.lr-language').click();
        await controls.getByText(/Depth Focus pack required/).waitFor();
        await button('Download & apply').click();
        await controls.locator('progress[value="37"]').waitFor();
        finish();
        await controls.locator('.lr-pack').waitFor({ state: 'detached' });
        await button('Focus overlay').click();
        expect(await button('Focus overlay').getAttribute('aria-pressed')).toBe('true');
        await button('Pick focus point').click();
        await page.locator('.lr-reticle').waitFor();
        await page.locator('.lr-frame').click({ position: { x: 30, y: 60 } });
        await page.locator('.lr-reticle').waitFor({ state: 'detached' });
        for (const mode of ['Radial', 'Tilt', 'Subject', 'Depth']) {
          await button(mode).click();
          await expect.poll(() => button(mode).getAttribute('aria-pressed')).toBe('true');
        }
        await controls.getByLabel('Bokeh').fill('67');
        await controls.getByLabel('Focal range').fill('21');
        expect(requests).toHaveLength(1);
      } finally {
        await browser.close();
      }
    } finally {
      await server.close();
    }
  },
  30000,
);

it('keeps natural focus edits on the active Web look, including offline BYOK fallback', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const adapter = new BrowserStudioAdapter(sample);
  const before = await adapter.loadState();
  const run = (prompt: string) => adapter.runCommand({ locale: 'ko', prompt });
  const focused = await run('가운데 피사체(여자친구)에 포커스되도록 해줘.');
  expect(focused.engine).toBe('smart');
  expect(focused.state.activeVariantId).toBe(before.activeVariantId);
  expect(focused.state.variants).toHaveLength(1);
  expect(focused.state.variants[0].recipe.effects.focus).toMatchObject({
    mode: 'subject',
    center: [0.5, 0.5],
    amount: 26,
    bokeh: 22,
    focalRange: 36,
    maskRef: 'depth-cafe',
  });
  adapter.commandSettings = { model: 'gpt-4o-mini', key: 'test' };
  vi.spyOn(images, 'preview').mockRejectedValue(Error('offline'));
  const offline = await run('오른쪽에 초점을 맞춰줘');
  expect(offline).toMatchObject({ engine: 'smart-fallback', fallback: true });
  expect(offline.state.variants).toHaveLength(1);
  expect(offline.state.variants[0].recipe.effects.focus.center).toEqual([0.72, 0.5]);
  expect((await run('성수동 브런치 느낌으로 보정해줘')).state.variants).toHaveLength(2);
  expect((await run('성수동 브런치 4종 만들어줘')).state.variants).toHaveLength(6);
});
