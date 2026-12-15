import {
  createDefaultRecipe,
  diffRecipes,
  mergeRecipe,
  recordCommandUsage,
  summarizeRecipeChips,
  type AgentCommandResult,
  type CommandRequest,
  type ExportPrefill,
  type ShortcutDictionary,
  type ShortcutUpdate,
  type UiAction,
} from '@lookroom/core';
import type { Analysis, Change, Recipe, RecipePatch } from '@lookroom/core';
import type { CatalogItem } from '@lookroom/registry';
export interface Photo {
  id: string;
  path: string;
  name: string;
  analysis?: Analysis;
  error?: string;
  activeVariantId: string | null;
}
export interface Variant {
  id: string;
  photoId: string;
  name: string;
  recipe: Recipe;
}
/** compareTarget is 'original' or a variant ID on the active photo. split is normalized to [0, 1]. */
export interface Selection {
  activePhotoId: string | null;
  activeVariantId: string | null;
  compareMode: 'split' | 'grid' | 'before' | 'after';
  compareTarget: string;
  split: number;
}
export interface StudioState extends Selection {
  version: '1.0';
  outputs?: string[];
  photos: Photo[];
  variants: Variant[];
  historyCount: number;
  revision: number;
}
export function withoutVariant(state: StudioState, id: string): StudioState {
  const removed = state.variants.find((v) => v.id === id);
  if (!removed) throw Error('Variant not found');
  const siblings = state.variants.filter((v) => v.photoId === removed.photoId);
  const index = siblings.indexOf(removed);
  const fallback = siblings[index - 1]?.id ?? siblings[index + 1]?.id ?? null;
  const activeVariantId = state.activeVariantId === id ? fallback : state.activeVariantId;
  return {
    ...state,
    variants: state.variants.filter((v) => v.id !== id),
    photos: state.photos.map((p) => (p.activeVariantId === id ? { ...p, activeVariantId: fallback } : p)),
    activeVariantId,
    compareTarget:
      state.compareTarget === id || state.compareTarget === activeVariantId
        ? 'original'
        : state.compareTarget,
  };
}
export interface Edit {
  index?: number;
  before: Variant | null;
  after: Variant | null;
  changes: Change[];
}
export interface RecordEntry {
  usageId?: string;
  actor: string;
  timestamp: string;
  action: 'edit' | 'begin' | 'undo' | 'redo';
  edits: Edit[];
  beforeSelection: Selection;
  afterSelection: Selection;
  beforeBindings: Record<string, string | null>;
  afterBindings: Record<string, string | null>;
}
type WithoutUrl<T> = T extends unknown ? Omit<T, 'url'> : never;
export type CatalogEntry = WithoutUrl<CatalogItem> & { local?: boolean };
/** Explicit photoIds take precedence. Otherwise all defaults to true.
 * Without a recipe override, render each photo's active variant (or original).
 */
export interface ExportRequest {
  photoIds?: string[];
  all?: boolean;
  recipe?: Recipe;
  referenceId?: string;
  syncExposure?: boolean;
  target?: Recipe['export']['target'];
  width?: 966 | 1200;
  thumbnail?: '1:1' | '3:2' | 'none';
  quality?: number;
  keepGps?: boolean;
}
export interface ManifestItem {
  input: string;
  outPath: string;
  thumbnailPath?: string;
  thumbnailSize?: number;
  width: number;
  height: number;
  size: number;
  delta?: RecipePatch;
}
export type AddVariant = { photoId?: string; duplicateOf?: string; name?: string; recipe?: RecipePatch };
export type UpdateVariant = { recipe: RecipePatch; name?: string };
export type ConvertRequest = { content: string; name?: string } | { recipe: Recipe; size?: 17 | 33 };
export type ServerMessage =
  | { type: 'workspace_updated'; summary: string; addedVariants: Variant[]; revision: number }
  | { type: 'error'; error: string };
// Debounce slider changes by 300ms on the client. Refetch state on workspace_updated.
export type ClientMessage =
  | ({ type: 'update_variant'; id: string } & UpdateVariant)
  | { type: 'selection'; selection: Partial<Selection> };
type Endpoint<Body, Response = StudioState> = { body: Body; response: Response };
export interface StudioApi {
  'GET /api/agent/status': Endpoint<never, AgentStatus>;
  'POST /api/agent/command': Endpoint<CommandRequest, CommandResponse>;
  'GET /api/shortcuts': Endpoint<never, ShortcutDictionary>;
  'POST /api/shortcuts': Endpoint<ShortcutUpdate, ShortcutDictionary>;
  'DELETE /api/shortcuts': Endpoint<{ id: string }, ShortcutDictionary>;
  'GET /api/state': Endpoint<never>;
  'GET /api/photos/:id/original': Endpoint<never, Blob>;
  'GET /api/photos/:id/thumbnail': Endpoint<never, Blob>;
  'GET /api/catalog': Endpoint<never, { items: CatalogEntry[] }>;
  'GET /api/luts/:name': Endpoint<never, string>;
  'PUT /api/state/selection': Endpoint<Partial<Selection>>;
  'PUT /api/variants/:id': Endpoint<UpdateVariant>;
  'DELETE /api/variants/:id': Endpoint<never>;
  'POST /api/variants': Endpoint<AddVariant>;
  'POST /api/sync-tone': Endpoint<{ syncExposure?: boolean }>;
  'POST /api/export': Endpoint<ExportRequest, { manifest: ManifestItem[] }>;
  'POST /api/convert/xmp': Endpoint<ConvertRequest, { recipe: Recipe } | { content: string }>;
  'POST /api/convert/cube': Endpoint<ConvertRequest, { recipe: Recipe } | { content: string }>;
  'POST /api/history/undo': Endpoint<unknown>;
  'POST /api/history/redo': Endpoint<unknown>;
}

export interface AgentStatus {
  available: boolean;
  providers: ('codex' | 'claude')[];
  active: 'codex' | 'claude' | 'smart';
}
export interface CommandResponse {
  state: StudioState;
  engine: string;
  summary: string;
  chips: string[];
  canUndo: boolean;
  uiActions: UiAction[];
  exportPrefill?: ExportPrefill;
  dictionary: ShortcutDictionary;
  usageId?: string;
}

/** Build the entire command before either adapter commits a single history entry. */
export function planCommand(
  before: StudioState,
  result: AgentCommandResult,
  catalog: CatalogEntry[],
  uid: () => string,
  syncedRecipe: (recipe: Recipe, reference: Analysis, target: Analysis) => Recipe,
) {
  const edits: Edit[] = [];
  const history = result.uiActions?.find((a) => a.type === 'undo' || a.type === 'redo')?.type;
  if (history) return { state: before, edits, history, changed: false };
  const state = { ...before, photos: before.photos.map((p) => ({ ...p })), variants: [...before.variants] };
  const ref = state.photos.find((p) => p.id === state.activePhotoId);
  const current = state.variants.find((v) => v.photoId === ref?.id && v.id === state.activeVariantId);
  const original = createDefaultRecipe();
  let recipe = current?.recipe ?? original;
  function write(photo: Photo, r: Recipe, source?: Variant) {
    const after: Variant = {
      id: source?.id ?? uid(),
      photoId: photo.id,
      name: source?.name ?? r.name,
      recipe: r,
    };
    edits.push({ before: source ?? null, after, changes: diffRecipes(source?.recipe ?? original, r) });
    if (source) state.variants[state.variants.indexOf(source)] = after;
    else state.variants.push(after);
    return after.id;
  }
  if (result.recipePatch || result.applyPreset || result.createVariants || result.syncTone !== undefined) {
    if (!ref) throw Error('No photo selected');
    if (result.applyPreset) {
      const preset = catalog.find((p) => p.kind === 'preset' && p.id === result.applyPreset);
      if (preset?.kind !== 'preset') throw Error('Unknown preset');
      recipe = preset.recipe;
    }
    if (result.recipePatch) recipe = mergeRecipe(recipe, result.recipePatch);
    if (result.applyPreset || result.recipePatch) {
      ref.activeVariantId = write(ref, recipe, result.applyPreset ? undefined : current);
    }
    if (result.createVariants) {
      const ids = result.createVariants.map((r) => write(ref, r));
      ref.activeVariantId = ids[0];
      recipe = result.createVariants[0];
      if (ids.length > 1) state.compareMode = 'grid';
    }
    state.activeVariantId = ref.activeVariantId;
    if (state.activeVariantId !== before.activeVariantId) state.compareTarget = 'original';
    if (result.syncTone !== undefined) {
      for (const target of state.photos) {
        if (target === ref) continue;
        const copy =
          result.syncTone && ref.analysis && target.analysis
            ? syncedRecipe(recipe, ref.analysis, target.analysis)
            : recipe;
        target.activeVariantId = write(target, copy);
      }
    }
  }
  for (const action of result.uiActions ?? [])
    if (action.type === 'compareMode') state.compareMode = action.value;
  if (result.uiActions?.some((a) => a.type === 'safeGuide' && a.value !== 'off')) state.compareMode = 'split';
  const changed = !!edits.length || state.compareMode !== before.compareMode;
  return { state: changed ? state : before, edits, history, changed };
}

export function commandResponse(
  state: StudioState,
  result: AgentCommandResult,
  request: CommandRequest,
  engine: string,
  canUndo: boolean,
  dictionary: ShortcutDictionary,
  id: string,
): CommandResponse {
  const next =
    engine === 'local' && !result.shortcutId
      ? dictionary
      : recordCommandUsage(dictionary, request.prompt, result, id);
  const active = state.variants.find((v) => v.id === state.activeVariantId);
  const chips = result.recipePatch
    ? summarizeRecipeChips(mergeRecipe(createDefaultRecipe(), result.recipePatch), request.locale)
    : active && (result.createVariants || result.applyPreset || result.syncTone !== undefined)
      ? summarizeRecipeChips(active.recipe, request.locale)
      : [];
  return {
    state,
    engine,
    canUndo,
    chips,
    summary: request.locale === 'en' ? (result.summaryEn ?? result.summary) : result.summary,
    uiActions: result.uiActions ?? [],
    exportPrefill: result.exportPrefill,
    dictionary: next,
    usageId: engine !== 'local' && next !== dictionary ? id : undefined,
  };
}
