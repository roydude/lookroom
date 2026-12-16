import { beforeEach, afterEach, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import sharp from 'sharp';
import { critiqueGrade } from '../src/critique.js';
import { presets, matchReferences } from '@lookroom/registry';
import { parseCubeLut, createDefaultRecipe, mergeRecipe } from '@lookroom/core';
import { renderCompareSheet, renderImageFile } from '@lookroom/engine';
import { runCli, createStudioServer, extractAppleVisionMask, hasNativeAppleVision } from '../src/index.js';
import { deleteVariant, mutate, rewind, readState } from '../src/workspace.js';
import { createAgentBridge, parseOutput } from '../src/agent.js';
import { recipeForPhoto } from '../src/contract.js';
import type { StudioState, ServerMessage } from '../src/contract.js';
let dir: string;
const file = (p: string) => join(dir, p);
const read = (p: string) => readFile(file(p), 'utf8');
const bin = fileURLToPath(new URL('../dist/bin.js', import.meta.url));
async function cli(...args: string[]) {
  let line = '';
  const code = await runCli([...args, '--cwd', dir, '--json'], {
    stdout: (s) => (line = s),
    stderr: (s) => (line = s),
  });
  expect(code, line.slice(0, 500)).toBe(0);
  const result = JSON.parse(line);
  expect(result.ok).toBe(true);
  return result;
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lookroom-cli-'));
  for (const [name, background] of [
    ['a.jpg', '#deb57e'],
    ['b.jpg', '#706557'],
  ])
    await sharp({ create: { width: 1700, height: 72, channels: 3, background } })
      .jpeg()
      .toFile(file(name));
  await writeFile(file('r.json'), JSON.stringify(presets[0].recipe));
  await writeFile(file('v.json'), JSON.stringify({ variants: presets.slice(0, 3).map((p) => p.recipe) }));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});
it('exercises discovery, analysis, local catalog, planning, comparison and conversions', async () => {
  const original = await readFile(file('a.jpg'));
  expect((await cli('init')).photoCount).toBe(2);
  expect(await readdir(file('.lookroom'))).toEqual(
    expect.arrayContaining(['history.jsonl', 'state.json', 'cache', 'presets', 'variants']),
  );
  expect((await cli('doctor')).sharp.libvips).toBeTruthy();
  expect((await cli('capabilities')).parameters['light.exposure'].softMax).toBe(1.5);
  const { photos } = await cli('analyze', 'a.jpg', 'b.jpg', '--locale', 'en');
  expect(photos).toHaveLength(2);
  expect(photos[0].matchedReferences).toHaveLength(2);
  expect((await cli('analyze', 'a.jpg', '--query', '풍경 바다')).photos[0].matchedReferences[0].id).toBe(
    'coastal-editorial-landscape',
  );
  expect(photos[0].summary.en).toBeTruthy();
  expect(photos[0].recommendedPresets.length).toBeGreaterThan(1);
  expect(Object.keys(photos[0].tonalDistribution)).toHaveLength(5);
  expect((await cli('catalog', '--query', '카페', '--kind', 'preset')).items[0].id).toBe('cafe-clean-white');
  await cli('add', 'presets/cafe-clean-white');
  await cli('add', 'luts/portra-warm.cube');
  expect((await cli('catalog', '--query', 'cafe')).items.some((i: { local: boolean }) => i.local)).toBe(true);
  const state = await read('.lookroom/state.json');
  const plan = await cli('apply', 'a.jpg', '--recipe', 'r.json', '--plan');
  expect(plan.diff.length).toBeGreaterThan(0);
  expect(await read('.lookroom/state.json')).toBe(state);
  expect(await readdir(file('.lookroom/cache'))).toEqual([]);
  const applied = await cli('apply', 'a.jpg', '--recipe', 'r.json');
  expect((await sharp(applied.outPath).metadata()).width).toBe(1200);
  const sheet = await cli('compare', 'a.jpg', '--recipes', 'v.json');
  expect((await sharp(sheet.outPath).metadata()).format).toBe('png');
  expect(sheet.variants).toHaveLength(3);
  expect((await cli('studio', '--context')).variant.id).toBe(sheet.variants[0].id);
  const convert = (from: string, to: string, input: string) =>
    cli('convert', '--from', from, '--to', to, '--in', input, '--size', '17');
  const xmp = await convert('recipe', 'xmp', 'r.json');
  expect((await convert('xmp', 'recipe', xmp.outPath)).recipe.light.shadows).toBe(
    presets[0].recipe.light.shadows,
  );
  const cube = await convert('recipe', 'cube', 'r.json');
  expect(parseCubeLut(await readFile(cube.outPath, 'utf8')).size).toBe(17);
  const imported = await convert('cube', 'recipe', cube.outPath);
  expect(imported.recipe.lut.intensity).toBe(1);
  await cli('apply', 'a.jpg', '--recipe', imported.outPath);
  expect(await readFile(file('a.jpg'))).toEqual(original);
}, 20000);
it('exports synchronized sRGB photos and representative thumbnails', async () => {
  await cli('init');
  const { manifest } = await cli(
    'export',
    'a.jpg',
    'b.jpg',
    '--recipe',
    'r.json',
    '--target',
    'naver-blog',
    '--sync-exposure',
    '--width',
    '966',
    '--thumbnail',
    '1:1',
  );
  expect(manifest).toHaveLength(2);
  expect(manifest[1].delta.light.exposure).toBeGreaterThan(0);
  for (const item of manifest) {
    expect(await sharp(item.outPath).metadata()).toMatchObject({
      width: 966,
      space: 'srgb',
      hasProfile: true,
    });
    expect(await sharp(item.thumbnailPath).metadata()).toMatchObject({ width: 1200, height: 1200 });
  }
});
it('protects originals and formats binary errors', () => {
  const invoke = (...args: string[]) =>
    spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: 'utf8' });
  expect(invoke('init').status).toBe(0);
  const args = ['apply', 'a.jpg', '--recipe', 'r.json', '--out', 'a.jpg'];
  const error = invoke(...args);
  expect(error.status).toBe(1);
  expect(error.stderr).toMatch(/^✗ .*distinct.*\nFix: lookroom /);
  expect(JSON.parse(invoke(...args, '--json').stdout)).toMatchObject({ ok: false, fix: expect.any(String) });
});
it('restores a deleted look on an inactive photo without changing the current photo', async () => {
  await cli('init');
  const { variantId } = await cli('apply', 'b.jpg', '--recipe', 'r.json');
  await cli('apply', 'a.jpg', '--recipe', 'r.json');
  const before = await readState(dir);
  const deleted = await mutate(dir, (s) => deleteVariant(s, variantId), 'user');
  expect(deleted.activeVariantId).toBe(before.activeVariantId);
  expect(deleted.photos[1].activeVariantId).toBeNull();
  const restored = await rewind(dir, 'undo', 'user');
  expect(restored.photos).toEqual(before.photos);
  expect(restored.variants).toEqual(before.variants);
  expect((await rewind(dir, 'redo', 'user')).variants).toEqual(deleted.variants);
});
it('coordinates CLI, HTTP and WS edits, selection, sync, undo and redo', async () => {
  await cli('init');
  const server = await createStudioServer({ cwd: dir, port: 0 });
  const socket = new WebSocket(server.url.replace('http', 'ws') + '/ws');
  const api = async (path: string, method = 'GET', data?: unknown) => {
    const response = await fetch(server.url + '/api/' + path, { method, body: JSON.stringify(data) });
    const json = await response.json();
    expect(response.status, JSON.stringify(json).slice(0, 250)).toBe(200);
    return json;
  };
  const event = async () => JSON.parse(String((await once(socket, 'message'))[0])) as ServerMessage;
  try {
    await once(socket, 'open');
    const state: StudioState = await api('state');
    expect(state.photos[0].analysis?.width).toBe(1700);
    for (const [suffix, width] of [
      ['original?proxy=1', 1600],
      ['thumbnail', 240],
    ]) {
      const res = await fetch(server.url + '/api/photos/' + state.activePhotoId + '/' + suffix);
      expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).width).toBe(width);
    }
    const added = new Promise<void>((done) => {
      socket.on('message', (raw) => {
        if (JSON.parse(String(raw)).addedVariants?.length === 3) done();
      });
    });
    const { variants } = await cli('compare', 'a.jpg', '--recipes', 'v.json');
    await added;
    const id = variants[0].id;
    const selectionUpdated = event();
    const before = await api('state/selection', 'PUT', { compareTarget: variants[2].id });
    await selectionUpdated;
    const broadcast = event();
    const removed = await api('variants/' + id, 'DELETE');
    expect(await broadcast).toMatchObject({
      type: 'workspace_updated',
      revision: removed.revision,
      addedVariants: [],
    });
    expect(removed.variants).toEqual(before.variants.slice(1));
    expect(removed.activeVariantId).toBe(variants[1].id);
    expect(removed.photos[0].activeVariantId).toBe(variants[1].id);
    expect(JSON.parse((await read('.lookroom/history.jsonl')).trim().split('\n').at(-1)!)).toMatchObject({
      actor: 'user',
      edits: [{ before: variants[0], after: null }],
    });
    const restored = await api('history/undo', 'POST');
    expect(restored.variants).toEqual(before.variants);
    expect(restored.photos).toEqual(before.photos);
    expect(restored.activeVariantId).toBe(id);
    expect((await api('history/redo', 'POST')).variants).toEqual(removed.variants);
    await api('history/undo', 'POST');
    expect((await api('variants/' + variants[2].id, 'DELETE')).compareTarget).toBe('original');
    expect((await api('history/undo', 'POST')).compareTarget).toBe(variants[2].id);
    await cli('history', 'begin', '--who', 'codex');
    const updated = event();
    await api('variants/' + id, 'PUT', { recipe: { hsl: { yellow: { s: -39 } } } });
    expect((await updated).type).toBe('workspace_updated');
    expect(JSON.parse((await read('.lookroom/history.jsonl')).trim().split('\n').at(-1)!).actor).toBe('user');
    const { changes } = await cli('history', '--since', 'mine', '--who', 'codex');
    expect(changes[0].changes).toEqual([
      { path: 'hsl.yellow.s', before: presets[0].recipe.hsl.yellow.s, after: -39 },
    ]);
    await cli('history', 'undo');
    expect((await api('state')).variants[0].recipe.hsl.yellow.s).toBe(presets[0].recipe.hsl.yellow.s);
    expect((await api('history/redo', 'POST')).variants[0].recipe.hsl.yellow.s).toBe(-39);
    expect((await api('state/selection', 'PUT', { split: 0.7 })).split).toBe(0.7);
    const edited = event();
    socket.send(JSON.stringify({ type: 'update_variant', id, recipe: { amount: 0.7 } }));
    await edited;
    expect((await api('state')).variants[0].recipe.amount).toBe(0.7);
    expect((await api('variants', 'POST', { duplicateOf: id })).variants).toHaveLength(4);
    expect((await api('sync-tone', 'POST', { syncExposure: true })).photos[1].activeVariantId).toBeTruthy();
    expect(
      (await api('export', 'POST', { target: 'naver-blog', width: 966, all: false })).manifest[0].width,
    ).toBe(966);
    const xmp = await api('convert/xmp', 'POST', { recipe: presets[0].recipe });
    expect((await api('convert/xmp', 'POST', xmp)).recipe.light.shadows).toBe(
      presets[0].recipe.light.shadows,
    );
    const cube = await api('convert/cube', 'POST', { recipe: presets[0].recipe, size: 17 });
    expect((await api('convert/cube', 'POST', cube)).recipe.lut.intensity).toBe(1);
    expect((await api('catalog')).items.length).toBeGreaterThan(12);
    expect((await fetch(server.url + '/api/luts/portra-warm.cube')).status).toBe(200);
    expect(
      (await fetch(server.url + '/api/state', { headers: { Origin: 'http://other.test' } })).status,
    ).toBe(403);
  } finally {
    socket.terminate();
    await server.close();
  }
}, 20000);
it('runs a detached Studio and cleans up its PID file on shutdown', async () => {
  await cli('init');
  const result = spawnSync(
    process.execPath,
    [bin, 'studio', '--background', '--no-open', '--json', '--port', '0'],
    { cwd: dir, encoding: 'utf8', timeout: 8000 },
  );
  expect(result.status, result.stderr).toBe(0);
  const { pid, url } = JSON.parse(result.stdout);
  try {
    expect(JSON.parse(await read('.lookroom/studio.json'))).toMatchObject({ pid, url });
    expect((await fetch(url + '/api/state')).status).toBe(200);
    expect((await fetch(url)).status).toBe(200);
  } finally {
    process.kill(pid, 'SIGTERM');
    await expect.poll(async () => (await readdir(file('.lookroom'))).includes('studio.json')).toBe(false);
  }
}, 12000);
it('restores all previous photo bindings after undoing sync', async () => {
  await cli('init');
  const { variantId } = await cli('apply', 'b.jpg', '--recipe', 'r.json');
  await cli('apply', 'a.jpg', '--recipe', 'r.json');
  const server = await createStudioServer({ cwd: dir, port: 0 });
  try {
    const sync = await fetch(server.url + '/api/sync-tone', { method: 'POST', body: '{}' });
    expect((await sync.json()).photos[1].activeVariantId).not.toBe(variantId);
    await cli('history', 'undo');
    expect(JSON.parse(await read('.lookroom/state.json')).photos[1].activeVariantId).toBe(variantId);
  } finally {
    await server.close();
  }
});
it('rejects malformed edits and invalid variants without changing state', async () => {
  await cli('init');
  await cli('compare', 'a.jpg', '--recipes', 'v.json');
  const raw = await read('.lookroom/state.json');
  const server = await createStudioServer({ cwd: dir, port: 0 });
  try {
    const res = await fetch(server.url + '/api/variants/' + JSON.parse(raw).activeVariantId, {
      method: 'PUT',
      body: JSON.stringify({ recipe: { amount: 9 } }),
    });
    expect(res.status).toBe(400);
    await writeFile(
      file('bad.json'),
      JSON.stringify([presets[0].recipe, presets[1].recipe, { ...presets[2].recipe, amount: 2 }]),
    );
    const result = spawnSync(process.execPath, [bin, 'compare', 'a.jpg', '--recipes', 'bad.json', '--json'], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(JSON.parse(result.stdout).ok).toBe(false);
    expect(await read('.lookroom/state.json')).toBe(raw);
    expect((await cli('init')).photoCount).toBe(2);
  } finally {
    await server.close();
  }
});

async function commands(agentPath = '', agentTimeoutMs = 3000) {
  await cli('init');
  const server = await createStudioServer({ cwd: dir, port: 0, agentPath, agentTimeoutMs });
  async function api(route: string, body?: unknown, method = body ? 'POST' : 'GET') {
    const response = await fetch(server.url + '/api/' + route, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await response.json();
    expect(response.status, JSON.stringify(json).slice(0, 300)).toBe(200);
    return json;
  }
  return {
    ...server,
    api,
    run: (prompt: string, options = {}) => api('agent/command', { prompt, locale: 'ko', ...options }),
  };
}

it('removes only workspace photos over HTTP and restores interleaved looks and selection in one undo', async () => {
  const { api, url, close } = await commands();
  const socket = new WebSocket(url.replace('http', 'ws') + '/ws');
  try {
    await once(socket, 'open');
    const [a, b] = (await api('state')).photos;
    const original = await readFile(a.path);
    for (const photoId of [a.id, b.id, a.id]) await api('variants', { photoId });
    const [first, other, last] = (await api('state')).variants;
    const before = await api('state/selection', { compareTarget: first.id }, 'PUT');
    const remove = (id: string) => api('photos/' + id, undefined, 'DELETE');
    const broadcast = once(socket, 'message');
    const removed = await remove(a.id);
    expect(JSON.parse(String((await broadcast)[0]))).toMatchObject({
      type: 'workspace_updated',
      revision: removed.revision,
      addedVariants: [],
    });
    expect(removed).toMatchObject({
      photos: [before.photos[1]],
      variants: [other],
      activePhotoId: b.id,
      activeVariantId: other.id,
      compareTarget: 'original',
      historyCount: before.historyCount + 1,
    });
    expect(existsSync(a.path)).toBe(true);
    expect(await readFile(a.path)).toEqual(original);
    expect((await api('history')).items[0]).toMatchObject({
      action: 'delete',
      actor: 'user',
      label: '사진 목록에서 제외',
      labelEn: 'Removed photo from list',
      photoName: a.name,
    });
    expect((await fetch(url + '/api/photos/' + a.id, { method: 'DELETE' })).status).toBe(400);
    expect(await readState(dir)).toEqual(removed);
    expect(await api('history/undo', {})).toMatchObject({
      photos: before.photos,
      variants: before.variants,
      activePhotoId: a.id,
      activeVariantId: last.id,
      compareTarget: first.id,
    });
    expect((await api('history/redo', {})).photos).toEqual(removed.photos);
    await remove(b.id);
    expect(await api('state')).toMatchObject({
      photos: [],
      variants: [],
      activePhotoId: null,
      activeVariantId: null,
      compareTarget: 'original',
    });
    expect(await api('history/undo', {})).toMatchObject({
      photos: removed.photos,
      variants: [other],
      activePhotoId: b.id,
      activeVariantId: other.id,
    });
    expect(await readFile(a.path)).toEqual(original);
  } finally {
    socket.terminate();
    await close();
  }
});

it('deletes a set atomically over HTTP, broadcasts, and restores positions and photo bindings', async () => {
  const { api, url, close } = await commands();
  try {
    const { photos } = await api('state');
    for (const photoId of [photos[0].id, photos[1].id, photos[0].id, photos[0].id, photos[0].id])
      await api('variants', { photoId });
    const {
      variants: [a, b, c, d, e],
    } = await api('state');
    const before = await api('state/selection', { activeVariantId: d.id, compareTarget: e.id }, 'PUT');
    for (const ids of [[], [a.id, 'original'], [a.id, 'unknown'], [null], ['']]) {
      const response = await fetch(url + '/api/variants/delete', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      });
      expect(response.status).toBe(400);
    }
    expect(await api('state')).toEqual(before);
    const socket = new WebSocket(url.replace('http', 'ws') + '/ws');
    try {
      await once(socket, 'open');
      const broadcast = once(socket, 'message');
      const deleted = await api('variants/delete', { ids: [d.id, b.id, c.id, d.id] });
      expect(JSON.parse(String((await broadcast)[0]))).toMatchObject({
        type: 'workspace_updated',
        revision: deleted.revision,
        addedVariants: [],
      });
      expect(deleted.variants).toEqual([a, e]);
      expect(deleted.historyCount).toBe(before.historyCount + 1);
      expect(deleted.activeVariantId).toBe(e.id);
      expect(deleted.compareTarget).toBe('original');
      expect(deleted.photos[0].activeVariantId).toBe(e.id);
      expect(deleted.photos[1].activeVariantId).toBeNull();
      expect((await api('history')).items[0]).toMatchObject({
        actor: 'user',
        action: 'delete',
        label: '보정안 3개 삭제',
        labelEn: 'Deleted 3 variants',
      });
      const restored = await api('history/undo', {});
      expect(restored.variants).toEqual(before.variants);
      expect(restored.photos).toEqual(before.photos);
      expect(restored.compareTarget).toBe(e.id);
      expect(restored.activeVariantId).toBe(d.id);
      const redone = await api('history/redo', {});
      expect(redone.variants).toEqual(deleted.variants);
      expect(redone.photos).toEqual(deleted.photos);
      await api('variants/delete', { ids: [a.id, a.id] });
      expect((await api('history')).items[0]).toMatchObject({
        label: '보정안 삭제',
        labelEn: 'Deleted look',
      });
    } finally {
      socket.close();
    }
  } finally {
    await close();
  }
});

it('limits instant bulk deletion to this photo and leaves empty requests out of undo', async () => {
  const { api, run, close } = await commands();
  try {
    const { photos } = await api('state');
    await api('variants', { photoId: photos[1].id });
    for (const name of ['a', 'b', 'c']) await api('variants', { photoId: photos[0].id, name });
    const before: StudioState = await api('state');
    const [other, , , active] = before.variants;
    expect((await run('보정안 모두 삭제하지 마')).state).toEqual(before);
    for (const [prompt, remaining, summary] of [
      ['이 보정안만 남기고 삭제', [other, active], 'No other variants to delete'],
      ['보정안 모두 삭제', [other], 'No variants to delete'],
    ] as const) {
      const current = await api('state');
      const deleted = await run(prompt);
      expect(deleted).toMatchObject({
        engine: 'local',
        canUndo: true,
        state: { historyCount: current.historyCount + 1 },
      });
      expect(deleted.state.variants).toEqual(remaining);
      expect(deleted.state.activeVariantId).toBe(remaining.length === 1 ? null : active.id);
      expect((await api('history')).items[0]).toMatchObject({
        actor: 'instant',
        action: 'delete',
        label: '보정안 ' + (4 - remaining.length) + '개 삭제',
      });
      const noop = await run(prompt, { locale: 'en' });
      expect(noop.summary).toBe(summary);
      expect(noop.canUndo).toBe(false);
      expect(noop.state).toEqual(deleted.state);
      const restored = await api('history/undo', {});
      expect(restored.variants).toEqual(before.variants);
      expect(restored.photos).toEqual(before.photos);
    }
  } finally {
    await close();
  }
});

it('runs offline, pre-fills export without writing files and undoes a batch as one agent edit', async () => {
  const { api, run, close } = await commands();
  try {
    expect(await api('agent/status')).toEqual({
      available: false,
      providers: [],
      active: 'smart',
      installed: [],
      order: ['codex', 'antigravity', 'claude'],
      disabled: [],
    });
    const before = await api('state');
    const preview = await run('네이버 블로그 966 내보내기');
    expect(preview).toMatchObject({
      engine: 'local',
      exportPrefill: { target: 'naver-blog', width: 966 },
      state: { historyCount: 0 },
    });
    expect(await readdir(dir)).not.toContain('export');

    const batch = await run('성수동 브런치 4종', {
      photoId: before.activePhotoId,
      activeVariantId: null,
    });
    expect(batch).toMatchObject({ engine: 'smart-fallback', canUndo: true, state: { historyCount: 1 } });
    expect(batch.state.variants).toHaveLength(4);
    const entry = JSON.parse((await read('.lookroom/history.jsonl')).trim());
    expect(entry.actor).toBe('agent');
    expect(entry.edits).toHaveLength(4);
    const restored = await api('history/undo', {});
    expect(restored.variants).toEqual(before.variants);
    expect(restored.photos).toEqual(before.photos);
    expect(restored.compareMode).toEqual(before.compareMode);
    expect((await api('history/redo', {})).variants).toEqual(batch.state.variants);
  } finally {
    await close();
  }
});

it('saves, runs, counts and deletes portable shortcuts in the workspace', async () => {
  const { api, run, close } = await commands();
  try {
    expect(await api('shortcuts')).toEqual({ shortcuts: [], usage: [] });
    const saved = await api('shortcuts', {
      action: 'save',
      phrase: '브런치 톤',
      recipePatch: { light: { shadows: 23 } },
    });
    const { id } = saved.shortcuts[0];
    expect(JSON.parse(await read('.lookroom/shortcuts.json'))).toEqual(saved);
    const command = await run('브런치   톤');
    expect(command.engine).toBe('local');
    expect(command.state.variants[0].recipe.light.shadows).toBe(23);
    expect((await api('shortcuts')).shortcuts[0].hits).toBe(1);
    expect((await api('shortcuts', { id }, 'DELETE')).shortcuts).toEqual([]);
    expect(JSON.parse(await read('.lookroom/shortcuts.json')).shortcuts).toEqual([]);
  } finally {
    await close();
  }
});

// Exercise real PATH lookup, child_process I/O and provider envelopes without credentials.
async function mockAgent(provider: 'codex' | 'agy' | 'claude', script: string) {
  await writeFile(file(provider), '#!' + process.execPath + '\n' + script, { mode: 0o700 });
}
it.skipIf(process.platform === 'win32')(
  'validates provider output, counts accepted runs and removes undone usage',
  async () => {
    await mockAgent(
      'codex',
      `
    const text = require('node:fs').readFileSync(0, 'utf8');
    const context = JSON.parse(text.trim().split('\\n').at(-1));
    if (!process.argv.includes('model_reasoning_effort="medium"') || !process.argv.includes('approval_policy="never"') ||
        !process.argv.includes('--json') || process.argv.includes(context.prompt) ||
        !context.selection.activePhotoId || !context.recipe.light || !context.catalog.length ||
        context.matchedReferences.length !== 2 || !context.matchedReferences[0].tonalTarget || !context.analysis.colorCast || context.analysis.exif || context.analysis.histograms) process.exit(1);
    const result = {summary: '그림자를 올렸어요', recipePatch: {light: {shadows: context.recipe.light.shadows + 10}}};
    console.log(JSON.stringify({type:'thread.started'}));
    console.log(JSON.stringify({type: 'item.completed', item: {type:'agent_message', text: JSON.stringify(result)}}));
    console.log(JSON.stringify({type:'turn.completed'}));
  `,
    );
    await mockAgent(
      'claude',
      `
    const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    const [image, prompt] = input.message.content;
    if (!process.argv.includes('-p') || !process.argv.includes('stream-json') ||
        image.source.media_type !== 'image/jpeg' || !image.source.data.startsWith('/9j/') ||
        !prompt.text.includes('preview-') || !prompt.text.includes('nativeSubject')) process.exit(1);
    console.log(JSON.stringify({type: 'system'}));
    console.log(JSON.stringify({result: JSON.stringify({summary: '조금 밝게 보정했어요',recipePatch:{light:{exposure:0.35}}})}));
  `,
    );
    const { api, run, close } = await commands(dir);
    try {
      expect(await api('agent/status')).toEqual({
        available: true,
        providers: ['codex', 'claude'],
        installed: ['codex', 'claude'],
        order: ['codex', 'antigravity', 'claude'],
        disabled: [],
        active: 'codex',
      });
      expect((await run('노란기 -20')).engine).toBe('local');
      const rerun = await run('노란기 -20', { forceAi: true, provider: 'claude' });
      expect(rerun.engine).toBe('claude');
      expect(rerun.state.variants[0].recipe.light.exposure).toBe(0.35);
      const phrase = '브런치 접시 밝히기';
      const first = await run(phrase);
      expect(first.engine).toBe('codex');
      expect(first.state.variants[0].recipe.light.shadows).toBe(10);
      const second = await run(phrase);
      const usage = (await api('shortcuts')).usage.find((u: { phrase: string }) => u.phrase === phrase);
      expect(usage.acceptedCount).toBe(2);
      expect(second.state.variants[0].recipe.light.shadows).toBe(20);
      await api('history/undo', {});
      const accepted = (await api('shortcuts')).usage.find((u: { phrase: string }) => u.phrase === phrase);
      expect(accepted.acceptedCount).toBe(1);
      await run(phrase);
      const promoted = await api('shortcuts', { action: 'accept', normalized: usage.normalized });
      expect(promoted.shortcuts[0].phrase).toBe(phrase);
      expect((await run(phrase)).engine).toBe('local');
    } finally {
      await close();
    }
  },
);

it.skipIf(process.platform === 'win32')('falls back for invalid, failed and stalled agents', async () => {
  await mockAgent(
    'codex',
    `
    const input = require('node:fs').readFileSync(0, 'utf8');
    if (input.includes('blocked-demo')) setTimeout(() => {}, 15000);
    else if (input.includes('broken-demo')) process.exit(1);
    else console.log(JSON.stringify({summary:'invalid',recipePatch:{light:{exposure:15}},download:true}));
  `,
  );
  const { run, close } = await commands(dir, 500);
  try {
    for (const reason of ['invalid-demo', 'broken-demo', 'blocked-demo']) {
      const response = await run(reason + ' 성수동 브런치 4종');
      expect(response).toMatchObject({ engine: 'smart-fallback', fallback: true });
      expect(response.summary).not.toBe('invalid');
    }
    expect(await readdir(dir)).not.toContain('export');
  } finally {
    await close();
  }
});

it.skipIf(process.platform === 'win32')(
  'rejects stale agent replies without overwriting a newer edit',
  async () => {
    await mockAgent(
      'codex',
      `
    const fs = require('node:fs');
    fs.readFileSync(0);
    fs.writeFileSync(${JSON.stringify(file('started'))}, '');
    const timer = setInterval(() => {
      if (fs.existsSync(${JSON.stringify(file('release'))})) {
        clearInterval(timer);
        console.log(JSON.stringify({summary: '늦은 응답', recipePatch: {amount: 0.3}}));
      }
    }, 10);
  `,
    );
    const { api, url, close } = await commands(dir);
    try {
      const pending = fetch(url + '/api/agent/command', {
        method: 'POST',
        body: JSON.stringify({ prompt: '브런치 사진처럼' }),
      });
      await expect.poll(() => readdir(dir)).toContain('started');
      const edit = await api('variants', { recipe: { amount: 0.8 } });
      await writeFile(file('release'), '');
      const reply = await pending;
      expect(reply.status).toBe(400);
      expect(await reply.json()).toEqual({ error: 'Workspace changed' });
      expect(await api('state')).toEqual(edit);
      expect((await api('shortcuts')).usage).toEqual([]);
    } finally {
      await close();
    }
  },
);

it('applies a preset, compound edits and tone sync as separate reversible commands', async () => {
  const { api, run, close } = await commands();
  try {
    const preset = await run('제주 바다');
    expect(preset.engine).toBe('local');
    expect(preset.state.variants[0].recipe.id).toBe('travel-jeju-ocean');
    const edited = await run('노출 +0.3, 그림자 +20, 그리드');
    expect(edited.engine).toBe('smart-fallback');
    expect(edited.state.variants[0].recipe.light).toMatchObject({ exposure: 0.3, shadows: 20 });
    expect(edited.state.compareMode).toBe('grid');
    expect(edited.state.historyCount).toBe(2);
    const synced = await run('톤 동기화');
    expect(synced.state.variants[1].recipe).toEqual(edited.state.variants[0].recipe);
    expect((await api('history/undo', {})).photos).toEqual(edited.state.photos);
    const original = await api('history/undo', {});
    expect(original.variants).toEqual(preset.state.variants);
    expect(original.compareMode).toBe('split');
  } finally {
    await close();
  }
});

it('reports timestamped applied edits, changed values and abandoned undo branches', async () => {
  const { api, run, close } = await commands();
  try {
    expect(await api('history')).toEqual({ items: [] });
    await run('네이버 966');
    expect(await api('history')).toEqual({ items: [] });
    const instant = await run('노란기 -20');
    const ref = instant.state.activeVariantId;
    await api('variants/' + ref, { recipe: { light: { shadows: 18 } } }, 'PUT');
    await api('variants/' + ref, { recipe: { light: { shadows: 0 } } }, 'PUT');
    const { items } = await api('history');
    expect(items).toHaveLength(3);
    expect(items[2]).toMatchObject({
      label: '노란기 -20',
      labelEn: 'Yellow -20',
      actor: 'instant',
      action: 'edit',
      undone: false,
      photoName: 'a.jpg',
      chips: ['노란기 -20'],
      chipsEn: ['Yellow -20'],
    });
    expect(items[1]).toMatchObject({ actor: 'user', chips: ['그림자 +18'], chipsEn: ['Shadows +18'] });
    expect(items[0]).toMatchObject({ actor: 'user', labelEn: 'Adjusted look', chips: ['그림자 0'] });
    for (const item of items) expect(new Date(item.timestamp).toISOString()).toBe(item.timestamp);
    await api('history/undo', {});
    await api('history/undo', {});
    const redone = await api('history/redo', {});
    expect(redone.historyCount).toBe(6);
    const replayed = (await api('history')).items;
    expect(replayed[0]).toMatchObject({ action: 'redo', actor: 'user', chips: ['그림자 +18'] });
    expect(replayed[3]).toMatchObject({ id: items[0].id, undone: true });
    expect(replayed[4]).toMatchObject({ id: items[1].id, undone: false });
    await run('성수동 브런치 4종');
    await run('undo');
    const branch = (await api('history')).items;
    expect(branch[0]).toMatchObject({ actor: 'instant', action: 'undo' });
    expect(branch[1]).toMatchObject({ actor: 'agent', action: 'edit', undone: true });
    expect(branch[5]).toMatchObject({ id: items[0].id, undone: true });
    expect(branch[6]).toMatchObject({ id: items[1].id, undone: false });
  } finally {
    await close();
  }
});

it('tracks transient UI actions separately from undoable edits, checkpoints and the 50-item window', async () => {
  const { api, run, close } = await commands();
  try {
    await run('대비 +10');
    const theme = await run('dark');
    expect(theme.uiCommandId).toBeTruthy();
    await api('history/undo', { uiCommandId: theme.uiCommandId });
    expect((await api('history')).items).toMatchObject([
      { action: 'undo' },
      { actor: 'instant', label: 'dark', undone: true },
      { actor: 'instant', label: '대비 +10', undone: false },
    ]);
    await api('history/undo', {});
    await run('filmstrip');
    await api('history/redo', {});
    expect((await api('history')).items.at(-1).undone).toBe(false);
    for (let i = 0; i < 47; i++) await mutate(dir, () => [], 'codex', 'begin');
    const { items } = await api('history');
    expect(items).toHaveLength(50);
    expect(items[0]).toMatchObject({ actor: 'codex', action: 'begin', labelEn: 'History checkpoint' });
    expect(items.at(-1).action).toBe('undo');
    expect(new Set(items.map((entry: { id: string }) => entry.id)).size).toBe(50);
    expect((await api('history/undo', {})).variants).toHaveLength(0);
  } finally {
    await close();
  }
});

it('accepts bounded PNG masks under independent safe references and keeps mask storage out of history', async () => {
  const { api, url, close } = await commands();
  try {
    const { activePhotoId: id, revision } = await api('state');
    const endpoint = url + '/api/masks/' + id;
    const put = (data: Uint8Array, path = endpoint) =>
      fetch(path, {
        method: 'PUT',
        body: new Uint8Array(data),
        headers: { 'Content-Type': 'image/png' },
      });
    expect((await fetch(endpoint)).status).toBe(404);
    expect((await put(await readFile(file('a.jpg')))).status).toBe(400);
    expect((await put(await sharp(file('a.jpg')).png().toBuffer())).status).toBe(400);
    const png = await sharp(Buffer.from([255, 255, 255, 255, 77, 77, 77, 255]), {
      raw: { width: 2, height: 1, channels: 4 },
    })
      .png()
      .toBuffer();
    for (const ref of ['custom_mask', 'depth-' + id, 'vision-' + id + '-cafe']) {
      const path = url + '/api/masks/' + ref;
      expect((await put(png, path)).status).toBe(200);
      expect(Buffer.from(await (await fetch(path)).arrayBuffer())).toEqual(png);
    }
    expect((await fetch(endpoint)).status).toBe(404);
    expect((await put(png, url + '/api/masks/..%5Cstate')).status).toBe(404);
    expect((await put(png, url + '/api/masks/' + 'x'.repeat(201))).status).toBe(404);
    expect((await put(png, url + '/api/masks/..%2Fstate')).status).toBe(404);
    expect((await put(png.subarray(0, 36))).status).toBe(400);
    expect((await put(png)).status).toBe(200);
    expect((await put(new Uint8Array(8 * 1024 * 1024 + 1))).status).toBe(413);
    expect(await readFile(file('.lookroom/masks/' + id + '.png'))).toEqual(png);
    const get = await fetch(endpoint);
    expect(get.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await get.arrayBuffer())).toEqual(png);
    expect((await api('state')).revision).toBe(revision);
    const legacy = file('.lookroom/masks/subject-' + id + '.png');
    await writeFile(legacy, png);
    await rm(file('.lookroom/masks/' + id + '.png'));
    expect(Buffer.from(await (await fetch(url + '/api/masks/subject-' + id)).arrayBuffer())).toEqual(png);
  } finally {
    await close();
  }
});

it('renders masks in apply, compare and batch, rebinding a synced subject look per photo', async () => {
  const width = 120,
    height = 80;
  const texture = Buffer.from(Array.from({ length: width * height }, (_, i) => (i % 4 < 2 ? 234 : 14)));
  const png = await sharp(texture, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
  await Promise.all(['a', 'b'].map((name) => writeFile(file(name + '.png'), png)));
  const { api, url, close } = await commands();
  try {
    const { photos }: StudioState = await api('state');
    const [a, b] = ['a.png', 'b.png'].map((name) => photos.find((p) => p.name === name)!);
    const subjectMask = {
      width: 4,
      height: 1,
      data: Uint8Array.of(255, 255, 0, 0),
    };
    const mask = await sharp(subjectMask.data, {
      raw: { width: 4, height: 1, channels: 1 },
    })
      .toColourspace('b-w')
      .png()
      .toBuffer();
    expect(
      (
        await fetch(url + '/api/masks/' + a.id, {
          method: 'PUT',
          body: new Uint8Array(mask),
        })
      ).ok,
    ).toBe(true);
    const recipe = mergeRecipe(createDefaultRecipe(), {
      effects: {
        focus: { mode: 'subject', amount: 90, maskRef: 'subject-' + a.id },
      },
    });
    await writeFile(file('r.json'), JSON.stringify(recipe));
    const variants = [
      recipe,
      createDefaultRecipe(),
      mergeRecipe(recipe, { effects: { focus: { maskRef: a.id } } }),
    ];
    const depthRef = 'depth-' + a.id;
    const depth = { width: 8, height: 1, data: Uint8Array.of(0, 0, 0, 60, 120, 210, 255, 255) };
    const map = await sharp(depth.data, { raw: { width: depth.width, height: 1, channels: 1 } })
      .toColourspace('b-w')
      .png()
      .toBuffer();
    expect(
      (await fetch(url + '/api/masks/' + depthRef, { method: 'PUT', body: new Uint8Array(map) })).ok,
    ).toBe(true);
    const depthRecipe = mergeRecipe(recipe, {
      effects: { focus: { mode: 'depth', center: [0.95, 0.5], maskRef: depthRef } },
    });
    variants.push(depthRecipe);
    await writeFile(file('v.json'), JSON.stringify(variants));
    const compare = (a: string, b: string) =>
      Promise.all([a, b].map((p) => readFile(file(p)))).then(([x, y]) => x.equals(y));
    await cli('apply', 'a.png', '--recipe', 'r.json', '--out', 'applied.png');
    await renderImageFile(a.path, recipe, {
      outPath: file('expected.png'),
      target: 'original',
      format: 'png',
      subjectMask,
      thumbnail: { enabled: false },
    });
    expect(await compare('applied.png', 'expected.png')).toBe(true);
    await api('sync-tone', {});
    const state = await readState(dir);
    const copy = state.variants.find((v) => v.photoId === b.id)!;
    expect(copy.recipe.effects.focus.maskRef).toBe('subject-' + b.id);
    await cli('export', 'a.png', 'b.png', '--recipe', 'r.json', '--target', 'original');
    await renderImageFile(a.path, recipe, {
      outPath: file('expected.jpg'),
      target: 'original',
      subjectMask,
      thumbnail: { enabled: false },
    });
    expect(await compare('export/a.jpg', 'expected.jpg')).toBe(true);
    expect(await compare('export/a.jpg', 'export/b.jpg')).toBe(false);
    await api('export', { photoIds: [a.id], target: 'original' });
    expect(await compare('export/a.jpg', 'expected.jpg')).toBe(true);
    await cli('compare', 'a.png', '--recipes', 'v.json', '--out', 'sheet.png', '--locale', 'en');
    await renderCompareSheet(a.path, variants, file('expected-sheet.png'), {
      locale: 'en',
      subjectMask,
      subjectMasks: { [depthRef]: depth },
    });
    expect(await compare('sheet.png', 'expected-sheet.png')).toBe(true);
    await api('export', { photoIds: [a.id], target: 'original', recipe: depthRecipe });
    await renderImageFile(a.path, depthRecipe, {
      outPath: file('expected-depth.jpg'),
      target: 'original',
      subjectMask: depth,
      thumbnail: { enabled: false },
    });
    expect(await compare('export/a.jpg', 'expected-depth.jpg')).toBe(true);
    expect(await compare('expected.jpg', 'expected-depth.jpg')).toBe(false);
    const native = mergeRecipe(recipe, { effects: { focus: { maskRef: 'vision-' + a.id + '-abcd' } } });
    const dual = mergeRecipe(recipe, { effects: { focus: { depthRef } } });
    expect(recipeForPhoto(dual, b.id).effects.focus.depthRef).toBe('depth-' + b.id);
    await api('export', { photoIds: [a.id], target: 'original', recipe: dual });
    await renderImageFile(a.path, dual, {
      outPath: file('expected-dual.jpg'),
      target: 'original',
      subjectMask,
      depthMap: depth,
      thumbnail: { enabled: false },
    });
    expect(await compare('export/a.jpg', 'expected-dual.jpg')).toBe(true);
    expect(await compare('expected.jpg', 'expected-dual.jpg')).toBe(false);
    expect(recipeForPhoto(native, a.id)).toEqual(native);
    expect(recipeForPhoto(native, b.id).effects.focus.maskRef).toBe('subject-' + b.id);
    expect(recipeForPhoto(depthRecipe, b.id).effects.focus.maskRef).toBe('depth-' + b.id);
  } finally {
    await close();
  }
}, 30_000);

it('restores a renamed look and fills in focus defaults for legacy state and history', async () => {
  const { api, close } = await commands();
  try {
    const state: StudioState = await api('variants', { name: 'Before' });
    const id = state.activeVariantId!;
    const renamed = await api('variants/' + id, { name: 'After', recipe: {} }, 'PUT');
    expect(renamed.variants[0].name).toBe('After');
    expect(renamed.variants[0].recipe).toEqual(state.variants[0].recipe);
    for (const name of ['.lookroom/state.json', '.lookroom/history.jsonl']) {
      const old = (await read(name))
        .trim()
        .split('\n')
        .map((line) =>
          JSON.stringify(JSON.parse(line), (key, value) => (key === 'focus' ? undefined : value)),
        );
      await writeFile(file(name), old.join('\n') + '\n');
    }
    expect((await api('state')).variants[0].recipe.effects.focus.mode).toBe('off');
    expect((await api('history')).items[0].labelEn).toBe('Renamed look');
    const undone = await api('history/undo', {});
    expect(undone.variants).toEqual(state.variants);
  } finally {
    await close();
  }
});

it('advertises only available focus capabilities and validates extraction requests', async () => {
  const { api, url, close } = await commands();
  try {
    const { activePhotoId: id } = await api('state');
    expect(await api('focus/capabilities')).toEqual({
      platform: process.platform,
      nativeSubject: process.platform === 'darwin' && (await hasNativeAppleVision()),
    });
    const extract = (id: string, body: unknown) =>
      fetch(url + '/api/masks/' + id + '/extract', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    expect((await extract('missing', {})).status).toBe(404);
    for (const invalid of [{ center: [-1, 0] }, { kind: 'animal' }, { output: '/tmp/foo' }])
      expect((await extract(id, invalid)).status).toBe(400);
    if (!(await hasNativeAppleVision())) expect((await extract(id, {})).status).toBe(503);
  } finally {
    await close();
  }
}, 100_000);

it.skipIf(process.platform !== 'darwin')(
  'extracts a real Apple Vision matte, caches by point and resolves a visual command before committing',
  async () => {
    const sample = fileURLToPath(new URL('../../../apps/web/public/samples/food.jpg', import.meta.url));
    expect(await hasNativeAppleVision()).toBe(true);
    const source = await sharp(sample).metadata();
    const verify = async (png: Buffer) => {
      expect(await sharp(png).metadata()).toMatchObject({ format: 'png', channels: 1, depth: 'uchar' });
      const values = await sharp(png).toColourspace('b-w').raw().toBuffer();
      expect(values.some((v) => v < 40)).toBe(true);
      expect(values.some((v) => v > 215)).toBe(true);
    };
    const out = file('vision.png');
    const input = file('a.jpg');
    await sharp(sample).withMetadata({ orientation: 6 }).jpeg().toFile(input);
    expect(await extractAppleVisionMask(input, out, { kind: 'subject', center: [0.5, 0.5] })).toEqual({
      width: source.height,
      height: source.width,
    });
    await verify(await readFile(out));
    await rm(out);
    await writeFile(input, await readFile(sample));
    await mockAgent(
      'codex',
      `
      const fs = require('node:fs');
      const context = JSON.parse(fs.readFileSync(0, 'utf8').trim().split('\\n').at(-1));
      const image = process.argv[process.argv.indexOf('-i') + 1];
      if (!image.endsWith('.jpg') || !fs.existsSync(image) || !context.focusCapabilities.nativeSubject ||
          !context.recipe.effects.focus || !context.analysis.colorCast) process.exit(1);
      console.log(JSON.stringify({summary:'앞쪽 음식에 초점을 맞췄어요',
        recipePatch:{light:{contrast:11}},
        focusTarget:{mode:'subject', center:[0.5,0.6], kind:'subject', amount:64, focalRange:18, bokeh:45}}));
    `,
    );
    const { api, run, url, close } = await commands(dir);
    try {
      const { activePhotoId: id, revision } = await api('state');
      const extract = (center: number[]) => api('masks/' + id + '/extract', { center, kind: 'subject' });
      const first = await extract([0.5, 0.5]);
      expect(first).toMatchObject({ engine: 'apple-vision', width: source.width, height: source.height });
      expect(first.maskRef.startsWith('vision-' + id + '-')).toBe(true);
      expect(await extract([0.5, 0.5])).toEqual(first);
      await verify(Buffer.from(await (await fetch(url + '/api/masks/' + first.maskRef)).arrayBuffer()));
      expect((await api('state')).revision).toBe(revision);
      const response = await run('앞쪽 음식만 선명하게 보여줘', { forceAi: true });
      expect(response.engine).toBe('codex');
      const { recipe } = response.state.variants[0];
      expect(recipe.light.contrast).toBe(11);
      const focus = recipe.effects.focus;
      expect(focus).toMatchObject({
        mode: 'subject',
        center: [0.5, 0.6],
        amount: 28,
        focalRange: 18,
        bokeh: 28,
      });
      expect(focus.maskRef).not.toBe(first.maskRef);
      await verify(await readFile(file('.lookroom/masks/' + focus.maskRef + '.png')));
      expect(focus.maskRef).toBe((await extract([0.5, 0.6])).maskRef);
      expect((await readState(dir)).variants[0].recipe.effects.focus).toEqual(focus);
      const previews = (await readdir(file('.lookroom/cache'))).filter((p) => p.startsWith('preview-'));
      expect(previews).toHaveLength(1);
      const meta = await sharp(file('.lookroom/cache/' + previews[0])).metadata();
      expect(meta.format).toBe('jpeg');
      expect(Math.max(meta.width, meta.height)).toBe(512);
      expect(meta.exif).toBeUndefined();
      const inverted = await run('포커스 반전');
      expect(inverted.state.variants[0].recipe.effects.focus).toEqual({ ...focus, invert: true });
      await api('history/undo', {});
      expect((await api('history/undo', {})).variants).toHaveLength(0);
      const local = await run('피사체 포커스 50');
      expect(local.engine).toBe('local');
      expect(local.state.variants[0].recipe.effects.focus.maskRef).toMatch(/^vision-/);
    } finally {
      await close();
    }
  },
  120_000,
);

it.skipIf(process.platform !== 'darwin')(
  'selects separate Vision instances at top-left normalized points',
  async () => {
    const photo = fileURLToPath(new URL('../../../apps/web/public/samples/cafe.jpg', import.meta.url));
    const points: [number, number][] = [
      [0.7, 0.25],
      [0.5, 0.6],
    ];
    const out = file('matte.png');
    for (const [index, center] of points.entries()) {
      const { width, height } = await extractAppleVisionMask(photo, out, { center });
      const pixels = await sharp(out).toColourspace('b-w').raw().toBuffer();
      const sample = ([x, y]: [number, number]) =>
        pixels[Math.floor(y * height) * width + Math.floor(x * width)];
      expect(sample(center)).toBeGreaterThan(200);
      expect(sample(points[1 - index])).toBeLessThan(50);
    }
  },
  30_000,
);

it('reads balanced replies inside fences, JSONL messages and extra text', () => {
  const command = {
    summary: 'A } brace and "quoted" { text',
    focusTarget: { mode: 'subject', center: [0.2, 0.6] },
  };
  const fenced = ['Here is the edit:', '```json', JSON.stringify(command, null, 2), '```', 'Done.'].join(
    '\n',
  );
  for (const provider of ['codex', 'claude'] as const) expect(parseOutput(provider, fenced)).toEqual(command);
  const message = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: fenced } });
  expect(parseOutput('codex', message + '\n{"type":"turn.completed"}')).toEqual(command);
  expect(parseOutput('claude', JSON.stringify({ type: 'result', result: fenced }))).toEqual(command);
  for (const response of [JSON.stringify(command), fenced]) {
    const output = JSON.stringify({ status: 'SUCCESS', response });
    expect(parseOutput('antigravity', output)).toEqual(command);
    for (const failure of [{ status: 'ERROR' }, { error: 'out of credits' }])
      expect(() => parseOutput('antigravity', JSON.stringify({ response, ...failure }))).toThrow(
        'Agent failed',
      );
  }
  expect(() => parseOutput('codex', message + '\n{"type":"turn.failed"}')).toThrow();
  expect(() => parseOutput('claude', JSON.stringify({ result: fenced + fenced }))).toThrow();
});

it.skipIf(process.platform === 'win32')(
  'tries the next installed CLI only in auto mode on failures, invalid output or timeout',
  async () => {
    await mockAgent(
      'codex',
      `
    const text = require('node:fs').readFileSync(0,'utf8');
    const input = JSON.parse(text.trim().split('\\n').at(-1));
    if (input.prompt.includes('timeout')) setTimeout(()=>{},10000);
    else if (input.prompt.includes('invalid')) console.log(JSON.stringify({summary:'bad',recipePatch:{amount:99}}));
    else process.exit(1);
  `,
    );
    await mockAgent(
      'claude',
      `
    const fs = require('node:fs');
    const input = JSON.parse(fs.readFileSync(0,'utf8'));
    if (!input.message.content[0].source.data.startsWith('/9j/')) process.exit(1);
    fs.appendFileSync(${JSON.stringify(file('attempts'))},'1');
    console.log(JSON.stringify({type:'result',result:'Here is the command '+JSON.stringify({summary:'Got it',recipePatch:{light:{contrast:19}}})+' done.'}));
  `,
    );
    const { run, close } = await commands(dir, 650);
    try {
      for (const failure of ['exit', 'invalid', 'timeout']) {
        const response = await run('soft shadows ' + failure);
        expect(response).toMatchObject({ engine: 'claude', fallback: false, summary: 'Got it' });
        expect(response.state.variants).toHaveLength(1);
        expect(response.state.variants[0].recipe.light.contrast).toBe(19);
      }
      expect(await run('soft shadows exit', { provider: 'codex' })).toMatchObject({
        engine: 'smart-fallback',
        fallback: true,
      });
      expect(await read('attempts')).toBe('111');
    } finally {
      await close();
    }
  },
  15000,
);

it('keeps a failed visual command in place and creates just one new mood by default', async () => {
  await writeFile(
    file('a.jpg'),
    await readFile(new URL('../../../apps/web/public/samples/food.jpg', import.meta.url)),
  );
  if (process.platform !== 'win32')
    await mockAgent('codex', "require('node:fs').readFileSync(0);process.exit(1)");
  const { run, close } = await commands(dir);
  try {
    const first = await run('성수동 브런치 느낌으로 보정해줘');
    expect(first.state.variants).toHaveLength(1);
    const id = first.state.activeVariantId;
    for (const prompt of [
      '가운데 피사체(여자친구)에 포커스되도록 해줘.',
      '가운데 피사체(여자친구)에 포커스되도록 해줘.',
    ]) {
      const response = await run(prompt);
      expect(response).toMatchObject({
        engine: 'smart-fallback',
        fallback: true,
        state: { activeVariantId: id },
      });
      expect(response.state.variants).toHaveLength(1);
      const focus = response.state.variants[0].recipe.effects.focus;
      expect(focus).toMatchObject({
        mode: 'subject',
        center: [0.5, 0.5],
        amount: 26,
        bokeh: 22,
        focalRange: 36,
      });
      expect(focus.maskRef).toMatch((await hasNativeAppleVision()) ? /^vision-/ : /^depth-/);
    }
    expect((await run('성수동 브런치 4종 만들어줘')).state.variants).toHaveLength(5);
  } finally {
    await close();
  }
}, 100000);

it.skipIf(process.platform === 'win32')(
  'runs agy in isolation with preview-only permissions and keeps Claude last on automatic retry',
  async () => {
    const log = JSON.stringify(file('attempts'));
    await mockAgent(
      'codex',
      `
      const fs = require('node:fs');
      fs.readFileSync(0);
      fs.appendFileSync(${log}, 'codex\\n');
      process.exit(1);
    `,
    );
    await mockAgent(
      'agy',
      `
      const fs = require('node:fs');
      const args = process.argv.slice(2);
      fs.appendFileSync(${log}, 'agy\\n');
      const files = fs.readdirSync('.');
      fs.writeFileSync(${JSON.stringify(file('agy-input'))}, JSON.stringify({
        args, cwd: process.cwd(), files, stdin: fs.readFileSync(0,'utf8'),
        preview: files.length ? fs.readFileSync('preview.jpg').toString('base64') : null,
      }));
      if (args[0].includes('bad-json')) console.log('invalid response');
      else console.log(JSON.stringify({status:'SUCCESS', response:JSON.stringify({
        summary:'OK', recipePatch:{light:{contrast:11}}
      })}));
    `,
    );
    await mockAgent(
      'claude',
      `
      const fs = require('node:fs');
      fs.readFileSync(0);
      fs.appendFileSync(${log}, 'claude\\n');
      console.log(JSON.stringify({result:JSON.stringify({summary:'OK',recipePatch:{light:{contrast:12}}})}));
    `,
    );
    const bridge = createAgentBridge(dir, 2500);
    const flags = [
      '--output-format',
      'json',
      '--effort',
      'medium',
      '--disable-slash-commands',
      '--sandbox',
      '--print-timeout',
      '3s',
    ];
    expect((await bridge.invoke('auto', 'check photo', file('a.jpg'))).engine).toBe('antigravity');
    expect(await read('attempts')).toBe('codex\nagy\n');
    const visual = JSON.parse(await read('agy-input'));
    expect(visual).toEqual({
      args: [
        '--print=Read ./preview.jpg in the current directory to inspect the photo visually before answering.\ncheck photo',
        ...flags,
        '--dangerously-skip-permissions',
      ],
      cwd: expect.stringContaining('lookroom-agent-'),
      files: ['preview.jpg'],
      stdin: '',
      preview: (await readFile(file('a.jpg'))).toString('base64'),
    });
    await expect(readdir(visual.cwd)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await bridge.invoke('auto', 'bad-json')).engine).toBe('claude');
    expect(await read('attempts')).toBe('codex\nagy\ncodex\nagy\nclaude\n');
    expect(JSON.parse(await read('agy-input'))).toMatchObject({
      args: ['--print=bad-json', ...flags],
      files: [],
      stdin: '',
      preview: null,
    });
  },
);

it.skipIf(process.platform === 'win32')(
  'persists validated workspace priorities and uses enabled providers for both command routes',
  async () => {
    const order = ['codex', 'antigravity', 'claude'];
    for (const name of ['codex', 'agy', 'claude'] as const)
      await mockAgent(
        name,
        `
        const fs = require('node:fs');
        fs.readFileSync(0);
        fs.appendFileSync(${JSON.stringify(file('attempts'))}, '${name}\\n');
        const result = {summary:'Done',recipePatch:{light:{shadows:14}}};
        console.log(JSON.stringify(${name === 'agy' ? "{status:'SUCCESS',response:JSON.stringify(result)}" : 'result'}));
      `,
      );
    const { url, api, run, close } = await commands(dir);
    try {
      expect(await api('agent/status')).toEqual({
        available: true,
        installed: order,
        providers: order,
        active: 'codex',
        order,
        disabled: [],
      });
      const settings = { order: ['claude', 'codex', 'antigravity'], disabled: ['codex'] };
      const saved = await api('agent/settings', { order: ['claude'], disabled: ['codex'] }, 'PUT');
      expect(saved).toEqual({
        ...settings,
        available: true,
        installed: order,
        providers: ['claude', 'antigravity'],
        active: 'claude',
      });
      expect(JSON.parse(await read('.lookroom/agent-settings.json'))).toEqual(settings);
      for (const invalid of [
        {},
        { order: ['agy'] },
        { order: ['codex', 'codex'] },
        { order, disabled: ['unknown'] },
        { order, disabled: ['claude', 'claude'] },
        { order, active: 'codex' },
      ]) {
        const res = await fetch(url + '/api/agent/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(invalid),
        });
        expect(res.status).toBe(400);
      }
      expect(await api('agent/status')).toEqual(saved);
      expect((await api('command', { prompt: 'soft afternoon glow' })).engine).toBe('claude');
      expect(await api('agent/settings', { order: [], disabled: ['codex'] }, 'PUT')).toMatchObject({
        order,
        providers: ['antigravity', 'claude'],
        active: 'antigravity',
      });
      expect((await run('gentle afternoon light')).engine).toBe('antigravity');
      expect(await api('agent/settings', { order, disabled: order }, 'PUT')).toMatchObject({
        available: false,
        providers: [],
        active: 'smart',
        installed: order,
      });
      expect((await run('cafe mood')).engine).toBe('smart-fallback');
      expect(await read('attempts')).toBe('claude\nagy\n');
      expect(await api('agent/settings', { order: [] }, 'PUT')).toMatchObject({
        order,
        disabled: [],
        providers: order,
        active: 'codex',
      });
    } finally {
      await close();
    }
  },
);

it('preserves crisp portrait tone and detail, correcting only extreme HDR and unrequested blur', () => {
  const pixels = {
    width: 5,
    height: 1,
    data: Uint8Array.from(
      [
        [24, 20, 18],
        [229, 149, 83],
        [119, 114, 111],
        [135, 125, 123],
        [227, 222, 216],
      ].flatMap((rgb) => [...rgb, 255]),
    ),
  };
  const limits = matchReferences('portrait')[0].guardrails;
  const crisp = mergeRecipe(createDefaultRecipe(), {
    light: { contrast: 14, whites: 10, blacks: -10 },
    color: { vibrance: 16 },
    detail: { clarity: 6, dehaze: 6, texture: 8, sharpening: 14 },
    effects: { focus: { mode: 'subject', amount: 24 } },
  });
  const check = (recipe: typeof crisp) =>
    critiqueGrade(pixels, recipe, 'overcast full-body portrait', limits);
  const result = check(crisp);
  expect(result.recipe).toEqual(crisp);
  expect(Object.values(result.issues).some(Boolean)).toBe(false);
  const vivid = mergeRecipe(crisp, {
    light: { contrast: 18, whites: 14, blacks: -12 },
    color: { vibrance: 20 },
    detail: { clarity: 10, dehaze: 10, sharpening: 20 },
  });
  expect(check(vivid).recipe).toEqual(vivid);
  const threshold = mergeRecipe(crisp, { detail: { clarity: 18, dehaze: 18 } });
  expect(check(threshold).recipe).toEqual(threshold);
  const overdone = check(
    mergeRecipe(crisp, {
      detail: { clarity: 19, dehaze: 90 },
      effects: { focus: { amount: 96, bokeh: 90 } },
    }),
  );
  expect(overdone.issues).toMatchObject({ crunchy: true, excessive: true });
  expect(overdone.recipe.detail).toEqual({
    ...crisp.detail,
    clarity: limits.maxClarity,
    dehaze: limits.maxDehaze,
  });
  expect(overdone.recipe.effects.focus).toMatchObject({ amount: 30, bokeh: 28 });
  expect(overdone.recipe.light).toEqual(crisp.light);
  expect(overdone.recipe.color).toEqual(crisp.color);
  const blown = check(mergeRecipe(crisp, { light: { exposure: 3 } }));
  expect(blown.issues.clipped).toBe(true);
  // The brightest patch still clips at +0.35 EV, so only exposure must revert.
  expect(blown.recipe.light).toEqual(crisp.light);
  expect(check(blown.recipe).issues.clipped).toBe(false);
  expect(blown.recipe.detail).toEqual(crisp.detail);
});

it('avoids compounding dull highlights and desaturation on flat originals while respecting muted requests', () => {
  const pixels = {
    width: 3,
    height: 1,
    data: Uint8Array.of(100, 95, 89, 255, 132, 127, 117, 255, 162, 156, 142, 255),
  };
  const limits = matchReferences('portrait')[0].guardrails;
  const weak = mergeRecipe(createDefaultRecipe(), {
    light: { exposure: 0.05, contrast: 4, highlights: -16, shadows: 9 },
    color: { saturation: -3 },
  });
  const checked = critiqueGrade(pixels, weak, 'overcast portrait', limits).recipe;
  expect(checked.light.contrast).toBe(4);
  expect(checked.light.highlights).toBeGreaterThan(-16);
  expect(checked.color.saturation).toBe(0);
  expect(critiqueGrade(pixels, weak, '저채도 인물', limits).recipe).toEqual(weak);
  const focused = mergeRecipe(weak, { effects: { focus: { mode: 'radial', amount: 24 } } });
  expect(critiqueGrade(pixels, focused, 'focus', limits, {}, weak).recipe).toEqual(focused);
});

it('checks perceptual shadow lift, orange clipping, local contrast and explicitly requested strong blur', () => {
  const limits = matchReferences('food')[0].guardrails;
  const pixels = {
    width: 4,
    height: 1,
    data: Uint8Array.of(26, 22, 18, 255, 234, 142, 70, 255, 125, 125, 125, 255, 80, 80, 80, 255),
  };
  const check = (recipe: ReturnType<typeof createDefaultRecipe>, prompt = 'food') =>
    critiqueGrade(pixels, recipe, prompt, limits);
  const washed = check(mergeRecipe(createDefaultRecipe(), { light: { exposure: 3 } }));
  expect(washed.issues.washed).toBe(true);
  expect(washed.recipe.light.exposure).toBeLessThan(3);
  const neon = check(
    mergeRecipe(createDefaultRecipe(), { color: { saturation: 100 }, hsl: { orange: { s: 100 } } }),
  );
  expect(neon.issues.neon).toBe(true);
  expect(neon.recipe.color.saturation).toBeLessThan(100);
  const crunchy = check(
    mergeRecipe(createDefaultRecipe(), {
      curves: {
        luma: [
          [0, 0],
          [0.38, 0],
          [0.45, 1],
          [1, 1],
        ],
      },
    }),
  );
  expect(crunchy.issues.crunchy).toBe(true);
  const strong = mergeRecipe(createDefaultRecipe(), { effects: { focus: { mode: 'radial', amount: 95 } } });
  expect(check(strong).recipe.effects.focus.amount).toBe(28);
  expect(check(strong, 'heavy background blur').recipe.effects.focus.amount).toBe(95);
  expect(check(strong, 'focus 24').recipe.effects.focus.amount).toBe(28);
  expect(check(strong, 'focus 95').recipe.effects.focus.amount).toBe(95);
  expect(check(strong, 'avoid heavy background blur').recipe.effects.focus.amount).toBe(28);
});

it.skipIf(process.platform === 'win32')(
  'checks AI edits and generated looks before writing a single undoable entry',
  async () => {
    await mockAgent(
      'codex',
      `
    const context=JSON.parse(require('node:fs').readFileSync(0,'utf8').trim().split('\\n').at(-1));
    const recipe=context.recipe;
    if (context.matchedReferences[0].id!=='editorial-bistro-food' ||
        context.analysis.flatContrast !== true || typeof context.analysis.possibleHaze !== 'boolean') process.exit(1);
    recipe.detail.clarity=100;
    recipe.detail.dehaze=95;
    recipe.light.exposure=3;
    recipe.effects.focus={...recipe.effects.focus,mode:'radial',amount:94};
    console.log(JSON.stringify(context.prompt.includes('look') ? {summary:'food',createVariants:[recipe]} :
      {summary:'food',recipePatch:{light:recipe.light,detail:recipe.detail,effects:recipe.effects}}));
  `,
    );
    const { run, api, close } = await commands(dir);
    try {
      for (const prompt of ['food polish', 'food look']) {
        const response = await run(prompt, { forceAi: true });
        expect(response.engine).toBe('codex');
        const [v] = response.state.variants;
        expect(v.recipe.light.exposure).toBeCloseTo(0.35);
        expect(v.recipe.detail.clarity).toBe(12);
        expect(v.recipe.detail.dehaze).toBe(12);
        expect(v.recipe.effects.focus.amount).toBe(28);
        expect((await api('history/undo', {})).variants).toHaveLength(0);
      }
    } finally {
      await close();
    }
  },
);
