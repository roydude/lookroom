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
