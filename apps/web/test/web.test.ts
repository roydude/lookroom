import { expect, it, vi, afterEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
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

it('persists subject masks separately from edits, scopes them to each export and omits local IDs in shares', async () => {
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
  expect(await adapter.loadSubjectMask('cafe')).toBeNull();
  await adapter.saveSubjectMask('cafe', png);
  expect((await adapter.loadState()).revision).toBe(before.revision);
  const reopened = new BrowserStudioAdapter(sample);
  const cached = await reopened.loadSubjectMask('cafe');
  expect(cached?.type).toBe('image/png');
  expect(await cached?.arrayBuffer()).toEqual(await png.arrayBuffer());
  expect(await reopened.loadSubjectMask('food')).toBeNull();
  const { state, engine } = await reopened.runCommand({
    prompt: '인물 모드 50',
    locale: 'ko',
  });
  expect(engine).toBe('local');
  const recipe = state.variants.find((v) => v.id === state.activeVariantId)!.recipe;
  expect(recipe.effects.focus).toMatchObject({
    mode: 'subject',
    amount: 50,
    maskRef: 'subject-cafe',
  });
  expect(decodeRecipe(encodeRecipe(recipe))?.effects.focus).toMatchObject({
    mode: 'subject',
    maskRef: null,
  });
  const synced = await reopened.syncTone(false);
  expect(synced.variants.find((v) => v.photoId === 'food')?.recipe.effects.focus.maskRef).toBe(
    'subject-food',
  );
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
  expect(render.mock.calls[1][1].effects.focus.maskRef).toBe('subject-food');
  expect(render.mock.calls[1][6]).toBeUndefined();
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
});
