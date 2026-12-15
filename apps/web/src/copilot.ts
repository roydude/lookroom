import {
  parseAgentCommand,
  agentInstructions,
  createDefaultRecipe,
  mergeRecipe,
  recipeSchema,
  smartLooks,
  type Analysis,
  type CommandRequest,
  type Recipe,
} from '@lookroom/core';
import { luts, presets, matchReferences } from '@lookroom/registry';
import type { Locale } from '@lookroom/studio';
import { labels } from './i18n';
import { preview } from './images';

export function localCopilot(prompt: string, a: Analysis, locale: Locale) {
  return smartLooks(prompt, a, locale, presets);
}
export const models = [
  'local',
  'gpt-4o-mini',
  'gpt-4.1-mini',
  'claude-haiku-4-5',
  'gemini-3.5-flash-lite',
] as const;
export type Model = (typeof models)[number];
const adjustment = recipeSchema.pick({ name: true, light: true, color: true });
export function parseSuggestions(raw: string, base: Recipe[]) {
  const json = JSON.parse(raw.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, ''));
  if (
    typeof json.diagnosis !== 'string' ||
    !json.diagnosis.trim() ||
    !Array.isArray(json.recipes) ||
    base.length < 1 ||
    base.length > 4 ||
    json.recipes.length !== base.length
  )
    throw Error('Invalid response');
  const recipes = base.map((r, i) => {
    const patch = adjustment.parse(json.recipes[i]);
    return mergeRecipe(r, { ...patch, nameEn: patch.name });
  });
  if (new Set(recipes.map((r) => JSON.stringify([r.light, r.color]))).size !== base.length)
    throw Error('Duplicate adjustments');
  return { diagnosis: json.diagnosis as string, recipes };
}
async function remote(model: Model, key: string, text: string, data: string) {
  const post = async (url: string, headers: Record<string, string>, body: unknown) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw Error('API failed');
    return response.json();
  };
  if (model.startsWith('claude')) {
    const result = await post(
      'https://api.anthropic.com/v1/messages',
      {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      {
        model,
        max_tokens: 8192,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
              { type: 'text', text },
            ],
          },
        ],
      },
    );
    return result.content[0].text;
  }
  if (model.startsWith('gemini')) {
    const result = await post(
      'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
      { 'x-goog-api-key': key },
      {
        contents: [{ parts: [{ text }, { inlineData: { mimeType: 'image/jpeg', data } }] }],
        generationConfig: { responseMimeType: 'application/json' },
      },
    );
    return result.candidates[0].content.parts[0].text;
  }
  const result = await post(
    'https://api.openai.com/v1/chat/completions',
    { Authorization: 'Bearer ' + key },
    {
      model,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + data } },
          ],
        },
      ],
    },
  );
  return result.choices[0].message.content;
}
export async function generate(
  prompt: string,
  a: Analysis,
  locale: Locale,
  model: Model,
  key: string,
  proxy: () => Promise<Blob>,
) {
  const local = localCopilot(prompt, a, locale);
  if (model === 'local') return local;
  try {
    const { light, color } = local.recipes[0];
    const text =
      'Photo editing mood: ' +
      JSON.stringify(prompt) +
      '. Respond in ' +
      locale +
      ' as JSON only. Return diagnosis (string) and recipes (array of exactly ' +
      local.recipes.length +
      ' distinct absolute edits). Each edit must match this shape: ' +
      JSON.stringify({ name: 'title', light, color }) +
      '. Exposure in [-1.5,1.5], other controls in [-100,100]. RGB histogram: ' +
      JSON.stringify(a.histograms) +
      '. Borrow restrained tone and colour from these references. Keep blacks rich and avoid orange clipping. ' +
      JSON.stringify(matchReferences(prompt, a));
    return parseSuggestions(await remote(model, key, text, await preview(await proxy())), local.recipes);
  } catch {
    return { ...local, diagnosis: labels[locale].fallback + ' ' + local.diagnosis };
  }
}

export type CommandSettings = { model: Model; key: string };

// Keep BYOK opt-in per session. Send neither EXIF nor names, paths or custom LUTs.
export async function generateCommand(
  { prompt, locale }: CommandRequest,
  analysis: Analysis | undefined,
  { amount, geometry, light, color, hsl, curves, colorGrading, detail, effects }: Recipe,
  { model, key }: CommandSettings,
  proxy: () => Promise<Blob>,
) {
  if (model === 'local' || !key.trim()) throw Error('Provider not configured');
  const context = {
    prompt,
    locale,
    nativeSubject: false,
    matchedReferences: matchReferences(prompt, analysis),
    telemetry: analysis && {
      sceneHint: analysis.sceneHint,
      meanLuminance: analysis.meanLuminance,
      tonalDistribution: analysis.tonalDistribution,
      clipping: analysis.clipping,
      colorCast: analysis.colorCast,
    },
    recipe: {
      ...createDefaultRecipe(),
      amount,
      geometry,
      light,
      color,
      hsl,
      curves,
      colorGrading,
      detail,
      effects: { ...effects, focus: { ...effects.focus, maskRef: null, depthRef: null } },
    },
    presetIds: presets.map((p) => p.id),
    lutPaths: luts.map((l) => l.src),
  };
  const raw = await remote(
    model,
    key.trim(),
    agentInstructions + '\n' + JSON.stringify(context),
    await preview(await proxy()),
  );
  const result = parseAgentCommand(JSON.parse(raw.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/g, '')), prompt);
  const sources = [result.recipePatch?.lut?.src, ...(result.createVariants ?? []).map((r) => r.lut.src)];
  if (sources.some((src) => src && !context.lutPaths.includes(src))) throw Error('Invalid command target');
  return result;
}
