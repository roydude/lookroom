import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as c from '@lookroom/core';
const base = c.createDefaultRecipe();
describe('recipe v1', () => {
  it('accepts the architecture example and fills absent channels', () => {
    const doc = readFileSync(new URL('../../../docs/ARCHITECTURE.md', import.meta.url), 'utf8');
    const r = c.validateRecipe(JSON.parse(doc.split('```json')[1].split('```')[0]));
    expect(r.hsl.blue).toEqual({ h: 0, s: 0, l: 0 });
    expect(r.curves.green).toEqual([
      [0, 0],
      [1, 1],
    ]);
  });
  it('rejects invalid versions, unknown keys, invalid crops and non-increasing curves', () => {
    for (const patch of [
      { version: '2' },
      { amount: 1.51 },
      { mystery: 0 },
      { light: { exposure: NaN } },
      { geometry: { crop: { x: 0.2 } } },
      {
        curves: {
          luma: [
            [0, 0],
            [0, 1],
          ],
        },
      },
    ])
      expect(() => c.mergeRecipe(base, patch as c.RecipePatch)).toThrow();
  });
  it('clamps hard bounds, exposes gentler limits, and scales once', () => {
    const r = c.clampRecipe({
      light: { shadows: 200, exposure: -12 },
      hsl: { yellow: { h: -101 } },
      effects: { grain: { seed: -1 } },
    });
    expect(r.light).toMatchObject({ shadows: 100, exposure: -5 });
    expect(r.effects.grain.seed).toBe(0);
    expect(r.hsl.yellow.h).toBe(-100);
    expect(c.getCapabilities().parameters['light.shadows'].softMax).toBe(60);
    expect(c.scaleRecipeByAmount(r, 2).amount).toBe(1.5);
    expect(base.light.shadows).toBe(0);
  });
  it('ranks bilingual chips', () => {
    const r = c.mergeRecipe(base, {
      light: { shadows: 32 },
      hsl: { orange: { s: 20 }, yellow: { s: -30 } },
      detail: { texture: 10 },
    });
    expect(c.summarizeRecipeChips(r, 'ko')).toEqual([
      '그림자 +32',
      '노란기 -30',
      '음식색(주황) +20',
      '질감 +10',
    ]);
    expect(c.summarizeRecipeChips(r, 'en')).toEqual([
      'Shadows +32',
      'Yellow -30',
      'Food Orange +20',
      'Texture +10',
    ]);
    expect(c.summarizeRecipeChips(base)).toEqual([]);
  });
});
it('diagnoses yellow light, underexposure, blown whites and backlight', () => {
  const analyze = (...pixels: number[][]) =>
    c.analyzeRgbaBuffer(new Uint8Array(pixels.flatMap((rgb) => [...rgb, 255])), pixels.length, 1);
  const warm = analyze([231, 191, 75]);
  expect(warm.colorCast.yellow).toBeGreaterThan(40);
  expect(warm.starterDelta.hsl?.yellow?.s).toBe(-14);
  expect(warm.histograms.green[191]).toBe(1);
  expect(warm.diagnosis[0].en).toContain('Yellow');
  const black = analyze([0, 0, 0]),
    white = analyze([255, 255, 255]);
  expect(black.meanLuminance).toBe(0);
  expect(black.clipping.shadows).toBe(100);
  expect(black.starterDelta.light?.exposure).toBeGreaterThan(0);
  expect(white.clipping.highlights).toBe(100);
  expect(white.starterDelta.light?.exposure).toBeLessThan(0);
  const backlit = analyze([30, 30, 30], [245, 245, 245]);
  expect(backlit.sceneHint).toBe('backlit');
  expect(backlit.tonalDistribution.shadows).toBe(50);
  expect(backlit.dynamicRange).toBeCloseTo(215 / 255);
});
it('converts Camera Raw sliders, split tones and RDF sequences bidirectionally', () => {
  const r = c.mergeRecipe(base, {
    name: 'B&W <film>',
    color: { temperature: 20, tint: -8 },
    light: { exposure: -0.6, blacks: -6 },
    hsl: { purple: { h: -4, s: 12, l: -5 } },
    colorGrading: { midtones: { sat: 8, hue: 48 }, highlights: { lum: 7, hue: 50, sat: 6 } },
    detail: { clarity: -8, texture: 6 },
    effects: { grain: { amount: 23 }, vignette: { amount: -10 } },
    curves: {
      blue: [
        [0, 0],
        [128 / 255, 140 / 255],
        [1, 1],
      ],
    },
  });
  const xml = c.recipeToXmp(r);
  expect(xml).toContain('crs:HueAdjustmentPurple="-4"');
  const parsed = c.xmpToRecipe(xml);
  for (const key of ['name', 'color', 'light', 'hsl', 'colorGrading', 'detail', 'effects', 'curves'] as const)
    expect(parsed[key]).toEqual(r[key]);
  expect(c.xmpToRecipe('<rdf:Description crs:Temperature="6000" crs:Tint="-5"/>').color).toMatchObject({
    temperature: 10,
    tint: -5,
  });
  expect(() => c.xmpToRecipe('<invalid/>')).toThrow();
});
it('round-trips red-fastest cube data, title and domain and rejects missing rows', () => {
  const lut = c.bakeRecipeToCubeLut(base, (r, g, b) => [r, 1 - g, b], 3);
  expect(Array.from(lut.data.slice(3, 6))).toEqual([0.5, 1, 0]);
  lut.domainMin = [-1, 0, 0];
  const text = c.serializeCubeLut(lut);
  expect(c.parseCubeLut('# test\n' + text)).toEqual(lut);
  expect(() => c.parseCubeLut(text.trim().split('\n').slice(0, -1).join('\n'))).toThrow();
});
it('tracks checkpoints, actor edits and undo/redo without mutating prior state', () => {
  const time = '2026-12-15T01:00:00Z';
  const start = c.checkpoint(c.createWorkspaceState(), 'agent', time);
  const edit = c.transition(start.state, 'edit', 'user', time, c.mergeRecipe(base, { color: { tint: 4 } }));
  const log = c.parseHistory(c.serializeHistory([start.entry, edit.entry]));
  expect(c.diffSinceLastAction(log, 'agent')[0].changes).toEqual([
    { path: 'color.tint', before: 0, after: 4 },
  ]);
  const undo = c.transition(edit.state, 'undo', 'user', time);
  expect(undo.state.recipe).toEqual(base);
  expect(c.transition(undo.state, 'redo', 'user', time).state.recipe).toEqual(edit.state.recipe);
  expect(start.state.undo).toHaveLength(0);
});
it('isolates mutable default points across recipes and channels', () => {
  const first = c.createDefaultRecipe();
  first.curves.luma[0][1] = 0.3;
  expect(first.curves.red[0][1]).toBe(0);
  expect(c.createDefaultRecipe().curves.luma[0][1]).toBe(0);
});

it('defaults legacy recipes, validates focus and reports one localized chip per change', () => {
  const { focus: _focus, ...legacy } = base.effects;
  const migrated = c.validateRecipe({ ...base, effects: legacy });
  expect(migrated.effects.focus).toEqual({
    mode: 'off',
    amount: 0,
    feather: 35,
    focalRange: 36,
    focusDepth: null,
    bokeh: 22,
    center: [0.5, 0.5],
    radius: 0.36,
    invert: false,
    maskRef: null,
    depthRef: null,
  });
  migrated.effects.focus.center[0] = 0;
  expect(c.createDefaultRecipe().effects.focus.center).toEqual([0.5, 0.5]);
  const center: [number, number] = [-0.1, 2];
  const invalid = { effects: { focus: { radius: 1, amount: -10, feather: 115, center } } };
  expect(() => c.mergeRecipe(base, invalid)).toThrow();
  expect(c.clampRecipe(invalid).effects.focus).toMatchObject({
    radius: 0.85,
    amount: 0,
    feather: 100,
    center: [0, 1],
  });
  expect(center).toEqual([-0.1, 2]);
  expect(c.getCapabilities().parameters['effects.focus.radius']).toMatchObject({ min: 0.08, max: 0.85 });
  expect(() => c.mergeRecipe(base, { effects: { focus: { maskRef: '../outside' } } })).toThrow();
  const r = c.mergeRecipe(base, {
    effects: { focus: { mode: 'subject', amount: 45, maskRef: 'subject-id' } },
  });
  expect(c.summarizeRecipeChips(r, 'ko')).toEqual(['피사체 포커스 45']);
  expect(c.summarizeRecipeChips(r, 'en')).toEqual(['Subject focus 45']);
  const inverse = c.mergeRecipe(r, { effects: { focus: { invert: true } } });
  expect(c.summarizeRecipeChips(inverse, 'ko', r)).toEqual(['포커스 아웃 45']);
  expect(c.summarizeRecipeChips(inverse, 'en', r)).toEqual(['Focus-out 45']);
  expect(c.summarizeRecipeChips(base, 'en', inverse)).toEqual(['Focus off']);
});

it('hydrates old partial focus settings and exposes depth and bokeh limits', () => {
  const recipe = c.validateRecipe({
    ...base,
    effects: { ...base.effects, focus: { mode: 'depth', amount: 45 } },
  });
  expect(recipe.effects.focus).toEqual({ ...base.effects.focus, mode: 'depth', amount: 45 });
  expect(c.summarizeRecipeChips(recipe)).toEqual(['깊이 흐리기 45']);
  expect(c.summarizeRecipeChips(recipe, 'en')).toEqual(['Depth blur 45']);
  const caps = c.getCapabilities();
  expect(caps.focusModes).toEqual(['off', 'subject', 'depth', 'radial', 'tilt']);
  for (const field of ['focalRange', 'bokeh', 'focusDepth']) {
    const max = field === 'focusDepth' ? 1 : 100;
    expect(caps.parameters['effects.focus.' + field]).toMatchObject({ min: 0, max });
    const patch = { effects: { focus: { [field]: max + 1 } } };
    expect(() => c.mergeRecipe(base, patch)).toThrow();
    expect(c.clampRecipe(patch).effects.focus).toMatchObject({ [field]: max });
  }
});
