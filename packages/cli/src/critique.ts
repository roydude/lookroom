import sharp from 'sharp';
import { createDefaultRecipe, mergeRecipe, type Recipe, type RecipePatch } from '@lookroom/core';
import { renderRgba8, type PipelineOptions } from '@lookroom/engine';
import type { PhotographicReference } from '@lookroom/registry';

type Preview = { data: Uint8Array; width: number; height: number };
type Pixels = ReturnType<typeof renderRgba8>;

export async function critiquePreview(path: string): Promise<Preview> {
  const { data, info } = await sharp(path)
    .resize(256, 256, { fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

// A local, unencoded Before | After strip. Both halves share the candidate's
// crop so a reframing cannot masquerade as a change in colour or contrast.
function compare(before: Pixels, after: Pixels) {
  const { width, height } = before;
  const stride = 4 * width;
  const strip = new Uint8ClampedArray(2 * stride * height);
  for (let row = 0; row < height; row++) {
    const start = row * stride;
    strip.set(before.data.subarray(start, start + stride), 2 * start);
    strip.set(after.data.subarray(start, start + stride), 2 * start + stride);
  }
  const y = (i: number) => 0.2126 * strip[i] + 0.7152 * strip[i + 1] + 0.0722 * strip[i + 2];
  const neon = (i: number) =>
    strip[i] > 215 &&
    strip[i] > strip[i + 1] + 22 &&
    strip[i + 1] >= strip[i + 2] &&
    strip[i + 2] < strip[i] * 0.16;
  let dark = 0,
    lift = 0,
    hot = 0,
    clipped = 0,
    oldDetail = 0,
    detail = 0,
    edges = 0;
  for (let row = 0; row < height; row++) {
    for (let x = 0; x < width; x++) {
      const i = row * 2 * stride + 4 * x,
        j = i + stride;
      const original = y(i),
        edited = y(j);
      if (original < 48) {
        dark++;
        lift += edited - original;
      }
      if (neon(j) && !neon(i)) hot++;
      if ((edited >= 251 && original < 238) || (edited > 220 && edited - original > 38)) clipped++;
      if (x) {
        oldDetail += Math.abs(original - y(i - 4));
        detail += Math.abs(edited - y(j - 4));
        edges++;
      }
      if (row) {
        oldDetail += Math.abs(original - y(i - 2 * stride));
        detail += Math.abs(edited - y(j - 2 * stride));
        edges++;
      }
    }
  }
  const n = width * height;
  return {
    washed: dark > n * 0.01 && lift > 12 * dark,
    neon: hot > n * 0.008,
    clipped: clipped > n * 0.02,
    crunchy: detail > oldDetail * 1.32 + edges * 1.5,
  };
}

function strongBlur(prompt: string) {
  if (
    /\b(?:avoid|without|no|not|never)\b.{0,20}\b(?:strong|heavy|extreme)\b|(?:강하게|세게|많이).{0,10}(?:말고|하지 마|지 마)/i.test(
      prompt,
    )
  )
    return false;
  return /(?:강하게|강한|세게|많이|완전|최대|\b(?:heavy|strong|strongly|maximum|extreme)\b).{0,18}(?:흐|보케|블러|포커스|blur|bokeh|focus)|(?:흐림|흐리기|보케|블러|포커스|blur|bokeh|focus).{0,16}(?:강하게|세게|많이|최대|heavy|strong|\d{2,3}%?)/i.test(
    prompt,
  );
}

// Attenuate only the proposed changes. A focus-only command cannot reset an
// existing grade. Non-interpolable curves and LUTs revert if still unsafe.
function soften(candidate: Recipe, base: Recipe, fraction: number) {
  function blend(current: unknown, old: unknown): unknown {
    if (!fraction) return old;
    if (typeof current === 'number' && typeof old === 'number') return old + (current - old) * fraction;
    if (Array.isArray(current)) return old;
    if (current && old && typeof current === 'object' && typeof old === 'object')
      return Object.fromEntries(
        Object.entries(current).map(([k, v]) => [k, blend(v, (old as Record<string, unknown>)[k])]),
      );
    return current;
  }
  const patch: RecipePatch = {};
  for (const key of ['amount', 'light', 'color', 'curves', 'hsl', 'colorGrading', 'detail', 'lut'] as const)
    Object.assign(patch, { [key]: blend(candidate[key], base[key]) });
  patch.effects = {
    grain: { amount: blend(candidate.effects.grain.amount, base.effects.grain.amount) as number },
    vignette: { amount: blend(candidate.effects.vignette.amount, base.effects.vignette.amount) as number },
  };
  return mergeRecipe(candidate, patch);
}

export function critiqueGrade(
  source: Preview,
  candidate: Recipe,
  prompt: string,
  limits: PhotographicReference['guardrails'],
  options: PipelineOptions = {},
  base = createDefaultRecipe(),
) {
  const { data, width, height } = source;
  const render = (recipe: Recipe) => renderRgba8(data, width, height, recipe, options);
  const before = render({ ...candidate, amount: 0 });
  const focus = candidate.effects.focus;
  const maxFocus = /전신|광각|full[ -]body|wide shot/i.test(prompt)
    ? Math.min(30, limits.maxFocusAmount)
    : limits.maxFocusAmount;
  const excessive =
    focus.mode !== 'off' &&
    focus.amount > maxFocus &&
    (focus.amount !== base.effects.focus.amount || focus.mode !== base.effects.focus.mode) &&
    !strongBlur(prompt);
  const cap = (key: 'clarity' | 'dehaze', max: number) =>
    candidate.detail[key] === base.detail[key] ? base.detail[key] : Math.min(candidate.detail[key], max);
  let recipe = mergeRecipe(candidate, {
    detail: { clarity: cap('clarity', limits.maxClarity), dehaze: cap('dehaze', limits.maxDehaze) },
    effects: { focus: excessive ? { amount: maxFocus, bokeh: Math.min(focus.bokeh, 28) } : {} },
  });
  const issues = compare(before, render(recipe));
  if (Object.values(issues).some(Boolean)) {
    // At most one corrective render. On persistent failures keep the prior
    // tone, retaining requested geometry and independently checked focus.
    const exposureDelta = Math.abs(recipe.light.exposure - base.light.exposure);
    const fraction = Math.min(0.45, 0.35 / Math.max(0.01, exposureDelta));
    recipe = soften(recipe, base, fraction);
    if (Object.values(compare(before, render(recipe))).some(Boolean)) recipe = soften(recipe, base, 0);
  }
  return { recipe, issues: { ...issues, excessive } };
}
