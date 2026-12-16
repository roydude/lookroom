import { existsSync } from 'node:fs';
import { readFile, writeFile, rename, mkdir, readdir, appendFile, truncate, stat } from 'node:fs/promises';
import { join, resolve, basename, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import {
  formatHistoryItem,
  recipeForPhoto,
  planVariantDeletion,
  isBulkDeletion,
  deletionEdits,
  withoutPhoto,
} from './contract.js';
import {
  createDefaultRecipe,
  diffRecipes,
  shortcutDictionarySchema,
  updateDictionary,
  type ShortcutDictionary,
  type Recipe,
} from '@lookroom/core';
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
  const state: StudioState = JSON.parse(await readFile(statePath(root), 'utf8'));
  for (const v of state.variants) {
    v.recipe = recipeForPhoto(v.recipe, v.photoId);
    // An installed pack may finish extracting after the AI's single history
    // entry. Hydrate that cache binding without recording a second user edit.
    const focus = v.recipe.effects.focus;
    if (focus.mode !== 'subject' || focus.depthRef || !focus.maskRef?.startsWith('vision-')) continue;
    const ref = 'depth-' + v.photoId;
    if (/^depth-[a-zA-Z0-9_-]+$/.test(ref) && existsSync(join(folder(root), 'masks', ref + '.png')))
      focus.depthRef = ref;
  }
  return state;
}
const log = (root: string) => join(folder(root), 'history.jsonl');
export async function history(root: string): Promise<RecordEntry[]> {
  return (await readFile(log(root), 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const event: RecordEntry = JSON.parse(line);
      for (const { before, after } of event.edits)
        for (const v of [before, after]) if (v) v.recipe = recipeForPhoto(v.recipe, v.photoId);
      return event;
    });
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
  return {
    id: randomUUID(),
    photoId: p.id,
    recipe: recipeForPhoto(recipe, p.id),
    name,
  };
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
export function deleteVariants(s: StudioState, ids: readonly string[]) {
  const { state, edits } = planVariantDeletion(s, ids);
  Object.assign(s, state);
  return edits;
}
export function deleteVariant(s: StudioState, id: string) {
  return deleteVariants(s, [id]);
}
export function removePhoto(s: StudioState, photoId: string) {
  const photo = selected(s, photoId);
  const removedPhoto = { photo, index: s.photos.indexOf(photo) };
  const edits = deletionEdits(s, (v) => v.photoId === photoId);
  Object.assign(s, withoutPhoto(s, photoId));
  return { removedPhoto, edits };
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
const shortcutPath = (root: string) => join(folder(root), 'shortcuts.json');
export async function readShortcuts(root: string): Promise<ShortcutDictionary> {
  const file = shortcutPath(root);
  if (!existsSync(file)) return { shortcuts: [], usage: [] };
  return shortcutDictionarySchema.parse(JSON.parse(await readFile(file, 'utf8')));
}
async function writeShortcuts(root: string, data: ShortcutDictionary) {
  await atomic(shortcutPath(root), JSON.stringify(shortcutDictionarySchema.parse(data), null, 2) + '\n');
}
async function locked<T>(root: string, work: () => Promise<T>) {
  const release = await lockfile.lock(folder(root), {
    retries: { retries: 50, minTimeout: 20, maxTimeout: 200 },
  });
  try {
    return await work();
  } finally {
    await release();
  }
}
type DictionaryChange = (dictionary: ShortcutDictionary) => ShortcutDictionary;
export function changeShortcuts(root: string, change: DictionaryChange) {
  return locked(root, async () => {
    const before = await readShortcuts(root);
    const after = change(before);
    if (after !== before) await writeShortcuts(root, after);
    return after;
  });
}
type MutationResult =
  | void
  | Edit[]
  | (Pick<RecordEntry, 'edits' | 'usageId' | 'summary' | 'summaryEn' | 'uiCommandId' | 'removedPhoto'> & {
      shortcuts?: DictionaryChange;
    });
type Mutation = (s: StudioState) => MutationResult | Promise<MutationResult>;
export async function mutate(
  root: string,
  fn: Mutation,
  actor = 'agent',
  action: RecordEntry['action'] = 'edit',
  init = false,
) {
  if (!init && !existsSync(statePath(root))) throw Error('Workspace missing. Run lookroom init');
  return locked(root, async () => {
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
    const result = await fn(s);
    const command = result && !Array.isArray(result) ? result : undefined;
    const edits = Array.isArray(result) ? result : command?.edits;
    const previous = command?.shortcuts && (await readShortcuts(root));
    const dictionary = previous && command?.shortcuts?.(previous);
    s.revision++;
    const offset = (await stat(log(root))).size;
    if (edits) {
      const entry: RecordEntry = {
        actor,
        usageId: command?.usageId,
        summary: command?.summary,
        summaryEn: command?.summaryEn,
        uiCommandId: command?.uiCommandId,
        removedPhoto: command?.removedPhoto,
        action: action === 'edit' && (command?.removedPhoto || isBulkDeletion(edits)) ? 'delete' : action,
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
      if (dictionary && previous !== dictionary) await writeShortcuts(root, dictionary);
      await atomic(statePath(root), JSON.stringify(s));
    } catch (e) {
      if (edits) await truncate(log(root), offset);
      if (previous && previous !== dictionary) await writeShortcuts(root, previous);
      throw e;
    }
    return s;
  });
}
export async function initialize(root: string) {
  for (const dir of ['cache', 'presets', 'variants', 'masks'])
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
// Replay the full log before applying the display limit. A new edit after undo
// discards the redo branch but the abandoned edits must still look undone.
function replay(entries: RecordEntry[]) {
  const undo: RecordEntry[] = [],
    redo: RecordEntry[] = [];
  const undone = new Set<RecordEntry>();
  const transient = new Map<string, RecordEntry>();
  for (const entry of entries) {
    if (entry.uiCommandId) {
      if (entry.action === 'edit') transient.set(entry.uiCommandId, entry);
      if (entry.action === 'undo') {
        const target = transient.get(entry.uiCommandId);
        if (target) undone.add(target);
        transient.delete(entry.uiCommandId);
      }
      continue;
    }
    if (entry.action === 'edit' || entry.action === 'delete') {
      undo.push(entry);
      redo.length = 0;
    } else if (entry.action === 'undo' && undo.length) {
      const target = undo.pop()!;
      redo.push(target);
      undone.add(target);
    } else if (entry.action === 'redo' && redo.length) {
      const target = redo.pop()!;
      undo.push(target);
      undone.delete(target);
    }
  }
  return { undo, redo, undone, transient };
}

export function appliedHistory(root: string) {
  return locked(root, async () => {
    const [entries, state] = await Promise.all([history(root), readState(root)]);
    const { undone } = replay(entries);
    return entries
      .slice(-50)
      .reverse()
      .map((entry, index) =>
        formatHistoryItem(
          String(entries.length - index),
          entry,
          state.photos,
          entry.afterSelection.activePhotoId,
          undone.has(entry),
        ),
      );
  });
}

export function rewind(
  root: string,
  action: 'undo' | 'redo',
  actor: string,
  expectedRevision?: number,
  uiCommandId?: string,
) {
  return mutate(
    root,
    async (s) => {
      if (expectedRevision !== undefined && s.revision !== expectedRevision) throw Error('Workspace changed');
      const entries = await history(root);
      const { undo, redo, transient } = replay(entries);
      if (uiCommandId) {
        const entry = transient.get(uiCommandId);
        if (action !== 'undo' || !entry || entry !== entries.at(-1)) throw Error('Unknown UI command');
        const usageId = entry.usageId;
        return {
          edits: [],
          uiCommandId,
          shortcuts: (dictionary) =>
            usageId ? updateDictionary(dictionary, { action: 'undo', usageId }, randomUUID()) : dictionary,
        };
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
      // Variant edits need their parent photo present during both undo and redo.
      if (reverse && e.removedPhoto) {
        const { photo, index } = e.removedPhoto;
        // Running init may already have rediscovered this file under a new ID.
        s.photos = s.photos.filter((p) => p.path !== photo.path);
        s.photos.splice(index, 0, photo);
      }
      applyEdits(s, edits);
      // Restore the prior binding of every affected photo, including batch sync targets.
      const bindings = reverse ? e.beforeBindings : e.afterBindings;
      for (const item of edits) {
        const p = selected(s, (item.after ?? item.before)!.photoId);
        p.activeVariantId = bindings?.[p.id] ?? null;
      }
      if (!reverse && e.removedPhoto) Object.assign(s, withoutPhoto(s, e.removedPhoto.photo.id));
      const target = reverse ? e.beforeSelection : e.afterSelection;
      if (target.activePhotoId) select(s, target);
      else Object.assign(s, target);
      const usageId = e.usageId;
      if (reverse && usageId)
        return {
          edits,
          shortcuts: (dictionary) => updateDictionary(dictionary, { action: 'undo', usageId }, randomUUID()),
        };
      return edits;
    },
    actor,
    action,
  );
}
