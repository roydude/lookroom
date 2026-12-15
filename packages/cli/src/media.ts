import { readFile, readdir, mkdir, realpath, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, basename, dirname, parse, resolve } from 'node:path';
import {
  recipeSchema,
  analyzeRgbaBuffer,
  mergeRecipe,
  createDefaultRecipe,
  parseCubeLut,
  xmpToRecipe,
  recipeToXmp,
  validateRecipe,
  type Analysis,
  type Recipe,
} from '@lookroom/core';
import { synced, recipeToCube, decodeImageFile, renderImageFile } from '@lookroom/engine';
import { searchCatalog, getCatalogItem, presets, matchReferences } from '@lookroom/registry';
import { focusMapsFor } from './masks.js';
import { atomic, folder, readState, statePath } from './workspace.js';
import type { CatalogEntry, ExportRequest, ManifestItem, Photo } from './contract.js';
import { z } from 'zod';
export async function analyze(path: string) {
  const { data, width, height, metadata, exif } = await decodeImageFile(path);
  const tags: Record<string, unknown> = {
    format: metadata?.format,
    space: metadata?.space,
    hasProfile: metadata?.hasProfile,
  };
  for (const k of [
    'Make',
    'Model',
    'ISO',
    'ExposureTime',
    'FNumber',
    'FocalLength',
    'ColorSpace',
    'DateTimeOriginal',
    'LensModel',
  ])
    if (exif?.[k] != null) tags[k] = exif[k];
  return analyzeRgbaBuffer(data, width, height, tags);
}
export function report(path: string, a: Analysis, query = '') {
  const category = {
    'warm-indoor': 'cafe',
    night: 'night',
    backlit: 'portrait',
    'neutral-product': 'product',
    dark: 'food',
    overexposed: 'dessert',
    general: 'travel',
  }[a.sceneHint];
  const matchedReferences = matchReferences(query, a);
  const recommendedPresets = [
    ...new Set([
      ...matchedReferences.map((ref) => ref.presetId),
      ...presets.filter((p) => p.category === category).map((p) => p.id),
      ...presets.map((p) => p.id),
    ]),
  ].slice(0, 3);
  return {
    path,
    ...a,
    summary: { ko: a.diagnosis.map((d) => d.ko).join(' '), en: a.diagnosis.map((d) => d.en).join(' ') },
    matchedReferences,
    recommendedPresets,
    starterRecipe: mergeRecipe(createDefaultRecipe(), {
      ...a.starterDelta,
      id: 'starter',
      name: '기본 보정',
      nameEn: 'Starter',
    }),
  };
}
export { synced } from '@lookroom/engine';
const local = (root: string) => join(folder(root), 'presets');
export async function items(root: string, query = '', category?: string, kind?: string) {
  const all: CatalogEntry[] = searchCatalog().map((item) => {
    if (item.kind === 'preset') return item;
    const { url, ...entry } = item;
    return entry;
  });
  if (existsSync(local(root)))
    for (const f of await readdir(local(root), { withFileTypes: true })) {
      if (!f.isFile() || !/\.(json|cube)$/i.test(f.name)) continue;
      const id = parse(f.name).name;
      const meta = getCatalogItem(id);
      const base = {
        id,
        name: id,
        nameEn: id,
        category: 'local',
        summary: '',
        summaryEn: '',
        intent: '',
        intentEn: '',
        tags: [] as string[],
        tagsEn: [] as string[],
        local: true,
      };
      if (f.name.toLowerCase().endsWith('.cube')) {
        const original = all.find((i) => i.id === id && i.kind === 'lut');
        all.push({ ...base, ...original, kind: 'lut', src: f.name });
      } else {
        const recipe = validateRecipe(JSON.parse(await readFile(join(local(root), f.name), 'utf8')));
        all.push({
          ...base,
          ...(meta?.kind === 'preset' ? meta : {}),
          kind: 'preset',
          recipe,
          name: recipe.name,
          nameEn: recipe.nameEn ?? recipe.name,
          category: recipe.category,
          summary: recipe.summary,
          summaryEn: recipe.summaryEn ?? recipe.summary,
        });
      }
    }
  const tokens = query.normalize().toLowerCase().trim().split(/\s+/);
  return all.filter(({ kind: k, category: c, ...item }) => {
    const haystack = [
      k,
      c,
      item.id,
      item.name,
      item.nameEn,
      item.summary,
      item.summaryEn,
      item.intent,
      item.intentEn,
      ...item.tags,
      ...item.tagsEn,
    ]
      .join(' ')
      .normalize()
      .toLowerCase();
    return (
      (!kind || kind === k) && (!category || category === c) && tokens.every((t) => haystack.includes(t))
    );
  });
}
export async function cubeText(root: string, src: string) {
  const name = basename(src).replace(/\.cube$/, '') + '.cube';
  const file = join(local(root), name);
  if (existsSync(file) && (await realpath(file)) === join(await realpath(local(root)), name))
    return readFile(file, 'utf8');
  const item = getCatalogItem(name);
  if (item?.kind !== 'lut') throw Error('Unknown LUT ' + name);
  return readFile(item.url, 'utf8');
}
export async function lutFor(root: string, r: Recipe) {
  return r.lut.src && r.lut.intensity ? parseCubeLut(await cubeText(root, r.lut.src)) : undefined;
}
export async function importCube(root: string, content: string, name = 'imported.cube') {
  const lut = parseCubeLut(content);
  const id =
    basename(name)
      .replace(/\.cube$/i, '')
      .replace(/[^\p{L}\p{N}_-]/gu, '_') || 'imported';
  const file = join(local(root), id + '.cube');
  if (existsSync(file) && (await readFile(file, 'utf8')) !== content)
    throw Error('LUT exists with different contents. Choose a different name');
  await atomic(file, content);
  return mergeRecipe(createDefaultRecipe(), {
    id,
    name: lut.title || id,
    lut: { src: id + '.cube', intensity: 1 },
  });
}
export async function convert(
  root: string,
  from: string,
  to: string,
  input: string,
  name: string,
  size = 33,
) {
  if (
    !['xmp', 'recipe', 'cube'].includes(from) ||
    !['xmp', 'recipe', 'cube'].includes(to) ||
    from === to ||
    ![17, 33].includes(size)
  )
    throw Error('Invalid conversion or LUT size');
  if (from === 'cube' && to === 'xmp') throw Error('XMP cannot encode a 3D LUT. Convert to recipe instead');
  const recipe =
    from === 'recipe'
      ? validateRecipe(JSON.parse(input))
      : from === 'xmp'
        ? xmpToRecipe(input)
        : await importCube(root, input, name);
  if (to === 'recipe') return JSON.stringify(recipe, null, 2);
  if (to === 'xmp') return recipeToXmp(recipe);
  const lut = await lutFor(root, recipe);
  return recipeToCube(recipe, lut, size);
}
export const exportSchema = z.strictObject({
  photoIds: z.array(z.string()).optional(),
  all: z.boolean().optional(),
  referenceId: z.string().optional(),
  recipe: recipeSchema.optional(),
  target: z.enum(['original', 'naver-blog', 'instagram']).optional(),
  width: z.union([z.literal(966), z.literal(1200)]).optional(),
  quality: z.number().int().min(1).max(100).optional(),
  thumbnail: z.enum(['none', '1:1', '3:2']).optional(),
  keepGps: z.boolean().optional(),
  syncExposure: z.boolean().optional(),
});
export async function guardOutputs(root: string, inputs: string[], outputs: string[]) {
  const paths = new Set([
    ...inputs.map((p) => resolve(p)),
    statePath(root),
    join(folder(root), 'history.jsonl'),
    join(folder(root), 'studio.json'),
  ]);
  if (existsSync(statePath(root))) for (const p of (await readState(root)).photos) paths.add(p.path);
  const keys = new Set<string>();
  async function key(path: string) {
    const s = await stat(path).catch(() => null);
    return s ? s.dev + ':' + s.ino : resolve(path);
  }
  for (const p of paths) keys.add(await key(p));
  for (const p of outputs) {
    const k = await key(p);
    if (keys.has(k)) throw Error('Input and output paths must be distinct: ' + p);
    keys.add(k);
  }
}
export async function batch(
  root: string,
  photos: { path: string; recipe: Recipe; analysis?: Analysis }[],
  opts: ExportRequest,
  out = join(root, 'export'),
  reference?: string,
) {
  if (!photos.length) throw Error('No photos selected');
  const ref = opts.syncExposure ? await analyze(reference ?? photos[0].path) : undefined;
  const manifest: ManifestItem[] = [];
  const names = new Set<string>();
  const jobs = photos.map((p) => {
    let name = parse(p.path).name,
      n = 1;
    while (names.has(name.toLowerCase()) || names.has(name.toLowerCase() + '-thumb'))
      name = parse(p.path).name + '-' + ++n;
    names.add(name.toLowerCase());
    names.add(name.toLowerCase() + '-thumb');
    return { ...p, outPath: join(out, name + '.jpg'), thumbnailPath: join(out, name + '-thumb.jpg') };
  });
  await guardOutputs(
    root,
    [...photos.map((p) => p.path), ...(reference ? [reference] : [])],
    jobs.flatMap((j) =>
      opts.thumbnail && opts.thumbnail !== 'none' ? [j.outPath, j.thumbnailPath] : [j.outPath],
    ),
  );
  const sources = new Map<string, Photo>();
  if (
    photos.some((p) => ['subject', 'depth'].includes(p.recipe.effects.focus.mode)) &&
    existsSync(statePath(root))
  )
    for (const p of (await readState(root)).photos) sources.set(p.path, p);
  await mkdir(out, { recursive: true });
  for (const { path, recipe: base, analysis, outPath, thumbnailPath } of jobs) {
    const { recipe, delta } = ref
      ? synced(base, ref, analysis ?? (await analyze(path)))
      : { recipe: base, delta: undefined };
    const aspect = opts.thumbnail === '3:2' ? '3:2' : '1:1';
    const result = await renderImageFile(path, recipe, {
      outPath,
      thumbnailPath,
      lut: await lutFor(root, recipe),
      ...(await focusMapsFor(root, recipe, sources.get(path))),
      target: opts.target ?? recipe.export.target,
      format: 'jpeg',
      maxWidth: opts.width ?? recipe.export.maxWidth,
      quality: opts.quality ?? 90,
      stripGps: !opts.keepGps,
      thumbnail: {
        enabled: !!opts.thumbnail && opts.thumbnail !== 'none',
        aspect,
        size: aspect === '1:1' ? 1200 : 1300,
      },
    });
    manifest.push({ input: path, ...result, delta });
  }
  return { manifest };
}
