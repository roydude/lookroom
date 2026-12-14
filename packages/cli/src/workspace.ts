import { existsSync } from 'node:fs';
import { readFile, writeFile, rename, mkdir, readdir, appendFile, truncate, stat } from 'node:fs/promises';
import { join, resolve, basename, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import { withoutVariant } from './contract.js';
import { createDefaultRecipe, diffRecipes, type Recipe } from '@lookroom/core';
import type { Photo, Variant, StudioState, Selection, RecordEntry, Edit } from './contract.js';
export const folder = (root: string) => join(root, '.lookroom');
export const statePath = (root: string) => join(folder(root), 'state.json');
export function discover(cwd: string) {
  let root = resolve(cwd);
  while (!existsSync(statePath(root))) {
    if (root === dirname(root)) return resolve(cwd);
    root = dirname(root);
  }
  return root;
}
export async function atomic(file: string, data: string | Buffer) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  await writeFile(tmp, data, { flag: 'wx' });
  await rename(tmp, file);
}
export async function readState(root: string): Promise<StudioState> {
  if (!existsSync(statePath(root))) throw Error('Workspace missing. Run lookroom init');
  return JSON.parse(await readFile(statePath(root), 'utf8'));
}
const log = (root: string) => join(folder(root), 'history.jsonl');
export async function history(root: string): Promise<RecordEntry[]> {
  return (await readFile(log(root), 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
export function photo(s: StudioState, path: string) {
  let p = s.photos.find((x) => x.path === path);
  if (!p) {
    p = { path, name: basename(path), id: randomUUID(), activeVariantId: null };
    s.photos.push(p);
    s.activePhotoId ??= p.id;
  }
  return p;
}
export function selected(s: StudioState, id = s.activePhotoId) {
  const p = s.photos.find((x) => x.id === id);
  if (!p) throw Error('Photo not found');
  return p;
}
export function variant(s: StudioState, id = s.activeVariantId) {
  const v = s.variants.find((x) => x.id === id);
  if (!v) throw Error('Variant not found');
  return v;
}
export function current(s: StudioState, p: Photo) {
  return p.activeVariantId ? variant(s, p.activeVariantId).recipe : createDefaultRecipe();
}
export function makeVariant(p: Photo, recipe: Recipe, name = recipe.name): Variant {
  return { id: randomUUID(), photoId: p.id, recipe, name };
}
export function selection({ activePhotoId, activeVariantId, compareMode, compareTarget, split }: Selection) {
  return { activePhotoId, activeVariantId, compareMode, compareTarget, split };
}
export function select(s: StudioState, patch: Partial<Selection>) {
  const p = selected(s, patch.activePhotoId === undefined ? s.activePhotoId : patch.activePhotoId);
  if (p.id !== s.activePhotoId) s.compareTarget = 'original';
  const id = patch.activeVariantId === undefined ? p.activeVariantId : patch.activeVariantId;
  if (id !== null && variant(s, id).photoId !== p.id) throw Error('Variant belongs to another photo');
  const target = patch.compareTarget ?? s.compareTarget;
  if (target !== 'original' && variant(s, target).photoId !== p.id) throw Error('Invalid compare target');
  p.activeVariantId = id;
  Object.assign(s, patch, { activePhotoId: p.id, activeVariantId: id });
}
export function edit(before: Variant | null, after: Variant | null): Edit {
  return {
    before,
    after,
    changes: diffRecipes(before?.recipe ?? createDefaultRecipe(), after?.recipe ?? createDefaultRecipe()),
  };
}
export function deleteVariant(s: StudioState, id: string) {
  const v = variant(s, id);
  const index = s.variants.indexOf(v);
  Object.assign(s, withoutVariant(s, id));
  return [{ ...edit(v, null), index }];
}
export function applyEdits(s: StudioState, edits: Edit[]) {
  for (const { before, after, index } of edits) {
    const v = after ?? before!;
    const i = s.variants.findIndex((x) => x.id === v.id);
    if (i < 0 && after) s.variants.splice(index ?? s.variants.length, 0, after);
    else if (after) s.variants[i] = after;
    else if (i >= 0) s.variants.splice(i, 1);
    const p = selected(s, v.photoId);
    if (!after && p.activeVariantId === v.id) p.activeVariantId = null;
    if (after) p.activeVariantId = after.id;
  }
}
export function register(s: StudioState, variants: Variant[]) {
  const edits = variants.map((v) => edit(null, v));
  applyEdits(s, edits);
  const v = variants[0];
  select(s, { activePhotoId: v.photoId, activeVariantId: v.id });
  return edits;
}
type Mutation = (s: StudioState) => void | Edit[] | Promise<void | Edit[]>;
export async function mutate(
  root: string,
  fn: Mutation,
  actor = 'agent',
  action: RecordEntry['action'] = 'edit',
  init = false,
) {
  if (!init && !existsSync(statePath(root))) throw Error('Workspace missing. Run lookroom init');
  const release = await lockfile.lock(folder(root), {
    retries: { retries: 50, minTimeout: 20, maxTimeout: 200 },
  });
  try {
    const s: StudioState =
      init && !existsSync(statePath(root))
        ? {
            version: '1.0',
            photos: [],
            variants: [],
            historyCount: 0,
            revision: 0,
            activePhotoId: null,
            activeVariantId: null,
            compareMode: 'split',
            compareTarget: 'original',
            split: 0.5,
          }
        : await readState(root);
    const bindings = () => Object.fromEntries(s.photos.map((p) => [p.id, p.activeVariantId]));
    const beforeSelection = selection(s),
      beforeBindings = bindings();
    const edits = await fn(s);
    s.revision++;
    const offset = (await stat(log(root))).size;
    if (edits) {
      const entry: RecordEntry = {
        actor,
        action,
        timestamp: new Date().toISOString(),
        beforeSelection,
        afterSelection: selection(s),
        beforeBindings,
        afterBindings: bindings(),
        edits,
      };
      await appendFile(log(root), JSON.stringify(entry) + '\n');
      s.historyCount++;
    }
    try {
      await atomic(statePath(root), JSON.stringify(s));
    } catch (e) {
      if (edits) await truncate(log(root), offset);
      throw e;
    }
    return s;
  } finally {
    await release();
  }
}
export async function initialize(root: string) {
  for (const dir of ['cache', 'presets', 'variants'])
    await mkdir(join(folder(root), dir), { recursive: true });
  await appendFile(log(root), '');
  return mutate(
    root,
    async (s) => {
      for (const dir of [root, join(root, 'photos')]) {
        if (!existsSync(dir)) continue;
        for (const f of (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
          a.name.localeCompare(b.name),
        )) {
          if (
            f.isFile() &&
            /\.(jpe?g|png|webp|heic|avif)$/i.test(f.name) &&
            !s.outputs?.includes(join(dir, f.name))
          )
            photo(s, join(dir, f.name));
        }
      }
    },
    'agent',
    'edit',
    true,
  );
}
export function rewind(root: string, action: 'undo' | 'redo', actor: string) {
  return mutate(
    root,
    async (s) => {
      const undo: RecordEntry[] = [],
        redo: RecordEntry[] = [];
      for (const e of await history(root)) {
        if (e.action === 'edit') {
          undo.push(e);
          redo.length = 0;
        }
        if (e.action === 'undo') redo.push(undo.pop()!);
        if (e.action === 'redo') undo.push(redo.pop()!);
      }
      const reverse = action === 'undo';
      const e = (reverse ? undo : redo).at(-1);
      if (!e) throw Error('Nothing to ' + action);
      const edits = reverse
        ? e.edits
            .slice()
            .reverse()
            .map((x) => ({ ...edit(x.after, x.before), index: x.index }))
        : e.edits;
      applyEdits(s, edits);
      // Restore the prior binding of every affected photo, including batch sync targets.
      const bindings = reverse ? e.beforeBindings : e.afterBindings;
      for (const item of edits) {
        const p = selected(s, (item.after ?? item.before)!.photoId);
        p.activeVariantId = bindings?.[p.id] ?? null;
      }
      const target = reverse ? e.beforeSelection : e.afterSelection;
      if (target.activePhotoId) select(s, target);
      else Object.assign(s, target);
      return edits;
    },
    actor,
    action,
  );
}
