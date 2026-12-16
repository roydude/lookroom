import {
  commandHistory,
  resolveFocusTarget,
  packInstalled,
  extractDepth,
  decodeSubjectMask,
  formatHistoryItem,
  commandResponse,
  planCommand,
  withoutPhoto,
  withoutVariant,
  withoutVariants,
} from '@lookroom/studio';
import type {
  StudioAdapter,
  HistoryItem,
  HistoryMetadata,
  CommandResponse,
  StudioState,
  Variant,
  Photo,
  Selection,
  AddVariant,
  UpdateVariant,
  ExportRequest,
  ManifestItem,
  Format,
} from '@lookroom/studio';
import {
  createDefaultRecipe,
  commandRequestSchema,
  localCommand,
  smartCommand,
  shortcutDictionarySchema,
  shortcutUpdateSchema,
  updateDictionary,
  type AgentCommandResult,
  type CommandRequest,
  type ShortcutDictionary,
  type ShortcutUpdate,
  mergeRecipe,
  validateRecipe,
  parseCubeLut,
  xmpToRecipe,
  recipeToXmp,
  type Recipe,
} from '@lookroom/core';
import { recipeToCube, synced } from '@lookroom/engine/browser';
import { catalog, luts } from '@lookroom/registry';
import { BrowserStore } from './storage';
import { prepare, renderPhoto, download, type Asset } from './images';
import { generateCommand, localCopilot, type CommandSettings } from './copilot';

const cubes = new Map([
  ['clean-cafe', () => import('@lookroom/registry/luts/clean-cafe.cube?raw')],
  ['fuji-fresh', () => import('@lookroom/registry/luts/fuji-fresh.cube?raw')],
  ['portra-warm', () => import('@lookroom/registry/luts/portra-warm.cube?raw')],
]);
const uid = () => crypto.randomUUID();
const samples = ['cafe', 'food', 'coast'];
async function sample(name: string) {
  const result = await fetch(import.meta.env.BASE_URL + 'samples/' + name + '.jpg');
  if (!result.ok) throw Error('Missing sample');
  return prepare(await result.blob());
}
// Web has no native mattes. Keep the selected mode while sharing one depth
// map across all focus points and looks on this photo, including imported looks.
function webRecipe(input: Recipe, photoId: string): Recipe {
  const recipe = validateRecipe(input);
  const focus = recipe.effects.focus;
  focus.depthRef = null;
  focus.maskRef = focus.mode === 'subject' || focus.mode === 'depth' ? 'depth-' + photoId : null;
  return recipe;
}
function variant(photoId: string, recipe: Recipe, name = recipe.name): Variant {
  return {
    photoId,
    id: uid(),
    name,
    recipe: webRecipe(recipe, photoId),
  };
}
function comparison(photoId: string, id: string | null): Selection {
  return {
    activePhotoId: photoId,
    activeVariantId: id,
    compareMode: 'split',
    compareTarget: 'original',
    split: 0.5,
  };
}
function bind(state: StudioState, selection: Partial<Selection>): StudioState {
  const next = { ...state, ...selection };
  if (selection.activePhotoId !== undefined && selection.activeVariantId === undefined)
    next.activeVariantId =
      state.photos.find((p) => p.id === selection.activePhotoId)?.activeVariantId ?? null;
  const valid = (id: string) => state.variants.some((v) => v.photoId === next.activePhotoId && v.id === id);
  if (next.activeVariantId && !valid(next.activeVariantId)) throw Error('Unknown variant');
  if (!valid(next.compareTarget) || next.compareTarget === next.activeVariantId)
    next.compareTarget = 'original';
  next.photos = state.photos.map((p) =>
    p.id === next.activePhotoId ? { ...p, activeVariantId: next.activeVariantId } : p,
  );
  return next;
}

type Snapshot = { state: StudioState; usageId?: string; eventId: string };
type HistoryEvent = HistoryMetadata & { action?: 'undo' | 'redo'; targetId?: string };

// Variant updates are immutable, so unchanged variants keep the same reference.
function timelineItem(before: StudioState, next: StudioState, event: HistoryEvent) {
  const old = new Map(before.variants.map((v) => [v.id, v]));
  const edits: { before: Variant | null; after: Variant | null }[] = [];
  for (const v of next.variants) {
    const previous = old.get(v.id);
    if (previous !== v) edits.push({ before: previous ?? null, after: v });
    old.delete(v.id);
  }
  for (const previous of old.values()) edits.push({ before: previous, after: null });
  const added = next.photos.length - before.photos.length;
  const metadata =
    !event.action && added > 0
      ? { summary: `사진 ${added}장 추가`, summaryEn: `Added ${added} photo${added === 1 ? '' : 's'}` }
      : {};
  return formatHistoryItem(
    event.uiCommandId ?? uid(),
    {
      action: 'edit',
      ...event,
      ...metadata,
      edits,
      timestamp: new Date().toISOString(),
    },
    next.photos,
    next.activePhotoId,
  );
}

export class BrowserStudioAdapter implements StudioAdapter {
  readonly stripsMetadata = true;
  private state!: StudioState;
  private ready?: Promise<void>;
  private timeline: HistoryItem[] = [];
  private lastUiCommand?: Pick<CommandResponse, 'uiCommandId' | 'usageId'>;
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private dictionary: ShortcutDictionary = { shortcuts: [], usage: [] };
  commandSettings: CommandSettings = { model: 'local', key: '' };
  private saved: Recipe[] = [];
  get myRecipes() {
    return this.saved as readonly Recipe[];
  }
  get volatile() {
    return this.store.volatile;
  }
  constructor(
    private loadSample = sample,
    private store = new BrowserStore(),
  ) {}
  private async initialize() {
    const dictionary = shortcutDictionarySchema.safeParse(await this.store.read('shortcuts'));
    if (dictionary.success) this.dictionary = dictionary.data;
    this.saved = ((await this.store.read<Recipe[]>('myRecipes')) ?? []).map(validateRecipe);
    const stored = await this.store.read<StudioState>('workspace');
    if (stored) {
      const variants = stored.variants.map((v) => ({
        ...v,
        recipe: webRecipe(v.recipe, v.photoId),
      }));
      this.state = { ...stored, variants, historyCount: 0 };
      return;
    }
    const assets = await Promise.all(samples.map((name) => this.loadSample(name)));
    const photos: Photo[] = assets.map(({ analysis }, i) => ({
      id: samples[i],
      name: samples[i] + '.jpg',
      path: samples[i] + '.jpg',
      analysis,
      activeVariantId: null,
    }));
    const variants = localCopilot('화이트톤 카페', assets[0].analysis, 'ko').recipes.map((r) =>
      variant(photos[0].id, r),
    );
    photos[0].activeVariantId = variants[0].id;
    this.state = {
      version: '1.0',
      revision: 0,
      historyCount: 0,
      photos,
      variants,
      ...comparison(photos[0].id, variants[0].id),
    };
    await this.store.write({
      workspace: this.state,
      ...Object.fromEntries(assets.map((a, i) => [samples[i], a])),
    });
  }
  async loadState() {
    await (this.ready ??= this.initialize().catch((error) => {
      this.ready = undefined;
      throw error;
    }));
    return this.state;
  }
  async loadHistory() {
    await this.loadState();
    return this.timeline;
  }
  private async commit(
    next: StudioState,
    record = true,
    assets: Record<string, Asset> = {},
    command?: Pick<CommandResponse, 'dictionary' | 'usageId'>,
    event?: HistoryEvent,
  ) {
    if (record || event) {
      const item = timelineItem(this.state, next, event ?? { actor: 'user' });
      if (record) {
        this.past = [
          ...this.past.slice(-49),
          { state: this.state, usageId: command?.usageId, eventId: item.id },
        ];
        this.future = [];
      }
      if (event?.targetId) {
        this.timeline = this.timeline.map((entry) =>
          entry.id === event.targetId ? { ...entry, undone: event.action === 'undo' } : entry,
        );
      }
      this.lastUiCommand = event?.uiCommandId
        ? { uiCommandId: event.uiCommandId, usageId: command?.usageId }
        : undefined;
      this.timeline = [item, ...this.timeline.slice(0, 49)];
    }
    this.state = {
      ...next,
      revision: this.state.revision + 1,
      historyCount: this.state.historyCount + (record || event ? 1 : 0),
    };
    const changed = command && command.dictionary !== this.dictionary;
    if (changed) this.dictionary = command.dictionary;
    await this.store.write({
      workspace: this.state,
      ...assets,
      ...(changed && { shortcuts: this.dictionary }),
    });
    return this.state;
  }
  async history(action: 'undo' | 'redo', uiCommandId?: string, actor = 'user') {
    if (uiCommandId) {
      if (action !== 'undo' || this.lastUiCommand?.uiCommandId !== uiCommandId)
        throw Error('Unknown UI command');
      const { usageId } = this.lastUiCommand;
      const undo = usageId
        ? { dictionary: updateDictionary(this.dictionary, { action: 'undo', usageId }, uid()) }
        : undefined;
      return this.commit(this.state, false, {}, undo, { actor, action, targetId: uiCommandId });
    }
    const [from, to] = action === 'undo' ? [this.past, this.future] : [this.future, this.past];
    const next = from.pop();
    if (!next) return this.state;
    to.push({ state: this.state, eventId: next.eventId });
    const undo =
      action === 'undo' && next.usageId
        ? { dictionary: updateDictionary(this.dictionary, { action: 'undo', usageId: next.usageId }, uid()) }
        : undefined;
    return this.commit(next.state, false, {}, undo, { actor, action, targetId: next.eventId });
  }
  async loadShortcuts() {
    await this.loadState();
    return this.dictionary;
  }
  async updateShortcuts(update: ShortcutUpdate) {
    await this.loadState();
    this.dictionary = updateDictionary(this.dictionary, shortcutUpdateSchema.parse(update), uid());
    await this.store.write({ shortcuts: this.dictionary });
    return this.dictionary;
  }
  async runCommand(input: CommandRequest): Promise<CommandResponse> {
    const request = commandRequestSchema.parse(input);
    const before = await this.loadState();
    if (
      (request.photoId !== undefined && request.photoId !== before.activePhotoId) ||
      (request.activeVariantId !== undefined && request.activeVariantId !== before.activeVariantId)
    )
      throw Error('Stale command selection');
    const catalog = await this.loadCatalog();
    const photo = before.photos.find((p) => p.id === before.activePhotoId);
    const recipe =
      before.variants.find((v) => v.id === before.activeVariantId)?.recipe ?? createDefaultRecipe();
    const planFor = (result: AgentCommandResult) =>
      planCommand(before, result, catalog, uid, (r, ref, target) => synced(r, ref, target).recipe, webRecipe);
    let plan: ReturnType<typeof planCommand> | undefined;
    let result = localCommand(request, catalog, this.dictionary, recipe);
    let engine = 'local';
    if (!result) {
      engine = 'smart';
      const settings = this.commandSettings;
      if (photo && request.provider !== 'smart' && settings.model !== 'local' && settings.key.trim()) {
        try {
          result = await generateCommand(request, photo.analysis, recipe, settings, () =>
            this.loadProxy(photo.id),
          );
          result = resolveFocusTarget(result, photo.id);
          plan = planFor(result);
          engine = 'byok';
        } catch {
          result = undefined;
          engine = 'smart-fallback';
        }
      }
      if (!result) {
        const local = smartCommand(request, catalog, photo?.analysis, recipe);
        result = photo ? resolveFocusTarget(local, photo.id) : local;
      }
    }
    if (this.state.revision !== before.revision) throw Error('Stale command revision');
    plan ??= planFor(result);
    result = plan.result;
    const id = uid();
    const meta = commandHistory(engine, result, plan.changed, id);
    const state = plan.history ? await this.history(plan.history, undefined, meta.actor) : plan.state;
    if (plan.history && state === before) throw Error('Nothing to ' + plan.history);
    const response = commandResponse(
      state,
      result,
      request,
      engine,
      plan.changed,
      this.dictionary,
      id,
      meta.uiCommandId,
    );
    if (plan.changed || meta.uiCommandId)
      response.state = await this.commit(state, plan.changed, {}, response, meta);
    else if (response.dictionary !== this.dictionary) {
      this.dictionary = response.dictionary;
      await this.store.write({ shortcuts: this.dictionary });
    }
    return response;
  }
  async loadCatalog() {
    return catalog.map((item) => {
      if (item.kind === 'preset') return item;
      const { url, ...entry } = item;
      return entry;
    });
  }
  private async asset(id: string) {
    const asset = await this.store.read<Asset>(id);
    if (!asset) throw Error('Missing photo');
    return asset;
  }
  async loadProxy(id: string) {
    return (await this.asset(id)).proxy;
  }
  async loadThumbnail(id: string) {
    return (await this.asset(id)).thumbnail;
  }
  async focusCapabilities() {
    return { nativeSubject: false, platform: 'web' };
  }
  async loadSubjectMask(maskRef: string) {
    return (await this.store.read<Blob>('subject-mask:' + maskRef)) ?? null;
  }
  async saveSubjectMask(maskRef: string, maskPng: Blob) {
    await this.store.write({ ['subject-mask:' + maskRef]: maskPng });
  }
  private async exportMask(photoId: string, recipe: Recipe) {
    const { maskRef, amount } = recipe.effects.focus;
    if (!maskRef || !amount || !recipe.amount) return;
    let png = await this.loadSubjectMask(maskRef);
    // Batch exports may include photos the user has never previewed. Only
    // estimate their depth if the user has already installed the pack.
    if (!png && (await packInstalled())) {
      png = await extractDepth(await this.loadProxy(photoId), false, () => {}, new AbortController().signal);
      await this.saveSubjectMask(maskRef, png);
    }
    return png ? decodeSubjectMask(png) : undefined;
  }
  async loadLut(name: string) {
    const builtin = luts.find((l) => l.src === name || l.id === name || l.id + '.cube' === name);
    const value = builtin
      ? (await cubes.get(builtin.id)?.())?.default
      : await this.store.read<string>('lut:' + name);
    if (!value) throw Error('Unknown LUT');
    return value;
  }
  async addPhotos(files: File[]) {
    await this.loadState();
    if (!files.length) return this.state;
    const assets: Record<string, Asset> = {};
    const photos: Photo[] = [];
    for (const file of files) {
      if (
        !/^image\/(jpeg|png|webp|avif)$/i.test(file.type) &&
        !(file.type === '' && /\.(jpe?g|png|webp|avif)$/i.test(file.name))
      )
        throw Error('JPEG, PNG, WebP, AVIF');
      const id = uid(),
        asset = await prepare(file);
      assets[id] = asset;
      photos.push({ id, path: file.name, name: file.name, activeVariantId: null, analysis: asset.analysis });
    }
    return this.commit(
      { ...this.state, photos: [...this.state.photos, ...photos], ...comparison(photos[0].id, null) },
      true,
      assets,
    );
  }
  async select(selection: Partial<Selection>) {
    return this.commit(bind(this.state, selection), false);
  }
  private add(variants: Variant[]) {
    const first = variants[0];
    return this.commit(
      bind(
        { ...this.state, variants: [...this.state.variants, ...variants] },
        comparison(first.photoId, first.id),
      ),
    );
  }
  async addRecipes(recipes: Recipe[], photoId = this.state.activePhotoId!) {
    return this.add(recipes.map((recipe) => variant(photoId, recipe)));
  }
  async addVariant(input: AddVariant) {
    const source = this.state.variants.find((v) => v.id === input.duplicateOf);
    const recipe = mergeRecipe(source?.recipe ?? createDefaultRecipe(), input.recipe ?? {});
    return this.add([
      variant(
        input.photoId ?? this.state.activePhotoId!,
        recipe,
        input.name ?? (source ? source.name + ' copy' : recipe.name),
      ),
    ]);
  }
  async removePhoto(id: string) {
    const next = withoutPhoto(this.state, id);
    const index = this.state.photos.findIndex((p) => p.id === id);
    // Assets stay in the store so undo can restore the original and its previews.
    return this.commit(next, true, {}, undefined, {
      actor: 'user',
      removedPhoto: { photo: this.state.photos[index], index },
    });
  }
  async deleteVariants(ids: string[]) {
    return this.commit(withoutVariants(this.state, ids));
  }
  async deleteVariant(id: string) {
    return this.commit(withoutVariant(this.state, id));
  }
  async updateVariant(id: string, input: UpdateVariant) {
    if (!this.state.variants.some((v) => v.id === id)) throw Error('Unknown variant');
    return this.commit({
      ...this.state,
      variants: this.state.variants.map((v) =>
        v.id === id
          ? {
              ...v,
              name: input.name ?? v.name,
              recipe: webRecipe(mergeRecipe(v.recipe, input.recipe), v.photoId),
            }
          : v,
      ),
    });
  }
  private recipe(photo: Photo) {
    return this.state.variants.find((v) => v.id === photo.activeVariantId)?.recipe ?? createDefaultRecipe();
  }
  async syncTone(exposure: boolean) {
    const ref = this.state.photos.find((p) => p.id === this.state.activePhotoId)!;
    const recipe = this.recipe(ref),
      variants = [...this.state.variants];
    const photos = this.state.photos.map((p) => {
      if (p === ref) return p;
      const v = variant(
        p.id,
        exposure && ref.analysis && p.analysis ? synced(recipe, ref.analysis, p.analysis).recipe : recipe,
      );
      variants.push(v);
      return { ...p, activeVariantId: v.id };
    });
    return this.commit({ ...this.state, photos, variants });
  }
  async saveMyRecipe(name: string, recipe: Recipe) {
    const saved = validateRecipe({ ...recipe, name: name.trim(), nameEn: undefined, id: uid() });
    this.saved = [saved, ...this.saved];
    await this.store.write({ myRecipes: this.saved });
    return this.state;
  }
  async removeMyRecipe(id: string) {
    this.saved = this.saved.filter((r) => r.id !== id);
    await this.store.write({ myRecipes: this.saved });
    return this.state;
  }
  async applyMyRecipe(id: string) {
    const recipe = this.saved.find((r) => r.id === id);
    if (!recipe) throw Error('Unknown recipe');
    return this.addRecipes([recipe]);
  }
  async importRecipe(format: Format, content: string, name: string) {
    if (format === 'xmp') return xmpToRecipe(content);
    parseCubeLut(content);
    const id = uid(),
      src = 'custom/' + id + '.cube';
    await this.store.write({ ['lut:' + src]: content });
    return mergeRecipe(createDefaultRecipe(), { id, name, lut: { src, intensity: 1 } });
  }
  async saveRecipe(format: Format, recipe: Recipe) {
    if (format === 'xmp') return recipeToXmp(recipe);
    return recipeToCube(
      recipe,
      recipe.lut.src ? parseCubeLut(await this.loadLut(recipe.lut.src)) : undefined,
    );
  }
  async exportPhotos(input: ExportRequest) {
    const state = this.state,
      ref = state.photos.find((p) => p.id === (input.referenceId ?? state.activePhotoId));
    const photos = state.photos.filter((p) =>
      input.photoIds ? input.photoIds.includes(p.id) : input.all !== false || p.id === state.activePhotoId,
    );
    if (!photos.length) throw Error('No photos');
    const files = new Map<string, Blob>(),
      manifest: ManifestItem[] = [];
    const target = input.target ?? 'naver-blog',
      width = target === 'original' ? Infinity : target === 'instagram' ? 1080 : (input.width ?? 1200);
    for (const p of photos) {
      const base = webRecipe(input.recipe ?? this.recipe(p), p.id);
      const { recipe, delta } =
        input.syncExposure && ref?.analysis && p.analysis
          ? synced(base, ref.analysis, p.analysis)
          : { recipe: base, delta: undefined };
      const result = await renderPhoto(
        (await this.asset(p.id)).original,
        recipe,
        width,
        input.quality ?? 90,
        input.thumbnail ?? 'none',
        recipe.lut.src ? await this.loadLut(recipe.lut.src) : undefined,
        await this.exportMask(p.id, recipe),
      );
      const stem = p.name.replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N}_ -]/gu, '_') + '-lookroom';
      let key = stem,
        n = 1;
      while (files.has(key + '.jpg') || files.has(key + '-thumb.jpg')) key = stem + '-' + ++n;
      const outPath = key + '.jpg',
        thumbnailPath = result.thumb ? key + '-thumb.jpg' : undefined;
      files.set(outPath, result.main);
      if (thumbnailPath && result.thumb) files.set(thumbnailPath, result.thumb);
      manifest.push({
        input: p.path,
        outPath,
        thumbnailPath,
        width: result.width,
        height: result.height,
        size: result.main.size,
        thumbnailSize: result.thumb?.size,
        delta,
      });
    }
    await download(files, target);
    return { manifest };
  }
}
