import { describe, it, expect } from 'vitest';
import {
  agentCommandResultSchema,
  analyzeRgbaBuffer,
  parseAgentCommand,
  commandShortcutSchema,
  createDefaultRecipe,
  localCommand,
  normalizeCommand,
  parseLocalCommand,
  promotionCandidates,
  recordCommandUsage,
  shortcutDictionarySchema,
  smartCommand,
  updateDictionary,
  type ShortcutDictionary,
} from '@lookroom/core';
import { catalog, presets } from '../../registry/src/index.js';

const empty: ShortcutDictionary = { shortcuts: [], usage: [] };
const parse = (prompt: string, locale: 'ko' | 'en' = 'ko') => parseLocalCommand(prompt, { locale, catalog });
describe('instant single-intent commands', () => {
  it('maps explicit UI phrases in both languages regardless of display locale', () => {
    const groups = [
      [['그리드', 'grid', '그리드 보기', 'grid view'], { type: 'compareMode', value: 'grid' }],
      [['분할', 'split'], { type: 'compareMode', value: 'split' }],
      [['가이드', 'safe guide', 'thumbnail guide'], { type: 'safeGuide', value: 'toggle' }],
      [['1:1'], { type: 'safeGuide', value: '1:1' }],
      [['다크', '어둡게', 'dark'], { type: 'theme', value: 'dark' }],
      [['라이트', '밝게 테마', 'light'], { type: 'theme', value: 'light' }],
      [['영문', '영어', 'english'], { type: 'locale', value: 'en' }],
      [['한국어', '한글', 'korean'], { type: 'locale', value: 'ko' }],
      [['실행 취소', '되돌리기', 'undo'], { type: 'undo' }],
      [['다시 실행', 'redo'], { type: 'redo' }],
      [['사진 목록', 'filmstrip'], { type: 'filmstrip', value: 'toggle' }],
    ] as const;
    for (const [phrases, action] of groups)
      for (const phrase of phrases) {
        expect(parse(phrase, 'en'), phrase).toMatchObject({ matched: true, kind: 'ui', uiActions: [action] });
      }
  });
  it('matches only standalone bulk deletion phrases and preserves their scope', () => {
    const phrases = {
      all: [
        '보정안 모두 삭제',
        '원본 제외 모두 삭제',
        '원본 빼고 모두 삭제',
        '보정안 전부 삭제',
        '보정안 전체 삭제',
        '모두 삭제',
        'delete all variants',
        'clear variants',
        'remove all variants',
        'delete all except original',
      ],
      others: [
        '이 보정안만 남기고 삭제',
        '나머지 보정안 삭제',
        '현재 보정안만 남기고 삭제',
        '다른 보정안 삭제',
        'keep only this variant',
        'delete other variants',
        'remove other variants',
      ],
    };
    for (const [scope, commands] of Object.entries(phrases)) {
      for (const prompt of commands) {
        expect(parse(prompt), prompt).toMatchObject({ matched: true, deleteVariants: scope });
        expect(localCommand({ prompt, locale: 'en' }, catalog, empty)).toMatchObject({
          deleteVariants: scope,
        });
      }
    }
    const deletion = { summary: 'Deleted', deleteVariants: 'all' };
    for (const prompt of [
      '보정안 모두 삭제하지 마',
      '보정안 모두 삭제하지마',
      "don't delete all variants",
      'keep only this variant and export',
      '사진 모두 삭제',
      'delete all variants except my favorite',
      '보정안 전체 삭제해도 될까?',
      '원본 빼고 다른 거 다 지워주지 마',
      '노출 +1',
    ]) {
      expect(parse(prompt), prompt).not.toHaveProperty('deleteVariants');
      expect(smartCommand({ prompt, locale: 'ko' }, catalog)).not.toHaveProperty('deleteVariants');
      expect(() => parseAgentCommand(deletion, prompt)).toThrow();
    }
    expect(parse('보정안 모두 삭제하지 마')).toMatchObject({ matched: false, reason: 'bailout-negative' });
    expect(parseAgentCommand(deletion, '원본 빼고 다른 거 다 지워줘')).toEqual(deletion);
    expect(() => parseAgentCommand(deletion, 'keep only this variant')).toThrow();
    const others = { ...deletion, deleteVariants: 'others' };
    expect(parseAgentCommand(others, '나머지 보정안 삭제해줘')).toEqual(others);
    for (const prompt of ['현재 보정안 삭제', 'delete this variant', 'remove other variants except B'])
      expect(() => parseAgentCommand(others, prompt)).toThrow();
    for (const other of [
      { recipePatch: { amount: 1 } },
      { applyPreset: 'a' },
      { createVariants: [createDefaultRecipe()] },
      { syncTone: false },
      { uiActions: [{ type: 'undo' }] },
      { exportPrefill: {} },
      { focusTarget: { mode: 'subject' } },
      { deleteVariants: 'some' },
    ])
      expect(agentCommandResultSchema.safeParse({ ...deletion, ...other }).success).toBe(false);
  });

  it('produces a dialog prefill with no file operation', () => {
    for (const [input, target, width] of [
      ['네이버 블로그 내보내기', 'naver-blog', 1200],
      ['네이버 블로그 966 내보내기', 'naver-blog', 966],
      ['네이버 966', 'naver-blog', 966],
      ['네이버 1200', 'naver-blog', 1200],
      ['인스타 내보내기', 'instagram', 1200],
      ['export naver', 'naver-blog', 1200],
      ['export original', 'original', 1200],
    ] as const)
      expect(parse(input)).toEqual({
        matched: true,
        kind: 'export',
        label: input,
        uiActions: [{ type: 'openExport' }],
        exportPrefill: { target, width, scope: 'current', syncExposure: false, thumbnail: '1:1' },
      });
  });
  it('changes only the requested field and enforces hard recipe bounds', () => {
    const pairs = [
      ['노출 +0.3', { light: { exposure: 0.3 } }],
      ['Exposure −0.2', { light: { exposure: -0.2 } }],
      ['그림자 +20', { light: { shadows: 20 } }],
      ['shadows +15', { light: { shadows: 15 } }],
      ['하이라이트 -30', { light: { highlights: -30 } }],
      ...['노란기 -20', '노란기 빼줘', '덜 노랗게', 'Less yellow'].map((text) => [
        text,
        { hsl: { yellow: { s: -20 } } },
      ]),
      ['보정 강도 70%', { amount: 0.7 }],
      ['강도 80%', { amount: 0.8 }],
      ['amount 75%', { amount: 0.75 }],
      ['수평 +1', { geometry: { straighten: 1 } }],
      ['수평 초기화', { geometry: { straighten: 0 } }],
      ['대비 +10', { light: { contrast: 10 } }],
      ['채도 -10', { color: { saturation: -10 } }],
      ['생동감 +15', { color: { vibrance: 15 } }],
      ['색온도 -8', { color: { temperature: -8 } }],
      ['질감 +10', { detail: { texture: 10 } }],
      ['입자 +15', { effects: { grain: { amount: 15 } } }],
      ['필름 입자 추가', { effects: { grain: { amount: 15 } } }],
      ['비네팅 -12', { effects: { vignette: { amount: -12 } } }],
    ] as const;
    for (const [prompt, recipePatch] of pairs)
      expect(parse(String(prompt))).toEqual({ matched: true, kind: 'tweak', label: prompt, recipePatch });
    for (const invalid of [
      'exposure +6',
      '노출 +0.3ev now',
      '강도 151%',
      '노란기 -120',
      '입자 -1',
      '수평 90',
      'red +20',
      'lift the plate',
      '오늘 브런치',
      '그리드로 바꾸고 채도 -10',
    ])
      expect(parse(invalid).matched, invalid).toBe(false);
  });
  it('accepts all 12 bilingual preset names, IDs and specific aliases only', () => {
    expect(presets).toHaveLength(12);
    for (const preset of presets)
      for (const input of [preset.id, preset.name, preset.nameEn.toUpperCase()]) {
        expect(parse(input, 'en'), input).toMatchObject({
          matched: true,
          kind: 'preset',
          presetId: preset.id,
          label: preset.nameEn,
        });
      }
    for (const [input, id] of [
      ['화이트 카페', 'cafe-clean-white'],
      ['clean white cafe', 'cafe-clean-white'],
      ['포트라 필름', 'film-kodak-portra'],
      ['kodak portra', 'film-kodak-portra'],
      ['제주 바다', 'travel-jeju-ocean'],
    ])
      expect(parse(input)).toMatchObject({ matched: true, presetId: id });
    expect(parse('화이트 카페 느낌으로 부탁해').matched).toBe(false);
  });
  it('bails before matching an embedded word, preset, or registered phrase', () => {
    for (const text of [
      '노란기는 빼지 말고 접시만 밝게',
      "don't cool it down, just lift shadows",
      '그리드 말고 분할',
      '대신',
      '보정 없이',
      '그림자는 안 올려',
      '노란기 빼지 마',
      '다크인데',
      '좋지만',
      '접시만 밝게',
      '사람 제외',
      'dont',
      'not grid',
      'without',
      'instead',
      'except',
      'only',
      'but split',
      'if dark',
    ]) {
      expect(parse(text), text).toEqual({ matched: false, reason: 'bailout-negative' });
    }
    for (const text of [
      'grid, split',
      'grid and split',
      'grid\nsplit',
      '노출 +1 그림자 +10',
      '화이트 카페 그리고 다크',
      'add a subtle film vibe to these brunch photos',
    ])
      expect(parse(text), text).toEqual({ matched: false, reason: 'bailout-complex' });
    const shortcuts = updateDictionary(
      empty,
      { action: 'save', phrase: 'Morning', recipePatch: { amount: 1 } },
      's',
    ).shortcuts;
    expect(
      parseLocalCommand('not grid', {
        locale: 'en',
        shortcuts: [{ ...shortcuts[0], normalized: 'not grid' }],
      }).matched,
    ).toBe(false);
  });
  it('rejects commands that expand the approved scope or mix undo with edits', () => {
    for (const command of [
      { download: true },
      { recipePatch: { light: { unknown: true } } },
      { recipePatch: { amount: 10 } },
      { createVariants: [] },
      { createVariants: Array(5).fill(createDefaultRecipe()) },
      { uiActions: [{ type: 'delete' }] },
      { uiActions: [{ type: 'undo' }], recipePatch: { amount: 0.5 } },
      { exportPrefill: { path: 'some/path' } },
      { exportPrefill: { width: 2048 } },
    ])
      expect(agentCommandResultSchema.safeParse({ summary: 'example', ...command }).success).toBe(false);
  });
});

describe('shortcut opt-in', () => {
  const phrase = 'A favorite look for a sunny day';
  const command = { summary: 'A sunny day', recipePatch: { light: { exposure: 0.3 } } };
  const first = recordCommandUsage(empty, phrase, command, 'a');
  const second = recordCommandUsage(first, '  A FAVORITE  look for a sunny day ', command, 'b');
  const normalized = normalizeCommand(phrase);
  it('requires two distinct uses, suppresses on undo and remembers dismissal', () => {
    expect(promotionCandidates(first)).toEqual([]);
    expect(recordCommandUsage(first, phrase, command, 'a')).toEqual(first);
    expect(promotionCandidates(second)).toMatchObject([{ normalized, acceptedCount: 2 }]);
    expect(second.shortcuts).toEqual([]);
    const rollback = updateDictionary(second, { action: 'undo', usageId: 'b' }, '');
    expect(promotionCandidates(rollback)).toEqual([]);
    expect(updateDictionary(rollback, { action: 'undo', usageId: 'b' }, '')).toEqual(rollback);
    const dismissed = updateDictionary(second, { action: 'dismiss', normalized }, '');
    expect(promotionCandidates(recordCommandUsage(dismissed, phrase, command, 'c'))).toEqual([]);
    expect(() => updateDictionary(first, { action: 'accept', normalized }, 's')).toThrow();
  });
  it('matches only normalized approved phrases, even long ones, and allows explicit AI reruns', () => {
    const saved = updateDictionary(second, { action: 'accept', normalized }, 's');
    expect(commandShortcutSchema.parse(saved.shortcuts[0])).toMatchObject({ id: 's', normalized, hits: 0 });
    expect(promotionCandidates(saved)).toEqual([]);
    const request = { prompt: phrase, locale: 'en' } as const;
    expect(localCommand(request, catalog, saved)).toEqual({
      shortcutId: 's',
      summary: second.usage[0].phrase,
      recipePatch: command.recipePatch,
    });
    expect(localCommand({ ...request, forceAi: true }, catalog, saved)).toBeUndefined();
    expect(localCommand({ ...request, prompt: phrase + ' later' }, catalog, saved)).toBeUndefined();
    expect(
      shortcutDictionarySchema.parse(updateDictionary(saved, { action: 'delete', id: 's' }, '')),
    ).toEqual(empty);
    const ko = updateDictionary(
      empty,
      { action: 'save', phrase: '나의 아침', recipePatch: { amount: 0.5 } },
      'ko',
    );
    expect(localCommand({ ...request, prompt: ' 나의   아침 ' }, catalog, ko)).toMatchObject({
      shortcutId: 'ko',
      recipePatch: { amount: 0.5 },
    });
    expect(() =>
      updateDictionary(empty, { action: 'save', phrase: 'not grid', recipePatch: { amount: 1 } }, 'bad'),
    ).toThrow();
  });
});

describe('offline interpretation', () => {
  const interpret = (prompt: string) => smartCommand({ prompt, locale: 'en' }, catalog);
  it('does not apply an unwanted color shift on negative or region-specific requests', () => {
    const lifted = interpret("don't cool it down, just lift shadows");
    expect(lifted.recipePatch).toEqual({ light: { shadows: 15 } });
    expect(interpret('노란기는 빼지 말고 접시만 밝게')).toEqual({ summary: expect.any(String) });
    expect(interpret('그리드 말고 분할').uiActions).toEqual([{ type: 'compareMode', value: 'split' }]);
    expect(interpret('do not export')).toEqual({ summary: expect.any(String) });
  });
  it('prefills compound export options and distinguishes tone sync from exposure sync', () => {
    expect(interpret('전체 사진 네이버 블로그 966 3:2 노출 동기화 내보내기').exportPrefill).toEqual({
      target: 'naver-blog',
      width: 966,
      thumbnail: '3:2',
      scope: 'all',
      syncExposure: true,
    });
    expect(interpret('sync tone').syncTone).toBe(false);
    expect(interpret('톤 동기화 노출 포함').syncTone).toBe(true);
  });
  it('moves directional controls relative to a non-neutral look', () => {
    const recipe = createDefaultRecipe();
    recipe.hsl.yellow.s = -55;
    recipe.effects.grain.amount = 95;
    const run = (prompt: string) => localCommand({ prompt, locale: 'ko' }, catalog, empty, recipe);
    expect(run('덜 노랗게')?.recipePatch).toEqual({ hsl: { yellow: { s: -75 } } });
    expect(run('노란기 -20')?.recipePatch).toEqual({ hsl: { yellow: { s: -20 } } });
    expect(run('필름 입자 추가')?.recipePatch).toEqual({ effects: { grain: { amount: 100 } } });
  });
});

it('limits instant focus to single intents and keeps the active focal region on inversion', () => {
  for (const [phrases, focus] of [
    [['배경 흐리기', 'background blur'], { mode: 'radial', amount: 26, invert: false }],
    [['배경 흐리기 40', 'background blur 40'], { mode: 'radial', amount: 40, invert: false }],
    [['포커스 45', 'focus 45'], { mode: 'radial', amount: 45, invert: false }],
    [['깊이 흐리기 50', 'depth blur 50'], { mode: 'depth', amount: 50, maskRef: null }],
    [['인물 포커스 55', 'portrait focus 55'], { mode: 'subject', amount: 55 }],
    [
      ['인물 모드 50', 'portrait blur 50', '피사체 포커스 50', 'subject focus 50'],
      { mode: 'subject', amount: 50, maskRef: null },
    ],
    [['포커스 아웃 40', 'focus out 40'], { mode: 'radial', amount: 40, invert: true }],
    [['포커스 반전', 'invert focus'], { mode: 'radial', amount: 26, invert: true }],
    [['포커스 끄기', '배경 흐리기 끄기', 'focus off'], { mode: 'off', amount: 0 }],
  ] as const) {
    for (const phrase of phrases)
      expect(parse(phrase), phrase).toMatchObject({
        matched: true,
        kind: 'tweak',
        recipePatch: { effects: { focus } },
      });
  }
  const recipe = createDefaultRecipe();
  Object.assign(recipe.effects.focus, { mode: 'tilt', amount: 62, invert: true });
  expect(parseLocalCommand('invert focus', { locale: 'en', recipe })).toMatchObject({
    recipePatch: { effects: { focus: { mode: 'tilt', amount: 62, invert: false } } },
  });
  for (const text of [
    '배경 흐리기 말고 포커스 아웃 40',
    "don't invert focus",
    '배경 흐리기 40, 노출 +1',
    'focus 40 and invert focus',
    'depth blur 50 and portrait focus 50',
    '인물 포커스 55 말고 깊이 흐리기 50',
    '피사체 포커스 50, 밝게',
    'not depth blur 50',
    'focus 101',
    '인물 모드 -5',
  ])
    expect(parse(text), text).toMatchObject({ matched: false });
});

it('validates visual focus targets as strict photo-specific edits', () => {
  const result = {
    summary: '인물 포커스',
    focusTarget: {
      mode: 'subject',
      kind: 'person',
      center: [0.2, 0.6],
      amount: 45,
      focalRange: 20,
      bokeh: 50,
      invert: false,
    },
  };
  expect(agentCommandResultSchema.parse(result)).toEqual(result);
  expect(
    agentCommandResultSchema.safeParse({ ...result, recipePatch: { light: { exposure: 0.2 } } }).success,
  ).toBe(true);
  for (const patch of [
    { mode: 'off' },
    { center: [1.1, 0] },
    { center: [0] },
    { amount: -1 },
    { bokeh: 101 },
    { focalRange: -1 },
    { maskRef: 'invented' },
  ]) {
    expect(
      agentCommandResultSchema.safeParse({ ...result, focusTarget: { ...result.focusTarget, ...patch } })
        .success,
    ).toBe(false);
  }
  for (const patch of [
    { createVariants: [createDefaultRecipe()] },
    { uiActions: [{ type: 'undo' }] },
    { uiActions: [{ type: 'redo' }] },
  ]) {
    expect(agentCommandResultSchema.safeParse({ ...result, ...patch }).success).toBe(false);
  }
});

describe('natural focus requests and explicit look counts', () => {
  const analysis = analyzeRgbaBuffer(Uint8Array.of(130, 110, 90, 255), 1, 1);
  const interpret = (prompt: string) => smartCommand({ prompt, locale: 'ko' }, catalog, analysis);
  it('preserves the requested person when no agent responds', () => {
    const text = '가운데 피사체(여자친구)에 포커스되도록 해줘.';
    const result = interpret(text);
    expect(result.focusTarget).toEqual({
      mode: 'subject',
      center: [0.5, 0.5],
      kind: 'person',
      amount: 26,
      bokeh: 22,
      focalRange: 36,
      invert: false,
    });
    expect(result.createVariants).toBeUndefined();
    expect(() =>
      parseAgentCommand({ summary: 'Wrong mood', createVariants: [presets[0].recipe] }, text),
    ).toThrow();
  });
  it('recognizes Korean and English directions, object kinds and optical modes', () => {
    for (const [prompt, mode, center, kind, amount, invert] of [
      ['왼쪽 사람만 선명하게 배경 흐려줘', 'subject', [0.28, 0.5], 'person', 26, false],
      ['오른쪽 남자친구에게 초점을 맞춰줘 64%', 'subject', [0.72, 0.5], 'person', 64, false],
      ['상단 음식에 깊이 흐리기 28', 'depth', [0.5, 0.3], 'auto', 28, false],
      ['아래쪽 접시만 원형 포커스 아웃 40', 'radial', [0.5, 0.7], 'auto', 40, true],
      ['중간 얼굴 인물 모드로 해줘', 'subject', [0.5, 0.5], 'person', 26, false],
      ['focus on my girlfriend on the left', 'subject', [0.28, 0.5], 'person', 26, false],
      ['invert tilt blur on top right 72', 'tilt', [0.72, 0.3], 'auto', 72, true],
      ['lens bokeh at the bottom', 'depth', [0.5, 0.7], 'auto', 26, false],
      ['portrait mode for the people in the middle', 'subject', [0.5, 0.5], 'person', 26, false],
      ['분위기 있게 배경을 흐리게 해줘', 'subject', [0.5, 0.5], 'auto', 26, false],
      ['apply a little blur at 0%', 'subject', [0.5, 0.5], 'auto', 0, false],
      ['turn up bokeh to 123%', 'subject', [0.5, 0.5], 'auto', 100, false],
    ] as const) {
      const result = interpret(prompt);
      expect(result.focusTarget, prompt).toMatchObject({ mode, center, kind, amount, invert });
      expect(agentCommandResultSchema.safeParse(result).success).toBe(true);
    }
    for (const prompt of [
      '배경을 흐리지 말아줘',
      '포커스 하지 마',
      '초점은 그대로 두고 흐리지마',
      'do not blur the face',
      'without bokeh',
      'no portrait mode',
    ])
      expect(interpret(prompt), prompt).toEqual({ summary: expect.any(String) });
    expect(interpret('포커스 꺼줘').recipePatch?.effects?.focus?.mode).toBe('off');
  });
  it('defaults to a single new look and respects explicit counts only', () => {
    for (const [prompt, count] of [
      ['성수동 브런치 느낌으로 보정해줘', 1],
      ['성수동 브런치 4종 만들어줘', 4],
      ['보정안 2개 만들어줘', 2],
      ['필름 3종', 3],
      ['분위기 4가지', 4],
      ['4 looks', 4],
      ['3 variants', 3],
      ['warm brunch', 1],
      ['14 looks', 1],
      ['brunch mood 0.4', 1],
    ] as const) {
      expect(interpret(prompt).createVariants, prompt).toHaveLength(count);
    }
    const four = { summary: 'Four looks', createVariants: presets.slice(0, 4).map((p) => p.recipe) };
    expect(() => parseAgentCommand(four, 'warm brunch')).toThrow();
    expect(parseAgentCommand(four, '4 looks').createVariants).toHaveLength(4);
  });
});
