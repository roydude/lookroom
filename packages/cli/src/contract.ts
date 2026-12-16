import {
  createDefaultRecipe,
  diffRecipes,
  mergeRecipe,
  recordCommandUsage,
  summarizeRecipeChips,
  validateRecipe,
  type AgentCommandResult,
  type agentProviders,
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
export interface SubjectOptions {
  center?: [number, number];
  kind?: 'auto' | 'person' | 'subject';
}
export interface FocusCapabilities {
  nativeSubject: boolean;
  platform: string;
}
export interface NativeMask {
  maskRef: string;
  engine: 'apple-vision';
  width: number;
  height: number;
}

/** Hydrate legacy recipes and never reuse another photo's depth map or instance matte. */
export function recipeForPhoto(input: Recipe, photoId: string): Recipe {
  const recipe =
    input.effects.focus?.depthRef === undefined || input.effects.focus.focalRange === undefined
      ? validateRecipe(input)
      : input;
  const { mode, maskRef } = recipe.effects.focus;
  if (mode !== 'subject' && mode !== 'depth') return recipe;
  const depthRef = recipe.effects.focus.depthRef ? 'depth-' + photoId : null;
  const native = maskRef?.startsWith('vision-' + photoId + '-');
  const ref =
    native && (mode === 'subject' || depthRef)
      ? maskRef
      : ((mode === 'depth' && !depthRef) || maskRef?.startsWith('depth-') ? 'depth-' : 'subject-') + photoId;
  const secondary = ref === depthRef ? null : depthRef;
  return maskRef === ref && recipe.effects.focus.depthRef === secondary
    ? recipe
    : mergeRecipe(recipe, { effects: { focus: { maskRef: ref, depthRef: secondary } } });
}

/** Normalize a visual instruction into an ordinary undoable recipe edit in either adapter. */
export function resolveFocusTarget(
  result: AgentCommandResult,
  photoId: string,
  nativeMaskRef?: string,
): AgentCommandResult {
  const { focusTarget } = result;
  if (!focusTarget) return result;
  const { mode, amount = 26, center = [0.5, 0.5], focalRange = 36, bokeh = 22, invert = false } = focusTarget;
  const maskRef =
    mode === 'subject' ? (nativeMaskRef ?? 'depth-' + photoId) : mode === 'depth' ? 'depth-' + photoId : null;
  const patch = result.recipePatch;
  return {
    ...result,
    recipePatch: {
      ...patch,
      effects: {
        ...patch?.effects,
        focus: {
          ...patch?.effects?.focus,
          mode,
          amount,
          center,
          focalRange,
          focusDepth: null,
          bokeh,
          invert,
          maskRef,
          depthRef: null,
        },
      },
    },
  };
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
export function withoutPhoto(state: StudioState, photoId: string): StudioState {
  const index = state.photos.findIndex((p) => p.id === photoId);
  if (index < 0) throw Error('Photo not found');
  const photos = state.photos.filter((p) => p.id !== photoId);
  const variants = state.variants.filter((v) => v.photoId !== photoId);
  if (state.activePhotoId !== photoId) return { ...state, photos, variants };
  const next = photos[index] ?? photos[index - 1];
  return {
    ...state,
    photos,
    variants,
    activePhotoId: next?.id ?? null,
    activeVariantId: next?.activeVariantId ?? null,
    compareTarget: 'original',
  };
}
// Original is represented by null in the workspace and "original" in the strip.
// Draft IDs only exist while a slider edit is waiting to be saved.
export function editableVariant(v: Variant) {
  return v.id !== 'original' && v.id !== 'draft';
}
export function withoutVariants(state: StudioState, ids: readonly string[]): StudioState {
  const removed = new Set(ids);
  const variants = state.variants.filter((v) => !removed.has(v.id) || !editableVariant(v));
  if (!removed.size || variants.length + removed.size !== state.variants.length)
    throw Error('Variant not found or protected');

  const fallback = (id: string | null) => {
    if (!id || !removed.has(id)) return id;
    const current = state.variants.find((v) => v.id === id)!;
    const siblings = state.variants.filter((v) => v.photoId === current.photoId);
    const index = siblings.indexOf(current);
    for (let distance = 1; distance < siblings.length; distance++) {
      for (const v of [siblings[index - distance], siblings[index + distance]])
        if (v && !removed.has(v.id)) return v.id;
    }
    return null;
  };
  const activeVariantId = fallback(state.activeVariantId);
  return {
    ...state,
    variants,
    photos: state.photos.map((p) =>
      p.activeVariantId && removed.has(p.activeVariantId)
        ? { ...p, activeVariantId: fallback(p.activeVariantId) }
        : p,
    ),
    activeVariantId,
    compareTarget:
      removed.has(state.compareTarget) || state.compareTarget === activeVariantId
        ? 'original'
        : state.compareTarget,
  };
}
export function withoutVariant(state: StudioState, id: string): StudioState {
  return withoutVariants(state, [id]);
}
export function planVariantDeletion(before: StudioState, ids: readonly string[]) {
  const state = withoutVariants(before, ids);
  const removed = new Set(ids);
  return { state, edits: deletionEdits(before, (v) => removed.has(v.id)) };
}
export function deletionEdits(before: StudioState, removed: (v: Variant) => boolean) {
  const edits: Edit[] = [];
  const original = createDefaultRecipe();
  // Undo reverses the edits. Insert from the lowest original index first.
  for (let index = before.variants.length - 1; index >= 0; index--) {
    const v = before.variants[index];
    if (removed(v)) edits.push({ index, before: v, after: null, changes: diffRecipes(v.recipe, original) });
  }
  return edits;
}
export interface Edit {
  index?: number;
  before: Variant | null;
  after: Variant | null;
  changes: Change[];
}
export interface HistoryItem {
  id: string;
  /** ISO 8601, in UTC. */
  timestamp: string;
  actor: string;
  action: 'edit' | 'delete' | 'undo' | 'redo' | 'begin';
  label: string;
  labelEn?: string;
  chips?: string[];
  chipsEn?: string[];
  variantName?: string;
  photoName?: string;
  undone?: boolean;
}
export interface RecordEntry {
  removedPhoto?: { photo: Photo; index: number };
  summary?: string;
  summaryEn?: string;
  /** Transient UI-only edits never enter the recipe undo/redo stacks. */
  uiCommandId?: string;
  usageId?: string;
  actor: string;
  timestamp: string;
  action: HistoryItem['action'];
  edits: Edit[];
  beforeSelection: Selection;
  afterSelection: Selection;
  beforeBindings: Record<string, string | null>;
  afterBindings: Record<string, string | null>;
}
export type HistoryMetadata = Pick<
  RecordEntry,
  'actor' | 'summary' | 'summaryEn' | 'uiCommandId' | 'removedPhoto'
>;
// Keep custom names verbatim. A built-in command can still be understood
// when the user changes the display language after applying it.
function commandLabelEn(result: AgentCommandResult) {
  if (result.summaryEn || result.shortcutId || !/[가-힣]/.test(result.summary)) return result.summaryEn;
  if (result.createVariants)
    return `Added ${result.createVariants.length} look${result.createVariants.length === 1 ? '' : 's'}`;
  if (result.recipePatch || result.applyPreset) return;
  if (result.syncTone !== undefined) return 'Synced tone';
  if (result.uiActions?.length !== 1) return;
  const action = result.uiActions[0];
  switch (action.type) {
    case 'theme':
      return action.value === 'dark' ? 'Dark theme' : 'Light theme';
    case 'compareMode':
      return action.value === 'split' ? 'Split view' : 'Grid view';
    case 'locale':
      return action.value === 'en' ? 'English' : 'Korean';
    case 'filmstrip':
      return 'Filmstrip';
    case 'safeGuide':
      return 'Square guide';
  }
}
export function commandHistory(
  engine: string,
  result: AgentCommandResult,
  changed: boolean,
  id: string,
): HistoryMetadata {
  const transient =
    !changed &&
    result.uiActions?.some(
      (a) => a.type === 'theme' || a.type === 'locale' || a.type === 'filmstrip' || a.type === 'safeGuide',
    );
  return {
    actor: engine === 'local' ? 'instant' : 'agent',
    summary: result.deleteVariants ? undefined : result.summary,
    summaryEn: result.deleteVariants ? undefined : commandLabelEn(result),
    uiCommandId: transient ? id : undefined,
  };
}

type HistoryEvent = HistoryMetadata & {
  timestamp: string;
  action: RecordEntry['action'];
  edits: Pick<Edit, 'before' | 'after'>[];
};
export function isBulkDeletion(edits: HistoryEvent['edits']) {
  return edits.length > 1 && edits.every((e) => !e.after && e.before);
}
function historyLabels({ action, edits, removedPhoto }: HistoryEvent) {
  if (action === 'begin') return ['기록 시작', 'History checkpoint'];
  if (action === 'undo') return ['실행 취소', 'Undo'];
  if (action === 'redo') return ['다시 실행', 'Redo'];
  if (removedPhoto) return ['사진 목록에서 제외', 'Removed photo from list'];
  if (isBulkDeletion(edits)) return [`보정안 ${edits.length}개 삭제`, `Deleted ${edits.length} variants`];
  if (edits.length > 1) {
    const photos = new Set(edits.map((e) => (e.after ?? e.before)?.photoId));
    if (photos.size > 1) return [`사진 ${photos.size}장 보정`, `Edited ${photos.size} photos`];
    return [`보정안 ${edits.length}개 추가`, `Added ${edits.length} looks`];
  }
  const first = edits[0];
  if (!first) return ['보기 변경', 'Changed view'];
  if (!first.after) return ['보정안 삭제', 'Deleted look'];
  if (!first.before) return ['보정안 추가', 'Added look'];
  if (first.before.name !== first.after.name) return ['보정안 이름 변경', 'Renamed look'];
  return ['보정값 변경', 'Adjusted look'];
}

/** Display only fields changed in this edit, including resets to neutral values. */
export function formatHistoryItem(
  id: string,
  event: HistoryEvent,
  photos: Photo[],
  activePhotoId: string | null,
  undone = false,
): HistoryItem {
  const { action, actor, timestamp, summary, summaryEn, edits } = event;
  const { before, after } = edits[0] ?? {};
  const variant = after ?? before;
  const photo = photos.find((p) => p.id === (variant?.photoId ?? activePhotoId));
  const chips = after ? summarizeRecipeChips(after.recipe, 'ko', before?.recipe) : [];
  const chipsEn = after ? summarizeRecipeChips(after.recipe, 'en', before?.recipe) : [];
  const [ko, en] = historyLabels(event);
  const translated =
    summary && chips.length === 1 && summary === chips[0]
      ? chipsEn[0]
      : summary && summary === after?.recipe.name
        ? (after.recipe.nameEn ?? summary)
        : summary;
  return {
    id,
    timestamp,
    actor,
    action: action === 'edit' && (event.removedPhoto || isBulkDeletion(edits)) ? 'delete' : action,
    undone,
    label: summary ?? ko,
    labelEn: summaryEn ?? translated ?? en,
    chips,
    chipsEn,
    photoName: event.removedPhoto?.photo.name ?? photo?.name,
    variantName: event.removedPhoto || isBulkDeletion(edits) ? undefined : variant?.name,
  };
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
  'GET /api/history': Endpoint<never, { items: HistoryItem[] }>;
  'GET /api/agent/status': Endpoint<never, AgentStatus>;
  'PUT /api/agent/settings': Endpoint<AgentSettings, AgentStatus>;
  'POST /api/command': Endpoint<CommandRequest, CommandResponse>;
  'POST /api/agent/command': Endpoint<CommandRequest, CommandResponse>;
  'GET /api/shortcuts': Endpoint<never, ShortcutDictionary>;
  'POST /api/shortcuts': Endpoint<ShortcutUpdate, ShortcutDictionary>;
  'DELETE /api/shortcuts': Endpoint<{ id: string }, ShortcutDictionary>;
  'GET /api/state': Endpoint<never>;
  'GET /api/photos/:id/original': Endpoint<never, Blob>;
  'GET /api/photos/:id/thumbnail': Endpoint<never, Blob>;
  'DELETE /api/photos/:id': Endpoint<never>;
  'GET /api/focus/capabilities': Endpoint<never, FocusCapabilities>;
  'POST /api/masks/:photoId/extract': Endpoint<SubjectOptions, NativeMask>;
  'GET /api/masks/:id': Endpoint<never, Blob>;
  'PUT /api/masks/:id': Endpoint<Blob, { ok: true }>;
  'GET /api/catalog': Endpoint<never, { items: CatalogEntry[] }>;
  'GET /api/luts/:name': Endpoint<never, string>;
  'PUT /api/state/selection': Endpoint<Partial<Selection>>;
  'PUT /api/variants/:id': Endpoint<UpdateVariant>;
  'DELETE /api/variants/:id': Endpoint<never>;
  'POST /api/variants/delete': Endpoint<{ ids: string[] }>;
  'POST /api/variants': Endpoint<AddVariant>;
  'POST /api/sync-tone': Endpoint<{ syncExposure?: boolean }>;
  'POST /api/export': Endpoint<ExportRequest, { manifest: ManifestItem[] }>;
  'POST /api/convert/xmp': Endpoint<ConvertRequest, { recipe: Recipe } | { content: string }>;
  'POST /api/convert/cube': Endpoint<ConvertRequest, { recipe: Recipe } | { content: string }>;
  'POST /api/history/undo': Endpoint<{ uiCommandId?: string }>;
  'POST /api/history/redo': Endpoint<unknown>;
}

export type Provider = (typeof agentProviders)[number];
export interface AgentSettings {
  order: Provider[];
  disabled?: Provider[];
}
export interface AgentStatus extends Required<AgentSettings> {
  available: boolean;
  providers: Provider[];
  installed: Provider[];
  active: Provider | 'smart';
}
export interface CommandResponse {
  fallback?: boolean;
  uiCommandId?: string;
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
  bindRecipe: typeof recipeForPhoto = recipeForPhoto,
) {
  const edits: Edit[] = [];
  const history = result.uiActions?.find((a) => a.type === 'undo' || a.type === 'redo')?.type;
  if (history) return { state: before, edits, history, changed: false, result };
  if (result.deleteVariants) {
    const others = result.deleteVariants === 'others';
    const ids = before.variants
      .filter(
        (v) =>
          v.photoId === before.activePhotoId &&
          editableVariant(v) &&
          (!others || v.id !== before.activeVariantId),
      )
      .map((v) => v.id);
    const n = ids.length;
    return {
      ...(n ? planVariantDeletion(before, ids) : { state: before, edits }),
      history,
      changed: n > 0,
      result: {
        ...result,
        summary: n
          ? `보정안 ${n}개를 삭제했어요`
          : others
            ? '남길 보정안 외에 삭제할 항목이 없어요'
            : '삭제할 보정안이 없어요',
        summaryEn: n
          ? `Deleted ${n} variant${n === 1 ? '' : 's'}`
          : others
            ? 'No other variants to delete'
            : 'No variants to delete',
      },
    };
  }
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
      recipe: bindRecipe(r, photo.id),
    };
    edits.push({
      before: source ?? null,
      after,
      changes: diffRecipes(source?.recipe ?? original, after.recipe),
    });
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
  return { state: changed ? state : before, edits, history, changed, result };
}

export function commandResponse(
  state: StudioState,
  result: AgentCommandResult,
  request: CommandRequest,
  engine: string,
  canUndo: boolean,
  dictionary: ShortcutDictionary,
  id: string,
  uiCommandId?: string,
): CommandResponse {
  const next =
    result.deleteVariants || result.focusTarget || (engine === 'local' && !result.shortcutId)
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
    fallback: engine === 'smart-fallback',
    canUndo,
    chips,
    summary: request.locale === 'en' ? (result.summaryEn ?? result.summary) : result.summary,
    uiActions: result.uiActions ?? [],
    exportPrefill: result.exportPrefill,
    dictionary: next,
    uiCommandId,
    usageId: engine !== 'local' && next !== dictionary ? id : undefined,
  };
}
