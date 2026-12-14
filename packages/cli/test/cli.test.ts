import { beforeEach, afterEach, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import sharp from 'sharp';
import { presets } from '@lookroom/registry';
import { parseCubeLut } from '@lookroom/core';
import { runCli, createStudioServer } from '../src/index.js';
import { deleteVariant, mutate, rewind, readState } from '../src/workspace.js';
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
  expect((await convert('xmp', 'recipe', xmp.outPath)).recipe.light.shadows).toBe(28);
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
    expect(changes[0].changes).toEqual([{ path: 'hsl.yellow.s', before: -34, after: -39 }]);
    await cli('history', 'undo');
    expect((await api('state')).variants[0].recipe.hsl.yellow.s).toBe(-34);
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
    expect((await api('convert/xmp', 'POST', xmp)).recipe.light.shadows).toBe(28);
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
