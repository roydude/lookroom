import sharp from 'sharp';
import {
  analyzeRgbaBuffer,
  createDefaultRecipe,
  mergeRecipe,
  type Recipe,
  type RecipePatch,
} from '@lookroom/core';
import { renderRgba8, type PipelineOptions } from '@lookroom/engine';
import { isWideShot, type PhotographicReference } from '@lookroom/registry';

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

// Compare aligned crops before focus. Blur can mix bright backgrounds into
// dark hair, and sharpening naturally increases edge contrast.
function compare(before: Pixels, after: Pixels) {
  const a = before.data,
    b = after.data;
  let n = 0,
    dark = 0,
    lift = 0,
    hot = 0,
    clipped = 0,
    crushed = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (!a[i + 3]) continue;
    n++;
    const original = 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];
    const edited = 0.2126 * b[i] + 0.7152 * b[i + 1] + 0.0722 * b[i + 2];
    if (original < 40) {
      dark++;
      lift += edited - original;
    }
    // A brightened orange is not neon unless it also loses substantial blue
    // relative to red. Ignore colours that were already saturated.
    if (
      b[i] >= 240 &&
      b[i] > b[i + 1] + 22 &&
      b[i + 1] >= b[i + 2] &&
      b[i + 2] < b[i] * 0.16 &&
      a[i + 2] / Math.max(1, a[i]) > b[i + 2] / b[i] + 0.08
    )
      hot++;
    if (edited >= 251 && original < 238) clipped++;
    if (edited <= 4 && original > 32) crushed++;
  }
  return {
    washed: dark > n * 0.01 && lift > 14 * dark,
    neon: hot > n * 0.008,
    clipped: clipped > n * 0.02,
    // A hard threshold curve can destroy both ends even with zero clarity.
    crunchy: crushed > n * 0.02 && clipped > n * 0.02,
  };
}

// Undo only the new flattening moves. Never add controls to a targeted
// adjustment or undo an intentional muted look or an existing grade.
function protectFlatScene(before: Pixels, candidate: Recipe, base: Recipe, prompt: string): RecipePatch {
  const { light, color } = candidate;
  if (
    light.highlights >= -15 ||
    light.contrast >= 6 ||
    color.saturation >= 0 ||
    color.vibrance >= 10 ||
    light.highlights >= base.light.highlights ||
    color.saturation >= base.color.saturation ||
    /저채도|채도.{0,6}(?:낮|줄|빼)|흑백|바랜|뮤트|muted|desaturat|low saturation|black and white|monochrome|faded/i.test(
      prompt,
    ) ||
    !before.data.some((v, i) => i % 4 === 3 && v)
  )
    return {};
  const { flatContrast, possibleHaze } = analyzeRgbaBuffer(before.data, before.width, before.height);
  if (!flatContrast && !possibleHaze) return {};
  return {
    light: { highlights: Math.min(-8, base.light.highlights) },
    color: { saturation: Math.min(0, base.color.saturation) },
  };
}

function strongBlur(prompt: string) {
  if (
    /\b(?:avoid|without|no|not|never)\b.{0,20}\b(?:strong|heavy|extreme)\b|(?:강하게|강한|세게|많이).{0,10}(?:말고|하지 마|지 마)/i.test(
      prompt,
    )
  )
    return false;
  return /(?:강하게|강한|세게|많이|완전|최대|\b(?:heavy|strong|strongly|maximum|extreme)\b).{0,18}(?:흐|보케|블러|포커스|blur|bokeh|focus)|(?:흐림|흐리기|보케|블러|포커스|blur|bokeh|focus).{0,16}(?:강하게|세게|많이|최대|heavy|strong|(?:[4-9]\d|100)%?)/i.test(
    prompt,
  );
}

// Attenuate only the proposed changes. A focus-only command cannot reset an
// existing grade. Non-interpolable curves and LUTs revert if still unsafe.
function soften(candidate: Recipe, base: Recipe, fraction: number, issues: ReturnType<typeof compare>) {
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
  for (const key of ['amount', 'curves', 'lut'] as const)
    Object.assign(patch, { [key]: blend(candidate[key], base[key]) });
  if (issues.neon) {
    patch.color = { ...(blend(candidate.color, base.color) as Recipe['color']) };
    if (candidate.color.vibrance <= 20) patch.color.vibrance = candidate.color.vibrance;
    patch.hsl = blend(candidate.hsl, base.hsl) as Recipe['hsl'];
    patch.colorGrading = blend(candidate.colorGrading, base.colorGrading) as Recipe['colorGrading'];
  }
  if (issues.washed || issues.clipped) {
    const light = candidate.light;
    patch.light = { ...(blend(light, base.light) as Recipe['light']) };
    if (light.contrast >= 0 && light.contrast <= 18) patch.light.contrast = light.contrast;
    if (light.blacks <= 0) patch.light.blacks = light.blacks;
    if (light.whites <= 14) patch.light.whites = light.whites;
    if (light.highlights <= 0) patch.light.highlights = light.highlights;
    patch.effects = {
      vignette: { amount: blend(candidate.effects.vignette.amount, base.effects.vignette.amount) as number },
    };
  }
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
  const render = (recipe: Recipe) =>
    renderRgba8(
      data,
      width,
      height,
      {
        ...recipe,
        effects: { ...recipe.effects, focus: { ...recipe.effects.focus, mode: 'off' } },
      },
      options,
    );
  const before = render({ ...candidate, amount: 0 });
  const focus = candidate.effects.focus;
  const maxFocus = isWideShot(prompt) ? Math.min(30, limits.maxFocusAmount) : limits.maxFocusAmount;
  const excessive =
    focus.mode !== 'off' &&
    focus.amount > maxFocus &&
    (focus.amount !== base.effects.focus.amount || focus.mode !== base.effects.focus.mode) &&
    !strongBlur(prompt);
  const cap = (key: 'clarity' | 'dehaze', max: number) =>
    candidate.detail[key] > 18 && candidate.detail[key] > base.detail[key] ? max : candidate.detail[key];
  let recipe = mergeRecipe(candidate, {
    ...protectFlatScene(before, candidate, base, prompt),
    detail: { clarity: cap('clarity', limits.maxClarity), dehaze: cap('dehaze', limits.maxDehaze) },
    effects: { focus: excessive ? { amount: maxFocus, bokeh: Math.min(focus.bokeh, 28) } : {} },
  });
  const hdr =
    recipe.detail.clarity !== candidate.detail.clarity || recipe.detail.dehaze !== candidate.detail.dehaze;
  const issues = compare(before, render(recipe));
  if (Object.values(issues).some(Boolean)) {
    // Retry once, reverting the suspect controls if the defect persists.
    // Retain crisp detail, geometry and the independently checked focus.
    const exposureDelta = Math.abs(recipe.light.exposure - base.light.exposure);
    const fraction = Math.min(0.45, 0.35 / Math.max(0.01, exposureDelta));
    recipe = soften(recipe, base, fraction, issues);
    const remaining = compare(before, render(recipe));
    if (Object.values(remaining).some(Boolean)) recipe = soften(recipe, base, 0, remaining);
  }
  return { recipe, issues: { ...issues, crunchy: hdr || issues.crunchy, excessive } };
}
