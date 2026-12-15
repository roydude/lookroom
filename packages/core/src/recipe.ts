import { z } from 'zod';

export const channels = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'] as const;
export const wheels = ['shadows', 'midtones', 'highlights'] as const;
export const curves = ['luma', 'red', 'green', 'blue'] as const;
const range = (min: number, max: number) => z.number().min(min).max(max);
const unit = range(0, 1),
  percent = range(0, 100),
  slider = range(-100, 100);
const hsl = z.strictObject({ h: slider, s: slider, l: slider }).default({ h: 0, s: 0, l: 0 });
const grade = z.strictObject({ hue: range(0, 360), sat: percent, lum: slider });
const curve = z
  .array(z.tuple([unit, unit]))
  .min(2)
  .max(256)
  .refine(
    (points) => points.every(([x], i) => !i || x > points[i - 1][0]),
    'Curve x coordinates must increase',
  )
  .default(
    () =>
      [
        [0, 0],
        [1, 1],
      ] as [number, number][],
  );
function shape<K extends string, T>(keys: readonly K[], item: T) {
  return Object.fromEntries(keys.map((k) => [k, item])) as Record<K, T>;
}
const crop = z
  .strictObject({
    aspect: z.union([
      z.enum(['free', 'original', 'custom']),
      z.string().regex(/^[1-9]\d{0,4}:[1-9]\d{0,4}$/),
    ]),
    x: unit,
    y: unit,
    w: unit.positive(),
    h: unit.positive(),
  })
  .refine((c) => c.x + c.w <= 1 && c.y + c.h <= 1, 'Crop must fit inside image');
export const focusModes = ['off', 'subject', 'depth', 'radial', 'tilt'] as const;
const focus = z
  .strictObject({
    mode: z.enum(focusModes).default('off'),
    amount: percent.default(0),
    feather: percent.default(35),
    focalRange: percent.default(36),
    focusDepth: unit.nullable().default(null),
    bokeh: percent.default(22),
    center: z.tuple([unit, unit]).default((): [number, number] => [0.5, 0.5]),
    radius: range(0.08, 0.85).default(0.36),
    invert: z.boolean().default(false),
    depthRef: z
      .string()
      .regex(/^depth-[a-zA-Z0-9_-]+$/)
      .max(200)
      .nullable()
      .default(null),
    maskRef: z
      .string()
      .min(1)
      .max(256)
      .regex(/^[a-zA-Z0-9_-]+$/)
      .nullable()
      .default(null),
  })
  .prefault({});
export const recipeSchema = z.strictObject({
  $schema: z.string().optional(),
  version: z.literal('1.0'),
  id: z.string().min(1),
  name: z.string().min(1),
  nameEn: z.string().optional(),
  category: z.string().min(1),
  summary: z.string(),
  summaryEn: z.string().optional(),
  reference: z.strictObject({ source: z.string(), intent: z.string() }),
  amount: range(0, 1.5),
  geometry: z.strictObject({ straighten: range(-45, 45), crop }),
  light: z.strictObject({
    exposure: range(-5, 5),
    contrast: slider,
    highlights: slider,
    shadows: slider,
    whites: slider,
    blacks: slider,
  }),
  color: z.strictObject({ temperature: slider, tint: slider, vibrance: slider, saturation: slider }),
  hsl: z.strictObject(shape(channels, hsl)),
  curves: z.strictObject(shape(curves, curve)),
  colorGrading: z.strictObject(shape(wheels, grade)),
  detail: z.strictObject({ texture: slider, clarity: slider, dehaze: slider, sharpening: range(0, 150) }),
  effects: z.strictObject({
    focus,
    grain: z.strictObject({ amount: percent, size: percent, seed: z.uint32() }),
    vignette: z.strictObject({ amount: slider, midpoint: percent, feather: percent }),
  }),
  lut: z.strictObject({ src: z.string().min(1).nullable(), intensity: unit }),
  export: z.strictObject({
    target: z.enum(['naver-blog', 'instagram', 'original']),
    maxWidth: range(1, 65535).int(),
    format: z.enum(['jpeg', 'png', 'webp', 'avif']),
    quality: range(1, 100).int(),
    colorSpace: z.literal('srgb'),
    stripGps: z.boolean(),
    thumbnail: z.strictObject({
      enabled: z.boolean(),
      aspect: z.enum(['1:1', '3:2']),
      size: range(1, 16384).int(),
    }),
  }),
});
export type Recipe = z.infer<typeof recipeSchema>;
type PartialTree<T> = T extends unknown[] ? T : T extends object ? { [K in keyof T]?: PartialTree<T[K]> } : T;
export type RecipePatch = PartialTree<Recipe>;
export const validateRecipe = (value: unknown) => recipeSchema.parse(value);
export function createDefaultRecipe(): Recipe {
  return validateRecipe({
    $schema: 'https://lookroom.dev/schemas/recipe-v1.json',
    version: '1.0',
    id: 'original',
    name: '원본',
    category: 'general',
    summary: '',
    reference: { source: '', intent: '' },
    amount: 1,
    geometry: { straighten: 0, crop: { aspect: 'free', x: 0, y: 0, w: 1, h: 1 } },
    light: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 },
    color: { temperature: 0, tint: 0, vibrance: 0, saturation: 0 },
    hsl: {},
    curves: {},
    colorGrading: shape(wheels, { hue: 0, sat: 0, lum: 0 }),
    detail: { texture: 0, clarity: 0, dehaze: 0, sharpening: 0 },
    effects: { grain: { amount: 0, size: 25, seed: 42 }, vignette: { amount: 0, midpoint: 50, feather: 70 } },
    lut: { src: null, intensity: 0 },
    export: {
      target: 'naver-blog',
      maxWidth: 1200,
      format: 'jpeg',
      quality: 90,
      colorSpace: 'srgb',
      stripGps: true,
      thumbnail: { enabled: false, aspect: '1:1', size: 1200 },
    },
  });
}
type Dict = Record<string, unknown>;
const object = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
function overlay(base: unknown, patch: unknown): unknown {
  if (!object(base) || !object(patch)) return patch;
  return { ...base, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, overlay(base[k], v)])) };
}
export const mergeRecipe = (base: Recipe, patch: RecipePatch) => validateRecipe(overlay(base, patch));
export type Change = { path: string; before: unknown; after: unknown };
export function diffRecipes(before: Recipe, after: Recipe) {
  const changes: Change[] = [];
  function walk(a: unknown, b: unknown, path: string) {
    if (object(a) && object(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
        walk(a[key], b[key], path ? path + '.' + key : key);
    } else if (JSON.stringify(a) !== JSON.stringify(b)) changes.push({ path, before: a, after: b });
  }
  walk(before, after, '');
  return changes;
}
// Derive hard limits from the validator so capabilities and imports cannot drift.
export function getCapabilities() {
  const parameters: Record<string, { min: number; max: number; softMin: number; softMax: number }> = {};
  function visit(node: z.ZodType, path: string) {
    if (node instanceof z.ZodDefault || node instanceof z.ZodNullable || node instanceof z.ZodPrefault)
      visit(node.unwrap() as z.ZodType, path);
    if (node instanceof z.ZodObject)
      for (const [k, value] of Object.entries(node.shape))
        visit(value as z.ZodType, path ? path + '.' + k : k);
    if (node instanceof z.ZodNumber) {
      const min = node.minValue!,
        max = node.maxValue!;
      let limit = max;
      if (path === 'amount') limit = 1;
      else if (path === 'light.exposure') limit = 1.5;
      else if (path === 'geometry.straighten') limit = 5;
      else if (path === 'light.shadows' || path === 'light.highlights') limit = 60;
      else if (path.startsWith('colorGrading.') && !path.endsWith('hue')) limit = 15;
      else if (min === -100 || path.endsWith('.grain.amount') || path.endsWith('sharpening')) limit = 40;

      parameters[path] = { min, max, softMin: Math.max(min, -limit), softMax: limit };
    }
  }
  visit(recipeSchema, '');
  for (const axis of [0, 1])
    parameters['effects.focus.center.' + axis] = { min: 0, max: 1, softMin: 0, softMax: 1 };
  parameters['export.quality'].softMin = 88;
  parameters['export.quality'].softMax = 92;
  for (const c of curves) parameters['curves.' + c + '[].xy'] = { min: 0, max: 1, softMin: 0, softMax: 1 };
  return { version: '1.0', parameters, channels, focusModes };
}
const bounds = getCapabilities().parameters;
export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
export function clampRecipe(value: RecipePatch) {
  const result = overlay(createDefaultRecipe(), value) as Recipe;
  result.effects.focus.center = [...result.effects.focus.center];
  for (const [path, { min, max }] of Object.entries(bounds)) {
    if (path.startsWith('curves.')) continue;
    const keys = path.split('.'),
      key = keys.pop()!;
    const parent = keys.reduce((p, k) => p[k] as Dict, result as Dict);
    if (typeof parent[key] === 'number') parent[key] = clamp(parent[key], min, max);
  }
  for (const key of curves)
    result.curves[key] = result.curves[key].map(([x, y]) => [clamp(x, 0, 1), clamp(y, 0, 1)]);
  const c = result.geometry.crop;
  c.w = Math.max(1e-6, c.w);
  c.h = Math.max(1e-6, c.h);
  c.x = Math.min(c.x, 1 - c.w);
  c.y = Math.min(c.y, 1 - c.h);
  return validateRecipe(result);
}
// Scaling individual sliders would double-apply amount and distort nonlinear effects.
export const scaleRecipeByAmount = (recipe: Recipe, factor: number) =>
  mergeRecipe(recipe, { amount: clamp(recipe.amount * factor, 0, 1.5) });
