import { afterEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDefaultRecipe, mergeRecipe } from '@lookroom/core';
import { i18n, summary, variantName } from '../src/i18n.js';
import { mood, nudge, shortcut, splitKey } from '../src/controls.js';
import { CommandDock } from '../src/Command.js';
import { Slider } from '../src/Slider.js';
import { FocusControls } from '../src/Focus.js';
import { VariantMenu } from '../src/Compare.js';
import { HistoryList, HistoryPopover } from '../src/History.js';
import type { HistoryItem } from '@lookroom/cli/contract';
import { createLocalStudioAdapter } from '../src/adapter.js';
import { createStudioRenderer } from '../src/renderer.js';
const base = createDefaultRecipe();
const variant = {
  id: 'a',
  photoId: 'p',
  name: '카페',
  recipe: mergeRecipe(base, {
    id: 'cafe',
    name: '카페',
    nameEn: 'Cafe',
    summary: '맑아요',
    summaryEn: 'Clean',
  }),
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('keeps both dictionaries complete and preserves custom names', () => {
  expect(Object.keys(i18n.ko).sort()).toEqual(Object.keys(i18n.en).sort());
  for (const labels of Object.values(i18n)) expect(Object.values(labels).every(Boolean)).toBe(true);
  expect(i18n.ko).toMatchObject({ variant: '추가', delete: '삭제', deleted: '보정안을 삭제했어요' });
  expect(i18n.ko).toMatchObject({
    command: '명령',
    chat: 'AI 채팅하기',
    rename: '이름 바꾸기',
    instant: '즉시 실행',
    retryAi: 'AI 재분석',
    revert: '되돌리기',
  });
  expect(i18n.en).toMatchObject({
    command: 'Command',
    chat: 'Chat with AI',
    rename: 'Rename',
    instant: 'Instant',
    retryAi: 'Re-run with AI',
    revert: 'Undo',
  });
  expect(i18n.en).toMatchObject({ variant: 'Add', delete: 'Delete', deleted: 'Look deleted' });
  expect(Object.values(i18n.ko).join('')).not.toContain('변주');
  expect(variantName(variant, 'en')).toBe('Cafe');
  expect(variantName({ ...variant, name: 'A' }, 'en')).toBe('A');
  expect(summary(variant, 'ko')).toBe('맑아요');
  expect(summary(variant, 'en')).toBe('Clean');
});
it('offers rename before duplicate and delete in both locales', () => {
  for (const locale of ['ko', 'en'] as const) {
    const html = renderToStaticMarkup(
      createElement(VariantMenu, {
        locale,
        x: 0,
        y: 0,
        pending: false,
        close: vi.fn(),
        rename: vi.fn(),
        duplicate: vi.fn(),
        remove: vi.fn(),
      }),
    );
    expect(html).toContain('role="menu"');
    expect(html.match(/role="menuitem"/g)).toHaveLength(3);
    expect(html).toContain(i18n[locale].rename);
    expect(html.indexOf(i18n[locale].rename)).toBeLessThan(html.indexOf(i18n[locale].duplicate));
    expect(html).toContain(i18n[locale].duplicate);
    expect(html).toContain(i18n[locale].delete);
  }
});
it('maps the mood pad relative to the chosen look without drift', () => {
  expect(mood(base, 0, 0)).toEqual(base);
  expect(mood(base, 1, 1)).toMatchObject({
    color: { temperature: 32 },
    light: { exposure: 0.85, shadows: 36, contrast: -16 },
  });
  expect(mood(mergeRecipe(base, { color: { temperature: -95 } }), -1, -1).color.temperature).toBe(-100);
  expect(nudge(nudge(base, 'yellowLess'), 'yellowLess')).toMatchObject({
    color: { temperature: -6 },
    hsl: { yellow: { s: -20 } },
  });
  expect(nudge(base, 'filmFeel').curves.luma[0][1]).toBe(0.02);
  expect(base.curves.luma[0][1]).toBe(0);
});
it('moves the divider in bounded steps and exposes the full original at Home', () => {
  expect(splitKey('Home', 0.5, false)).toBe(1);
  expect(splitKey('End', 0.5, false)).toBe(0);
  expect(splitKey('ArrowLeft', 0.5, true)).toBe(0.4);
  expect(splitKey('ArrowRight', 0.5, false)).toBe(0.52);
  expect(splitKey('ArrowRight', 0.99, false)).toBe(1);
});
it('ignores editing fields and distinguishes history and hold shortcuts', () => {
  const keys = { key: 'Z', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true };
  expect(shortcut(keys, 'DIV')).toBe('redo');
  for (const tag of ['input', 'TEXTAREA', 'SELECT']) expect(shortcut(keys, tag)).toBeUndefined();
  expect(shortcut({ ...keys, key: ' ', metaKey: false }, 'DIV')).toBe('hold');
  expect(shortcut({ ...keys, key: 'e' }, 'DIV')).toBe('export');
  for (const ctrlKey of [true, false]) {
    const command = { ...keys, key: 'k', shiftKey: false, metaKey: !ctrlKey, ctrlKey };
    expect(shortcut(command, 'DIV')).toBe('command');
    for (const tag of ['input', 'TEXTAREA', 'SELECT']) expect(shortcut(command, tag)).toBeUndefined();
  }
});
it('renders a labelled master slider with a percentage readout', () => {
  const html = renderToStaticMarkup(
    createElement(Slider, {
      label: i18n.ko.amount,
      value: 93,
      min: 0,
      max: 150,
      unit: '%',
      onChange: () => {},
    }),
  );
  expect(html).toContain('aria-valuetext="93%"');
  expect(html).toContain('max="150"');
  expect(html).toContain('보정 강도');
});
it('wires local paths, WebSocket edit confirmation, reconnect and HTTP fallback', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(async () => new Response(JSON.stringify({ variants: [variant] })));
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('location', { href: 'http://localhost:4310/' });
  const sockets: Socket[] = [];
  class Socket {
    readyState = 1;
    send = vi.fn();
    close = vi.fn();
    onmessage!: (e: { data: string }) => void;
    onclose!: () => void;
    constructor(public url: string) {
      sockets.push(this);
    }
  }
  vi.stubGlobal('WebSocket', Socket);
  const adapter = createLocalStudioAdapter();
  await adapter.focusCapabilities!();
  await adapter.extractNativeSubjectMask!('p', { center: [0.2, 0.7], kind: 'person' });
  await adapter.loadSubjectMask!('vision-p-abc');
  const png = new Blob([], { type: 'image/png' });
  await adapter.saveSubjectMask!('depth-p', png);
  expect(fetch).toHaveBeenCalledWith('/api/focus/capabilities', {});
  expect(fetch).toHaveBeenCalledWith(
    '/api/masks/p/extract',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ center: [0.2, 0.7], kind: 'person' }),
    }),
  );
  expect(fetch).toHaveBeenCalledWith('/api/masks/vision-p-abc');
  expect(fetch).toHaveBeenCalledWith(
    '/api/masks/depth-p',
    expect.objectContaining({ method: 'PUT', body: png }),
  );
  await adapter.loadProxy('a b');
  await adapter.loadThumbnail('p');
  await adapter.loadLut('luts/a.cube');
  expect(fetch).toHaveBeenCalledWith('/api/photos/a%20b/original?proxy=1', {});
  expect(fetch).toHaveBeenCalledWith('/api/photos/p/thumbnail', {});
  expect(fetch).toHaveBeenCalledWith('/api/luts/luts%2Fa.cube', {});
  await adapter.deleteVariant('a b');
  expect(fetch).toHaveBeenCalledWith('/api/variants/a%20b', { method: 'DELETE' });
  const off = adapter.subscribe!(vi.fn());
  const ws = sockets[0];
  expect(String(ws.url)).toBe('ws://localhost:4310/ws');
  const update = adapter.updateVariant('a', { recipe: { amount: 1 } });
  expect(JSON.parse(ws.send.mock.calls[0][0])).toEqual({
    type: 'update_variant',
    id: 'a',
    recipe: { amount: 1 },
  });
  ws.onmessage({ data: JSON.stringify({ type: 'workspace_updated', revision: 3, addedVariants: [] }) });
  expect((await update).variants).toEqual([variant]);
  ws.readyState = 3;
  ws.onclose();
  await adapter.updateVariant('a', { recipe: { amount: 0.3 } });
  expect(fetch).toHaveBeenCalledWith('/api/variants/a', expect.objectContaining({ method: 'PUT' }));
  vi.advanceTimersByTime(500);
  expect(sockets).toHaveLength(2);
  off();
  expect(sockets[1].close).toHaveBeenCalled();
});
it('coalesces obsolete renders, refines the latest and reuses its LUT', async () => {
  vi.useFakeTimers();
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: (_e: unknown) => {} };
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        return worker;
      }
    },
  );
  const loadLut = vi.fn(async () => 'cube');
  const renderer = createStudioRenderer(
    { ...createLocalStudioAdapter(), loadProxy: async () => new Blob(), loadLut },
    'p',
    vi.fn(),
    vi.fn(),
  );
  await Promise.resolve();
  const frame = () => worker.onmessage({ data: { image: {} } });
  frame();
  for (const amount of [0.5, 0.6, 0.7])
    renderer.request(
      [{ ...variant, recipe: mergeRecipe(base, { amount, lut: { src: 'x', intensity: 1 } }) }],
      ['a'],
    );
  await Promise.resolve();
  frame();
  frame();
  vi.advanceTimersByTime(120);
  expect(loadLut).toHaveBeenCalledTimes(1);
  expect(worker.postMessage.mock.calls.slice(1).map(([job]) => [job.recipe.amount, job.edge])).toEqual([
    [0.5, 360],
    [0.7, 360],
    [0.7, 0],
  ]);
  renderer.dispose();
  expect(worker.terminate).toHaveBeenCalled();
});

it('renders local history times, actor labels, exact edit chips and undone indicators in both languages', async () => {
  const timestamp = new Date(2026, 11, 15, 3, 5, 7).toISOString();
  const items: HistoryItem[] = [
    { id: '3', actor: 'user', action: 'undo', timestamp, label: '실행 취소', labelEn: 'Undo' },
    {
      id: '2',
      actor: 'instant',
      action: 'edit',
      timestamp,
      label: '노란기 줄이기',
      labelEn: 'Less yellow',
      chips: ['노란기 -20'],
      chipsEn: ['Yellow -20'],
      undone: true,
    },
    {
      id: '1',
      actor: 'codex',
      action: 'edit',
      timestamp,
      label: '브런치',
      chips: ['노출 +0.3'],
      photoName: 'cafe.jpg',
    },
  ];
  const fetch = vi.fn(async () => Response.json({ items }));
  vi.stubGlobal('fetch', fetch);
  const adapter = createLocalStudioAdapter();
  expect(await adapter.loadHistory!()).toEqual(items);
  expect(fetch).toHaveBeenCalledWith('/api/history', {});
  for (const locale of ['ko', 'en'] as const) {
    const t = i18n[locale];
    const markup = renderToStaticMarkup(createElement(HistoryList, { locale, items }));
    expect(markup).toContain(timestamp);
    expect(markup.match(/>03:05:07<\/time>/g)).toHaveLength(3);
    expect(markup.match(/data-undone="true"/g)).toHaveLength(1);
    expect(markup).toContain(t.historyUndone);
    expect(markup).toContain(t.historyYou);
    expect(markup).toContain(t.historyInstant);
    expect(markup).toContain('>AI<');
    expect(markup).toContain('cafe.jpg');
    expect(markup).toContain(locale === 'en' ? 'Yellow -20' : '노란기 -20');
    expect(markup).toContain('노출 +0.3');
    expect(markup).toContain(t.undo);
    expect(markup.indexOf(t.undo)).toBeLessThan(
      markup.indexOf(locale === 'en' ? 'Less yellow' : '노란기 줄이기'),
    );
    expect(renderToStaticMarkup(createElement(HistoryList, { locale, items: [] }))).toContain(t.historyEmpty);
  }
});
it('keeps the history trigger compact and only shows it for adapters with history', () => {
  const adapter = createLocalStudioAdapter();
  const props = {
    adapter,
    locale: 'ko' as const,
    commandOpen: false,
    closeCommand: vi.fn(),
    onHistory: vi.fn(),
  };
  const trigger = renderToStaticMarkup(createElement(HistoryPopover, props));
  expect(trigger).toContain('aria-label="기록"');
  expect(trigger).toContain('aria-haspopup="dialog"');
  expect(trigger).toContain('aria-expanded="false"');
  expect(trigger).not.toContain('role="dialog"');
  expect(
    renderToStaticMarkup(
      createElement(HistoryPopover, { ...props, adapter: { ...adapter, loadHistory: undefined } }),
    ),
  ).toBe('');
});

it('offers five focus modes, localized consent, and both optical controls in Easy and Pro', () => {
  for (const locale of ['ko', 'en'] as const) {
    const t = i18n[locale];
    for (const pro of [false, true]) {
      const html = renderToStaticMarkup(
        createElement(FocusControls, {
          locale,
          pro,
          recipe: mergeRecipe(base, {
            effects: { focus: { mode: 'depth', maskRef: 'depth-p', amount: 45 } },
          }),
          edit: vi.fn(),
          pick: vi.fn(),
          picking: false,
          overlay: true,
          showOverlay: vi.fn(),
          subject: {
            masks: new Map(),
            state: { status: 'needs-download' },
            download: vi.fn(),
            locating: false,
            depthRef: 'depth-p',
            target: vi.fn(),
          },
        }),
      );
      for (const key of [
        'off',
        'subject',
        'depth',
        'radial',
        'tilt',
        'pickPoint',
        'overlay',
        'bokeh',
        'focalRange',
        'packInfo',
        'packDownload',
      ] as const)
        expect(html).toContain(t[key].replace('&', '&amp;'));
      expect(html).not.toMatch(/modnet|onnx|depth anything/i);
      expect(html.includes(t.feather)).toBe(pro);
    }
  }
});

it('keeps two mask keys separate in the render worker and sends no extra copies for slider changes', async () => {
  const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: (_event: unknown) => {} };
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        return worker;
      }
    },
  );
  const renderer = createStudioRenderer(
    { ...createLocalStudioAdapter(), loadProxy: async () => new Blob() },
    'p',
    vi.fn(),
    vi.fn(),
  );
  await Promise.resolve();
  const finish = () =>
    worker.onmessage({
      data: { image: {}, overlay: worker.postMessage.mock.lastCall?.[0]?.overlay ? {} : undefined },
    });
  finish();
  const looks = (['subject', 'depth'] as const).map((mode, i) => ({
    ...variant,
    id: mode,
    recipe: mergeRecipe(base, {
      effects: { focus: { mode, amount: 45, maskRef: i ? 'depth-p' : 'vision-p-abc' } },
    }),
  }));
  const maps = new Map(
    ['vision-p-abc', 'depth-p'].map((ref, i) => [ref, { width: 1, height: 1, data: Uint8Array.of(i) }]),
  );
  renderer.request(looks, ['subject', 'depth'], maps, 'subject');
  finish();
  finish();
  looks[1].recipe.effects.focus.amount = 85;
  renderer.request(looks, ['subject', 'depth'], maps);
  finish();
  finish();
  const jobs = worker.postMessage.mock.calls.map(([j]) => j);
  expect(jobs.find((j) => j.recipe?.effects.focus.mode === 'subject').depthRef).toBe('depth-p');
  expect(jobs.filter((j) => j.ref).map((j) => j.ref)).toEqual(['vision-p-abc', 'depth-p']);
  expect(jobs.filter((j) => j.recipe).map((j) => [j.recipe.effects.focus.maskRef, j.overlay])).toEqual([
    ['vision-p-abc', true],
    ['depth-p', false],
    ['vision-p-abc', false],
    ['depth-p', false],
  ]);
  renderer.dispose();
});

it('offers bilingual single-look and focus suggestions in the command bar', () => {
  for (const locale of ['ko', 'en'] as const) {
    const t = i18n[locale];
    const render = (adapter: ReturnType<typeof createLocalStudioAdapter>) =>
      renderToStaticMarkup(
        createElement(CommandDock, {
          adapter,
          locale,
          catalog: [],
          grid: false,
          close: vi.fn(),
          submit: vi.fn(),
        }),
      );
    const local = createLocalStudioAdapter();
    const html = render(local);
    expect(html).toContain(t.aiPriority);
    expect(render({ ...local, saveAgentSettings: undefined })).not.toContain(t.aiPriority);
    expect(html).toContain(t.brunch);
    expect(html).toContain(t.focusExample);
    expect(html).toContain(t.commandInput);
    expect(html).not.toMatch(/4종|4 brunch looks/i);
    expect(t.fallback).toContain(locale === 'ko' ? '기본 방식' : 'locally');
  }
});
