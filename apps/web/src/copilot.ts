import { clamp, mergeRecipe, recipeSchema, type Analysis, type Recipe } from '@lookroom/core';
import { presets } from '@lookroom/registry';
import type { Locale } from '@lookroom/studio';
import { labels } from './i18n';
import { preview } from './images';

export function localCopilot(prompt: string, a: Analysis, locale: Locale) {
  const words =
    prompt
      .normalize()
      .toLowerCase()
      .match(/[\p{L}\d]+/gu) ?? [];
  function score(p: (typeof presets)[number]) {
    const tags = [
      ...p.tags,
      ...p.tagsEn,
      p.category,
      ...p.id.split('-'),
      ...p.nameEn.toLowerCase().split(' '),
      ...p.name.split(' '),
    ];
    return words.reduce(
      (sum, w) =>
        sum +
        (tags.includes(w) ? 4 : tags.some((t) => t.length >= 2 && (w.includes(t) || t.includes(w))) ? 2 : 0),
      0,
    );
  }
  const [best] = [...presets].sort((a, b) => score(b) - score(a));
  const r = best.recipe,
    c = a.colorCast,
    backlit = a.sceneHint === 'backlit',
    night = a.sceneHint === 'night';
  const exposure = clamp((0.48 - a.meanLuminance) * 2.1, -0.7, night ? 0.2 : 0.85);
  const shadows =
    (backlit ? 34 : night ? 0 : Math.max(0, exposure * 32)) + Math.min(18, a.clipping.shadows * 2);
  const highlights = (backlit ? 24 : 0) + Math.min(35, a.clipping.highlights * 3);
  const temperature =
    c.yellow > 10 ? -Math.min(14, c.yellow * 0.6) : c.blue > 10 ? Math.min(8, c.blue * 0.35) : 0;
  const styles = [
    {
      ko: best.id === 'cafe-clean-white' ? '화이트 카페' : best.name,
      en: best.id === 'cafe-clean-white' ? 'White Cafe' : best.nameEn,
      ev: 0,
      temp: 0,
      contrast: 0,
      vibrance: 0,
    },
    { ko: '맑고 부드럽게', en: 'Airy Clean', ev: 0.16, temp: -4, contrast: -9, vibrance: -4 },
    { ko: '따뜻한 필름', en: 'Warm Film', ev: -0.06, temp: 9, contrast: -5, vibrance: 4 },
    { ko: '선명한 무드', en: 'Crisp Mood', ev: 0.02, temp: -1, contrast: 13, vibrance: 14 },
  ];
  const recipes = styles.map((s, i) =>
    mergeRecipe(r, {
      id: best.id + '-' + i,
      name: s.ko,
      nameEn: s.en,
      light: {
        exposure: +clamp(r.light.exposure + exposure + s.ev, -1, 1.2).toFixed(2),
        shadows: Math.round(clamp(r.light.shadows + shadows, -30, 72)),
        highlights: Math.round(clamp(r.light.highlights - highlights, -85, 0)),
        contrast: r.light.contrast + s.contrast,
      },
      color: {
        temperature: Math.round(r.color.temperature + temperature + s.temp),
        tint: r.color.tint + Math.round(clamp((c.green - c.magenta) * 0.35, -7, 7)),
        vibrance: r.color.vibrance + s.vibrance,
      },
      hsl: { yellow: { s: clamp(r.hsl.yellow.s - (c.yellow > 10 ? 15 : 0), -60, 30) } },
      ...(i === 2
        ? { effects: { grain: { amount: 18 } }, colorGrading: { midtones: { hue: 42, sat: 10 } } }
        : {}),
      ...(i === 3 ? { detail: { clarity: r.detail.clarity + 12 } } : {}),
    }),
  );
  return { recipes, diagnosis: a.diagnosis.map((d) => d[locale]).join(' ') };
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
    json.recipes.length !== 4
  )
    throw Error('Invalid response');
  const recipes = base.map((r, i) => {
    const patch = adjustment.parse(json.recipes[i]);
    return mergeRecipe(r, { ...patch, nameEn: patch.name });
  });
  if (new Set(recipes.map((r) => JSON.stringify([r.light, r.color]))).size !== 4)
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
        max_tokens: 1600,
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
      ' as JSON only. Return diagnosis (string) and recipes (array of exactly 4 distinct absolute edits, balanced, clean, warm film and crisp). Each edit must match this shape: ' +
      JSON.stringify({ name: 'title', light, color }) +
      '. Exposure in [-1.5,1.5], other controls in [-100,100]. RGB histogram: ' +
      JSON.stringify(a.histograms);
    return parseSuggestions(await remote(model, key, text, await preview(await proxy())), local.recipes);
  } catch {
    return { ...local, diagnosis: labels[locale].fallback + ' ' + local.diagnosis };
  }
}
