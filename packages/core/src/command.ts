import { z } from 'zod';
import { createDefaultRecipe, mergeRecipe, type Recipe, type RecipePatch, recipeSchema } from './recipe.js';

export const agentProviders = ['codex', 'antigravity', 'claude'] as const;
export const commandRequestSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(2000),
  locale: z.enum(['ko', 'en']).default('ko'),
  photoId: z.string().nullable().optional(),
  activeVariantId: z.string().nullable().optional(),
  forceAi: z.boolean().optional(),
  provider: z.enum(['auto', ...agentProviders, 'smart']).optional(),
});
export type CommandRequest = z.infer<typeof commandRequestSchema>;
export const uiActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('compareMode'), value: z.enum(['grid', 'split']) }),
  z.strictObject({ type: z.literal('safeGuide'), value: z.enum(['1:1', 'toggle', 'off']) }),
  z.strictObject({ type: z.literal('theme'), value: z.enum(['light', 'dark']) }),
  z.strictObject({ type: z.literal('locale'), value: z.enum(['ko', 'en']) }),
  z.strictObject({ type: z.literal('filmstrip'), value: z.union([z.boolean(), z.literal('toggle')]) }),
  z.strictObject({ type: z.literal('undo') }),
  z.strictObject({ type: z.literal('redo') }),
  z.strictObject({ type: z.literal('openExport') }),
]);
export type UiAction = z.infer<typeof uiActionSchema>;
export const exportPrefillSchema = z
  .strictObject({
    target: z.enum(['naver-blog', 'instagram', 'original']),
    width: z.union([z.literal(966), z.literal(1200)]),
    thumbnail: z.enum(['1:1', '3:2']),
    scope: z.enum(['current', 'all']),
    syncExposure: z.boolean(),
  })
  .partial();
export type ExportPrefill = z.infer<typeof exportPrefillSchema>;

// Validate the complete tree with the existing strict recipe schema, without
// filling in missing fields in the patch that will be applied to the real look.
const patchSchema = z.custom<RecipePatch>((patch) => {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) return false;
  try {
    mergeRecipe(createDefaultRecipe(), patch);
    return true;
  } catch {
    return false;
  }
});
const effects = {
  recipePatch: patchSchema.optional(),
  createVariants: z.array(recipeSchema).min(1).max(4).optional(),
  applyPreset: z.string().min(1).optional(),
  syncTone: z.boolean().optional(),
  uiActions: z.array(uiActionSchema).min(1).max(8).optional(),
  exportPrefill: exportPrefillSchema.optional(),
};
const effectSchema = z.strictObject(effects);
type Effects = z.infer<typeof effectSchema>;
function validEffects(value: Effects) {
  const actions = value.uiActions ?? [];
  const operations = [value.recipePatch, value.applyPreset, value.createVariants, value.syncTone].filter(
    (v) => v !== undefined,
  ).length;
  if (value.createVariants && (value.applyPreset || value.recipePatch)) return false;
  if (new Set(actions.map((a) => a.type)).size !== actions.length) return false;
  if (actions.some((a) => a.type === 'undo' || a.type === 'redo'))
    return !operations && !value.exportPrefill && actions.length === 1;
  return Boolean(operations || actions.length || value.exportPrefill);
}
const coordinate = z.number().min(0).max(1);
const percent = z.number().min(0).max(100);
const focusTarget = z.strictObject({
  mode: z.enum(['subject', 'depth', 'radial', 'tilt']),
  center: z.tuple([coordinate, coordinate]).optional(),
  kind: z.enum(['auto', 'person', 'subject']).optional(),
  amount: percent.optional(),
  focalRange: percent.optional(),
  bokeh: percent.optional(),
  invert: z.boolean().optional(),
});
// Destructive commands are standalone and never saved as learned shortcuts.
const deletion = z.enum(['all', 'others']);
export const agentCommandResultSchema = z
  .strictObject({
    ...effects,
    deleteVariants: deletion.optional(),
    focusTarget: focusTarget.optional(),
    summary: z.string().trim().min(1).max(500),
    summaryEn: z.string().trim().min(1).max(500).optional(),
    shortcutId: z.string().optional(),
  })
  // A target is a photo-specific edit, never an automatic shortcut.
  .refine((v) =>
    v.deleteVariants
      ? !v.focusTarget && !v.shortcutId && !Object.keys(commandEffects(v)).length
      : validEffects(v.focusTarget ? { ...v, recipePatch: v.recipePatch ?? {} } : v),
  );
export type AgentCommandResult = z.infer<typeof agentCommandResultSchema>;

export function normalizeCommand(input: string) {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/−/g, '-')
    .replace(/’/g, "'")
    .trim()
    .replace(/\s+/g, ' ');
}
const negative =
  /말고|빼지|없이|안(?: |$)|대신|인데|지만|만(?: |$)|제외|하지 마|않[고게아]|라면|다면|\b(?:don't|dont|not|without|instead|except|only|but|unless|if|never)\b/;
const multiple =
  /[+-]\d.*[+-]\d|[,，;。!?&|/]|\.(?!\d)|그리고|그다음|하고 |한 뒤|고 나서|\b(?:and|then|also|or)\b/;
export function hasNegativePhrasing(text: string) {
  return negative.test(normalizeCommand(text));
}
export function isShortcutPhrase(phrase: string) {
  const text = normalizeCommand(phrase);
  return (
    !!text &&
    phrase.length <= 120 &&
    !negative.test(text) &&
    !multiple.test(text) &&
    !/[\r\n]/.test(phrase.trim())
  );
}
const phraseSchema = z.string().trim().refine(isShortcutPhrase);
export const commandShortcutSchema = z
  .strictObject({
    ...effects,
    id: z.string().min(1),
    phrase: phraseSchema,
    normalized: z.string().min(1),
    hits: z.number().int().nonnegative(),
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .refine((v) => validEffects(v) && v.normalized === normalizeCommand(v.phrase));
export type CommandShortcut = z.infer<typeof commandShortcutSchema>;
export const commandUsageLogSchema = z.strictObject({
  ...effects,
  phrase: z.string(),
  normalized: z.string(),
  acceptedCount: z.number().int().nonnegative(),
  dismissed: z.boolean(),
  usageIds: z.array(z.string()),
});
export type CommandUsageLog = z.infer<typeof commandUsageLogSchema>;
export const shortcutDictionarySchema = z.strictObject({
  shortcuts: z.array(commandShortcutSchema).default([]),
  usage: z.array(commandUsageLogSchema).default([]),
});
export type ShortcutDictionary = z.infer<typeof shortcutDictionarySchema>;
export const shortcutUpdateSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), phrase: phraseSchema, ...effects }).refine(validEffects),
  z.strictObject({ action: z.literal('delete'), id: z.string().min(1) }),
  z.strictObject({ action: z.enum(['accept', 'dismiss']), normalized: z.string().min(1) }),
  z.strictObject({ action: z.literal('undo'), usageId: z.string().min(1) }),
]);
export type ShortcutUpdate = z.infer<typeof shortcutUpdateSchema>;
export function promotionCandidates({ shortcuts, usage }: ShortcutDictionary) {
  return usage.filter(
    (log) =>
      log.acceptedCount >= 2 &&
      !log.dismissed &&
      isShortcutPhrase(log.phrase) &&
      !shortcuts.some((s) => s.normalized === log.normalized),
  );
}
function commandEffects(input: Effects): Effects {
  return Object.fromEntries(
    Object.keys(effects)
      .filter((key) => input[key as keyof Effects] !== undefined)
      .map((key) => [key, input[key as keyof Effects]]),
  );
}
export function updateDictionary(
  dictionary: ShortcutDictionary,
  update: ShortcutUpdate,
  id: string,
  now = new Date().toISOString(),
): ShortcutDictionary {
  const { shortcuts, usage } = dictionary;
  if (update.action === 'undo')
    return {
      ...dictionary,
      usage: usage
        .map((log) =>
          log.usageIds.includes(update.usageId)
            ? {
                ...log,
                acceptedCount: log.acceptedCount - 1,
                usageIds: log.usageIds.filter((i) => i !== update.usageId),
              }
            : log,
        )
        .filter((log) => log.acceptedCount || log.dismissed),
    };
  if (update.action === 'delete')
    return { ...dictionary, shortcuts: shortcuts.filter((s) => s.id !== update.id) };
  if (update.action === 'dismiss')
    return {
      ...dictionary,
      usage: usage.map((log) => (log.normalized === update.normalized ? { ...log, dismissed: true } : log)),
    };
  const source =
    update.action === 'save'
      ? update
      : promotionCandidates(dictionary).find((log) => log.normalized === update.normalized);
  if (!source) throw Error('Unknown shortcut candidate');
  const normalized = normalizeCommand(source.phrase);
  if (shortcuts.some((s) => s.normalized === normalized)) throw Error('Duplicate shortcut');
  const saved = commandShortcutSchema.parse({
    ...commandEffects(source),
    phrase: source.phrase,
    normalized,
    id,
    hits: 0,
    createdAt: now,
    updatedAt: now,
  });
  return { shortcuts: [saved, ...shortcuts], usage: usage.filter((log) => log.normalized !== normalized) };
}
export function recordCommandUsage(
  dictionary: ShortcutDictionary,
  phrase: string,
  command: AgentCommandResult,
  usageId: string,
  now = new Date().toISOString(),
): ShortcutDictionary {
  if (command.shortcutId)
    return {
      ...dictionary,
      shortcuts: dictionary.shortcuts.map((s) =>
        s.id === command.shortcutId ? { ...s, hits: s.hits + 1, updatedAt: now } : s,
      ),
    };
  if (
    !validEffects(command) ||
    !isShortcutPhrase(phrase) ||
    command.uiActions?.some((a) => a.type === 'undo' || a.type === 'redo')
  )
    return dictionary;
  const normalized = normalizeCommand(phrase);
  const previous = dictionary.usage.find((log) => log.normalized === normalized);
  if (
    previous?.dismissed ||
    previous?.usageIds.includes(usageId) ||
    dictionary.shortcuts.some((s) => s.normalized === normalized)
  )
    return dictionary;
  const log: CommandUsageLog = {
    ...commandEffects(command),
    phrase: previous?.phrase ?? phrase.trim(),
    normalized,
    acceptedCount: (previous?.acceptedCount ?? 0) + 1,
    dismissed: false,
    usageIds: [...(previous?.usageIds ?? []), usageId],
  };
  return { ...dictionary, usage: [log, ...dictionary.usage.filter((l) => l !== previous)] };
}

export interface CommandPreset {
  kind: 'preset';
  id: string;
  name: string;
  nameEn: string;
  recipe: Recipe;
  tags: string[];
  tagsEn: string[];
  category: string;
}
export type CommandCatalog = readonly (CommandPreset | { kind: 'lut'; id: string })[];
type Options = {
  recipe?: Recipe;
  locale: 'ko' | 'en';
  catalog?: CommandCatalog;
  shortcuts?: readonly CommandShortcut[];
};
export type LocalCommand =
  | ({
      matched: true;
      kind: 'ui' | 'export' | 'tweak' | 'preset' | 'shortcut' | 'delete';
      deleteVariants?: z.infer<typeof deletion>;
      label: string;
      presetId?: string;
      shortcutId?: string;
    } & Effects)
  | { matched: false; reason: 'bailout-negative' | 'bailout-complex' | 'no-match' };
const ui = new Map<string, UiAction>();
function register(action: UiAction, ...phrases: string[]) {
  for (const phrase of phrases) ui.set(phrase, action);
}
register({ type: 'compareMode', value: 'grid' }, '그리드', '그리드 보기', 'grid', 'grid view');
register({ type: 'compareMode', value: 'split' }, '분할', '분할 보기', 'split', 'split view');
register({ type: 'safeGuide', value: 'toggle' }, '가이드', 'safe guide', 'thumbnail guide');
register({ type: 'safeGuide', value: '1:1' }, '1:1', '1:1 가이드');
register({ type: 'theme', value: 'dark' }, '다크', '어둡게', 'dark', 'dark mode');
register({ type: 'theme', value: 'light' }, '라이트', '밝게 테마', 'light', 'light mode');
register({ type: 'locale', value: 'en' }, '영문', '영어', 'english');
register({ type: 'locale', value: 'ko' }, '한국어', '한글', 'korean');
register({ type: 'undo' }, '실행 취소', '되돌리기', 'undo');
register({ type: 'redo' }, '다시 실행', 'redo');
register({ type: 'filmstrip', value: 'toggle' }, '사진 목록', 'filmstrip');

// Match the entire phrase before the generic negative gate ("only", "제외", "보정안").
const deletionPhrases = new Map<string, z.infer<typeof deletion>>([
  ['보정안 모두 삭제', 'all'],
  ['원본 제외 모두 삭제', 'all'],
  ['원본 빼고 모두 삭제', 'all'],
  ['보정안 전부 삭제', 'all'],
  ['보정안 전체 삭제', 'all'],
  ['모두 삭제', 'all'],
  ['delete all variants', 'all'],
  ['clear variants', 'all'],
  ['remove all variants', 'all'],
  ['delete all except original', 'all'],
  ['이 보정안만 남기고 삭제', 'others'],
  ['나머지 보정안 삭제', 'others'],
  ['현재 보정안만 남기고 삭제', 'others'],
  ['다른 보정안 삭제', 'others'],
  ['keep only this variant', 'others'],
  ['delete other variants', 'others'],
  ['remove other variants', 'others'],
]);

const aliases = new Map(
  Object.entries({
    'cafe-clean-white': ['화이트 카페', '화이트톤 카페', 'white cafe'],
    'film-kodak-portra': ['포트라 필름', '코닥 포트라', 'kodak portra'],
    'travel-jeju-ocean': ['제주 바다', 'jeju ocean'],
  }),
);
const parameters: [string, string][] = [
  ['노출|exposure', 'light.exposure'],
  ['그림자|shadows', 'light.shadows'],
  ['하이라이트|highlights', 'light.highlights'],
  ['노란기|yellow', 'hsl.yellow.s'],
  ['수평|straighten', 'geometry.straighten'],
  ['대비|contrast', 'light.contrast'],
  ['채도|saturation', 'color.saturation'],
  ['생동감|vibrance', 'color.vibrance'],
  ['색온도|temperature', 'color.temperature'],
  ['질감|texture', 'detail.texture'],
  ['입자|필름 입자|grain|film grain', 'effects.grain.amount'],
  ['비네팅|vignette', 'effects.vignette.amount'],
];
const numeric = new Map(
  parameters.flatMap(([names, path]) => names.split('|').map((name) => [name, path] as const)),
);
function singlePatch(text: string, recipe?: Recipe): RecipePatch | undefined {
  // Directional requests move relative to the active look. Explicit values are absolute.
  if (['노란기 빼줘', '덜 노랗게', 'less yellow'].includes(text))
    return { hsl: { yellow: { s: Math.max(-100, (recipe?.hsl.yellow.s ?? 0) - 20) } } };
  if (['필름 입자 추가', 'add film grain'].includes(text))
    return { effects: { grain: { amount: Math.min(100, (recipe?.effects.grain.amount ?? 0) + 15) } } };
  if (['수평 초기화', 'reset straighten'].includes(text)) return { geometry: { straighten: 0 } };
  if (['포커스 끄기', '배경 흐리기 끄기', 'focus off', 'background blur off'].includes(text))
    return { effects: { focus: { mode: 'off', amount: 0, invert: false, maskRef: null, depthRef: null } } };
  const current = recipe?.effects.focus;
  const mode = current && current.mode !== 'off' ? current.mode : 'radial';
  if (['포커스 반전', 'invert focus'].includes(text))
    return { effects: { focus: { mode, amount: current?.amount || 26, invert: !current?.invert } } };
  const focus =
    /^(배경 흐리기|background blur|포커스|focus|인물 모드|인물 포커스|피사체 포커스|깊이 흐리기|depth blur|portrait blur|portrait focus|subject focus|포커스 아웃|focus out|focus-out)(?: (\d{1,3})%?)?$/.exec(
      text,
    );
  if (focus) {
    const amount = Number(focus[2] ?? 26);
    if (amount > 100) return;
    const invert = ['포커스 아웃', 'focus out', 'focus-out'].includes(focus[1]);
    const depth = ['깊이 흐리기', 'depth blur'].includes(focus[1]);
    const subject = [
      '인물 모드',
      '인물 포커스',
      '피사체 포커스',
      'portrait blur',
      'portrait focus',
      'subject focus',
    ].includes(focus[1]);
    if (depth || subject)
      return {
        effects: {
          focus: {
            mode: depth ? 'depth' : 'subject',
            amount,
            invert: false,
            maskRef: null,
            depthRef: null,
            focusDepth: null,
            focalRange: 36,
            bokeh: 22,
          },
        },
      };
    return { effects: { focus: { mode, amount, invert } } };
  }
  const amount = /^(?:보정 강도|강도|amount) ?(\d{1,3})%$/.exec(text);
  if (amount) return +amount[1] <= 150 ? { amount: +amount[1] / 100 } : undefined;
  const match = /^([a-z가-힣 ]+?) ?([+-]?\d{1,3}(?:\.\d+)?)$/.exec(text);
  if (!match) return;
  const path = numeric.get(match[1]);
  if (!path) return;
  const patch = path.split('.').reduceRight<unknown>((value, key) => ({ [key]: value }), Number(match[2]));
  return patchSchema.safeParse(patch).data;
}
function exportSettings(text: string): ExportPrefill | undefined {
  const match =
    /^(?:(?:네이버(?: 블로그)?|인스타(?:그램)?|원본)(?: (?:966|1200))?(?: 내보내기)?|export (?:naver(?: blog)?|instagram|original)(?: (?:966|1200))?)$/.exec(
      text,
    );
  if (!match || !/(?:내보내기|966|1200|export)/.test(text)) return;
  const target = /인스타|instagram/.test(text)
    ? 'instagram'
    : /원본|original/.test(text)
      ? 'original'
      : 'naver-blog';
  if (target !== 'naver-blog' && /966|1200/.test(text)) return;
  return {
    target,
    width: text.includes('966') ? 966 : 1200,
    thumbnail: '1:1',
    scope: 'current',
    syncExposure: false,
  };
}
export function parseLocalCommand(
  input: string,
  { locale, catalog = [], shortcuts = [], recipe }: Options,
): LocalCommand {
  const text = normalizeCommand(input);
  const deleteVariants = deletionPhrases.get(text);
  if (deleteVariants && !/[\r\n]/.test(input.trim()))
    return { matched: true, kind: 'delete', label: input.trim(), deleteVariants };
  if (negative.test(text)) return { matched: false, reason: 'bailout-negative' };
  if (multiple.test(text) || /[\r\n]/.test(input.trim()))
    return { matched: false, reason: 'bailout-complex' };
  const shortcut = shortcuts.find((s) => s.normalized === text);
  if (shortcut)
    return {
      matched: true,
      kind: 'shortcut',
      label: shortcut.phrase,
      shortcutId: shortcut.id,
      ...commandEffects(shortcut),
    };
  const name = text.replace(/^apply /, '').replace(/ 적용$/, '');
  for (const entry of catalog) {
    if (entry.kind !== 'preset') continue;
    const names = [entry.name, entry.nameEn, entry.id, ...(aliases.get(entry.id) ?? [])];
    if (names.some((n) => normalizeCommand(n) === name))
      return {
        matched: true,
        kind: 'preset',
        label: locale === 'ko' ? entry.name : entry.nameEn,
        presetId: entry.id,
      };
  }
  if (text.split(' ').length > 5) return { matched: false, reason: 'bailout-complex' };
  const label = input.trim();
  const action = ui.get(text);
  if (action) return { matched: true, kind: 'ui', label, uiActions: [action] };
  const exportPrefill = exportSettings(text);
  if (exportPrefill)
    return { matched: true, kind: 'export', label, uiActions: [{ type: 'openExport' }], exportPrefill };
  const recipePatch = singlePatch(text, recipe);
  if (recipePatch) return { matched: true, kind: 'tweak', label, recipePatch };
  return { matched: false, reason: 'no-match' };
}
export function localCommand(
  request: CommandRequest,
  catalog: CommandCatalog,
  dictionary: ShortcutDictionary,
  recipe?: Recipe,
): AgentCommandResult | undefined {
  if (request.forceAi) return;
  const match = parseLocalCommand(request.prompt, {
    locale: request.locale,
    catalog,
    shortcuts: dictionary.shortcuts,
    recipe,
  });
  if (!match.matched) return;
  return {
    ...commandEffects(match),
    ...(match.deleteVariants && { deleteVariants: match.deleteVariants }),
    summary: match.label,
    ...(match.presetId ? { applyPreset: match.presetId } : {}),
    ...(match.shortcutId ? { shortcutId: match.shortcutId } : {}),
  };
}
