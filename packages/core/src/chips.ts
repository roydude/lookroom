import { channels, createDefaultRecipe, diffRecipes, type Recipe } from './recipe.js';
const labels: Record<string, string[]> = {
  exposure: ['노출', 'Exposure'],
  contrast: ['대비', 'Contrast'],
  highlights: ['하이라이트', 'Highlights'],
  shadows: ['그림자', 'Shadows'],
  whites: ['흰색', 'Whites'],
  blacks: ['검정', 'Blacks'],
  temperature: ['색온도', 'Temperature'],
  tint: ['색조', 'Tint'],
  vibrance: ['생동감', 'Vibrance'],
  saturation: ['채도', 'Saturation'],
  texture: ['질감', 'Texture'],
  clarity: ['명료도', 'Clarity'],
  dehaze: ['안개 제거', 'Dehaze'],
  sharpening: ['선명도', 'Sharpening'],
  straighten: ['수평', 'Straighten'],
  'effects.grain.amount': ['입자', 'Grain'],
  'effects.vignette.amount': ['비네팅', 'Vignette'],
  'lut.intensity': ['LUT', 'LUT'],
  amount: ['강도', 'Amount'],
  midtones: ['중간톤', 'Midtones'],
};
channels.forEach((c, i) => {
  const ko = ['빨강', '주황', '노랑', '초록', '청록', '파랑', '보라', '자홍'][i],
    en = c[0].toUpperCase() + c.slice(1);
  labels['hsl.' + c + '.s'] = [
    i === 2 ? '노란기' : i === 1 ? '음식색(주황)' : ko + ' 채도',
    i === 1 ? 'Food Orange' : en,
  ];
  labels['hsl.' + c + '.h'] = [ko + ' 색상', en + ' Hue'];
  labels['hsl.' + c + '.l'] = [ko + ' 밝기', en + ' Lightness'];
});
export function summarizeRecipeChips(
  recipe: Recipe,
  locale: 'ko' | 'en' = 'ko',
  before = createDefaultRecipe(),
) {
  const en = locale === 'en',
    i = en ? 1 : 0,
    items: { text: string; score: number }[] = [];
  const changes = diffRecipes(before, recipe);
  if (changes.some(({ path }) => path.startsWith('effects.focus.'))) {
    const { mode, amount, invert } = recipe.effects.focus;
    if (mode !== 'off' && amount) {
      const label = invert
        ? ['포커스 아웃', 'Focus-out']
        : mode === 'subject'
          ? ['피사체 포커스', 'Subject focus']
          : mode === 'depth'
            ? ['깊이 흐리기', 'Depth blur']
            : ['배경 흐리기', 'Background blur'];
      items.push({ text: label[i] + ' ' + amount, score: amount });
    } else if (before.effects.focus.mode !== 'off' && before.effects.focus.amount) {
      items.push({ text: en ? 'Focus off' : '포커스 끄기', score: before.effects.focus.amount });
    }
  }
  for (const { path, after } of changes) {
    const [group, k, part] = path.split('.');
    if (group === 'curves') {
      items.push({
        text: en
          ? k.toUpperCase() + ' Curve'
          : ({ luma: '밝기', red: '빨강', green: '초록', blue: '파랑' } as Record<string, string>)[k] +
            ' 커브',
        score: 12,
      });
      continue;
    }
    if (path === 'geometry.crop.aspect') {
      items.push({ text: (en ? 'Crop ' : '크롭 ') + after, score: 10 });
      continue;
    }
    if (typeof after !== 'number') continue;
    let label =
      labels[path] ?? (['light', 'color', 'detail', 'geometry'].includes(group) ? labels[k] : undefined);
    if (group === 'colorGrading' && part !== 'hue')
      label = [
        labels[k][0] + (part === 'sat' ? ' 색감' : ' 밝기'),
        labels[k][1] + (part === 'sat' ? ' Tint' : ' Lightness'),
      ];
    if (!label) continue;
    const pct = path === 'amount' || path === 'lut.intensity';
    const value = pct ? Math.round(after * 100) : after;
    items.push({
      text: label[i] + ' ' + (pct ? value + '%' : (value > 0 ? '+' : '') + value),
      score: Math.abs(value) * (k === 'exposure' ? 60 : 1),
    });
  }
  return items
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.text);
}
