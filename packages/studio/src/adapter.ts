import type {
  AddVariant,
  CommandResponse,
  AgentStatus,
  AgentSettings,
  FocusCapabilities,
  SubjectOptions,
  HistoryItem,
  CatalogEntry,
  ExportRequest,
  ManifestItem,
  Selection,
  ServerMessage,
  StudioState,
  UpdateVariant,
} from '@lookroom/cli/contract';
import { recipeForPhoto } from '@lookroom/cli/contract';
import { extractDepth, packInstalled } from './subjectMask.js';
import type { Recipe, CommandRequest, ShortcutUpdate, ShortcutDictionary } from '@lookroom/core';
export {
  withoutPhoto,
  withoutVariant,
  withoutVariants,
  planCommand,
  commandResponse,
} from '@lookroom/cli/contract';
export type Format = 'xmp' | 'cube';
type StateResult = Promise<StudioState>;
export interface StudioAdapter {
  readonly stripsMetadata?: boolean;
  agentStatus?(): Promise<AgentStatus>;
  saveAgentSettings?(settings: AgentSettings): Promise<AgentStatus>;
  runCommand?(input: CommandRequest): Promise<CommandResponse>;
  loadShortcuts?(): Promise<ShortcutDictionary>;
  updateShortcuts?(input: ShortcutUpdate): Promise<ShortcutDictionary>;
  loadState(): StateResult;
  loadHistory?(): Promise<HistoryItem[]>;
  loadCatalog(): Promise<CatalogEntry[]>;
  focusCapabilities?(): Promise<FocusCapabilities>;
  extractNativeSubjectMask?(photoId: string, opts?: SubjectOptions): Promise<{ maskRef: string }>;
  loadSubjectMask?(maskRef: string): Promise<Blob | null>;
  saveSubjectMask?(maskRef: string, maskPng: Blob): Promise<void>;
  loadProxy(id: string): Promise<Blob | ImageData>;
  loadThumbnail(id: string): Promise<Blob>;
  loadLut(name: string): Promise<string>;
  select(selection: Partial<Selection>): StateResult;
  addVariant(input: AddVariant): StateResult;
  deleteVariant(id: string): StateResult;
  deleteVariants(ids: string[]): StateResult;
  updateVariant(id: string, input: UpdateVariant): StateResult;
  syncTone(syncExposure: boolean): StateResult;
  history(action: 'undo' | 'redo', uiCommandId?: string): StateResult;
  exportPhotos(input: ExportRequest): Promise<{ manifest: ManifestItem[] }>;
  importRecipe(format: Format, content: string, name: string): Promise<Recipe>;
  saveRecipe(format: Format, recipe: Recipe): Promise<string>;
  addPhotos?(files: File[]): StateResult;
  removePhoto?(id: string): StateResult;
  subscribe?(listener: (event: ServerMessage | null) => void): () => void;
}
export function createLocalStudioAdapter(base = ''): StudioAdapter {
  async function request(path: string, data?: unknown, method?: string) {
    const res = await fetch(
      base + '/api/' + path,
      data === undefined
        ? method
          ? { method }
          : {}
        : {
            method: method ?? 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          },
    );
    if (!res.ok) throw Error((await res.json()).error);
    return res;
  }
  const json = async (path: string, data?: unknown, method?: string) =>
    (await request(path, data, method)).json();
  let socket: WebSocket | undefined;
  let pending: ((event: ServerMessage | null) => void) | undefined;
  const loadState = (): StateResult => json('state');
  return {
    loadState,
    loadHistory: async () => (await json('history')).items,
    agentStatus: () => json('agent/status'),
    saveAgentSettings: (settings) => json('agent/settings', settings, 'PUT'),
    runCommand: (input) => json('agent/command', input),
    loadShortcuts: () => json('shortcuts'),
    updateShortcuts: (input) =>
      input.action === 'delete' ? json('shortcuts', { id: input.id }, 'DELETE') : json('shortcuts', input),
    loadCatalog: async () => (await json('catalog')).items,
    focusCapabilities: () => json('focus/capabilities'),
    extractNativeSubjectMask: (id, opts = {}) => json('masks/' + encodeURIComponent(id) + '/extract', opts),
    async loadSubjectMask(id) {
      const res = await fetch(base + '/api/masks/' + encodeURIComponent(id));
      if (res.status === 404) return null;
      if (!res.ok) throw Error((await res.json()).error);
      return res.blob();
    },
    async saveSubjectMask(id, maskPng) {
      const res = await fetch(base + '/api/masks/' + encodeURIComponent(id), {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png' },
        body: maskPng,
      });
      if (!res.ok) throw Error((await res.json()).error);
    },
    loadProxy: async (id) => (await request('photos/' + encodeURIComponent(id) + '/original?proxy=1')).blob(),
    loadThumbnail: async (id) => (await request('photos/' + encodeURIComponent(id) + '/thumbnail')).blob(),
    loadLut: async (name) => (await request('luts/' + encodeURIComponent(name))).text(),
    select: (selection) => json('state/selection', selection, 'PUT'),
    addVariant: (input) => json('variants', input),
    deleteVariants: (ids) => json('variants/delete', { ids }),
    deleteVariant: (id) => json('variants/' + encodeURIComponent(id), undefined, 'DELETE'),
    removePhoto: (id) => json('photos/' + encodeURIComponent(id), undefined, 'DELETE'),
    updateVariant(id, input) {
      const put = () => json('variants/' + encodeURIComponent(id), input, 'PUT');
      const ws = socket;
      if (!ws || ws.readyState !== 1 || pending) return put();
      // The CLI broadcasts revisions, not acknowledgments. Verify the actual edit
      // before letting a queued selection, undo or export overtake it.
      return new Promise((resolve, reject) => {
        const end = () => {
          clearTimeout(timer);
          pending = undefined;
        };
        const check = async (event: ServerMessage | null) => {
          if (event?.type === 'error') {
            end();
            reject(Error(event.error));
            return;
          }
          try {
            const state = await loadState();
            if (pending !== check) return;
            const v = state.variants.find((v) => v.id === id);
            if (v && (!input.name || input.name === v.name) && matches(v.recipe, input.recipe)) {
              end();
              resolve(state);
            } else if (!event) {
              end();
              resolve(put());
            }
          } catch (error) {
            if (pending === check) {
              end();
              reject(error);
            }
          }
        };
        const timer = setTimeout(() => check(null), 3000);
        pending = check;
        ws.send(JSON.stringify({ type: 'update_variant', id, ...input }));
      });
    },
    syncTone: (syncExposure) => json('sync-tone', { syncExposure }),
    history: (action, uiCommandId) => json('history/' + action, { uiCommandId }),
    async exportPhotos(input) {
      // Synced looks can include photos that were never opened. Prepare the
      // corresponding maps locally, without starting a new pack download.
      const state = await loadState();
      for (const photo of state.photos) {
        if (
          input.photoIds
            ? !input.photoIds.includes(photo.id)
            : input.all === false && photo.id !== state.activePhotoId
        )
          continue;
        const recipe = input.recipe ?? state.variants.find((v) => v.id === photo.activeVariantId)?.recipe;
        if (!recipe?.amount) continue;
        const f = recipeForPhoto(recipe, photo.id).effects.focus;
        const ref = f.depthRef ?? (f.maskRef?.startsWith('vision-') ? 'depth-' + photo.id : f.maskRef);
        if (!f.amount || !ref?.startsWith('depth-') || (f.mode !== 'subject' && f.mode !== 'depth')) continue;
        if ((await this.loadSubjectMask!(ref)) || !(await packInstalled())) continue;
        const png = await extractDepth(
          await this.loadProxy(photo.id),
          false,
          () => {},
          new AbortController().signal,
        );
        await this.saveSubjectMask!(ref, png);
      }
      return json('export', input);
    },
    importRecipe: async (format, content, name) =>
      (await json('convert/' + format, { content, name })).recipe,
    saveRecipe: async (format, recipe) => (await json('convert/' + format, { recipe })).content,
    subscribe(listener) {
      let closed = false,
        retry: ReturnType<typeof setTimeout>,
        delay = 500;
      function connect() {
        const url = new URL(base + '/ws', location.href);
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = (socket = new WebSocket(url));
        ws.onopen = () => {
          delay = 500;
          listener(null);
        };
        ws.onmessage = (e) => {
          const event: ServerMessage = JSON.parse(e.data);
          pending?.(event);
          listener(event);
        };
        ws.onclose = () => {
          if (closed) return;
          pending?.(null);
          retry = setTimeout(connect, delay);
          delay = Math.min(delay * 2, 10000);
        };
      }
      connect();
      return () => {
        closed = true;
        clearTimeout(retry);
        socket?.close();
        pending?.(null);
      };
    },
  };
}
function matches(value: unknown, patch: unknown): boolean {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch))
    return JSON.stringify(value) === JSON.stringify(patch);
  return (
    !!value && Object.entries(patch).every(([key, v]) => matches((value as Record<string, unknown>)[key], v))
  );
}
