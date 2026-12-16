import { createDefaultRecipe, mergeRecipe, type RecipePatch } from '@lookroom/core';
function preset(
  id: string,
  name: string,
  nameEn: string,
  category: string,
  summary: string,
  summaryEn: string,
  tags: string,
  tagsEn: string,
  intent: string,
  intentEn: string,
  patch: RecipePatch,
) {
  const recipe = mergeRecipe(createDefaultRecipe(), {
    ...patch,
    id,
    name,
    nameEn,
    summary,
    summaryEn,
    category,
    reference: { source: 'registry:presets/' + id, intent },
  });
  return {
    kind: 'preset' as const,
    id,
    name,
    nameEn,
    category,
    summary,
    summaryEn,
    tags: tags.split(' '),
    tagsEn: tagsEn.split(' '),
    intent,
    intentEn,
    recipe,
  };
}
export const presets = [
  preset(
    'cafe-clean-white',
    '깨끗한 화이트톤 카페',
    'Clean White Cafe',
    'cafe',
    '실내 조명의 노란기를 줄이고 테이블 그림자를 부드럽게 열어요.',
    'Neutralize yellow lamps and open table shadows.',
    '카페 화이트톤 실내 디저트 인테리어',
    'cafe white interior dessert',
    '흰 벽과 식기의 색을 맑게',
    'Keep walls and dishes neutral',
    {
      light: { exposure: 0.13, contrast: 3, highlights: -16, shadows: 14, whites: 5, blacks: -3 },
      color: { temperature: -4, tint: 2, saturation: -3 },
      hsl: { yellow: { s: -16, l: 4 } },
      detail: { clarity: -2 },
    },
  ),
  preset(
    'food-appetizing-warm',
    '식욕 돋우는 맛집 보정',
    'Appetizing Warm Foodie',
    'food',
    '흰 접시의 노란기를 덜고 구운 음식의 주황과 빨강을 살려요.',
    'Keep plates clean while bringing out toasted oranges and reds.',
    '음식 맛집 브런치 양식 푸디',
    'food restaurant brunch warm',
    '바삭한 표면과 따뜻한 속살을 강조',
    'Bring out crisp texture and warmth',
    {
      light: { exposure: 0.09, contrast: 14, shadows: 6, highlights: -10, blacks: -10, whites: 10 },
      color: { temperature: 1, tint: 2, vibrance: 14 },
      hsl: { orange: { h: 2, s: -5, l: 4 }, red: { s: -3 }, yellow: { s: -9 } },
      detail: { texture: 10, clarity: 7, dehaze: 5, sharpening: 16 },
    },
  ),
  preset(
    'film-kodak-portra',
    '따뜻한 코닥 포트라 필름',
    'Warm Kodak Portra 400',
    'film',
    '검정은 깊게 잡고 중간톤에 따뜻한 빛과 고운 입자를 더해요.',
    'Deepen blacks and add golden midtones with fine grain.',
    '필름 코닥 포트라 빵집 여행 빈티지',
    'film analog vintage bakery travel',
    '오후 햇살이 남은 일상 스냅',
    'Give everyday snapshots an afternoon glow',
    {
      light: { exposure: 0.08, highlights: -8, shadows: 6, contrast: 12, blacks: -10, whites: 10 },
      color: { temperature: 4, tint: 2, vibrance: 16 },
      detail: { texture: 8, clarity: 6, dehaze: 6, sharpening: 14 },
      curves: {
        luma: [
          [0, 0],
          [0.12, 0.12],
          [0.36, 0.353],
          [0.68, 0.695],
          [1, 1],
        ],
      },
      hsl: { orange: { l: 3, s: -3 }, green: { s: -9 } },
      colorGrading: { shadows: { hue: 210, sat: 3 }, midtones: { hue: 42, sat: 5 } },
      effects: { grain: { amount: 12, size: 26, seed: 400 } },
    },
  ),
  preset(
    'travel-fuji-fresh',
    '청량한 일본 후지 감성',
    'Fresh Fuji Travel',
    'travel',
    '초록을 차분하게 누르고 하늘에 맑은 청록을 더해요.',
    'Calm bright greens and cool the sky with cyan.',
    '여행 일본 후지 풍경 하늘 바다 청량',
    'travel japan sky landscape sea',
    '맑은 날의 공기와 거리 색을 보존',
    'Keep daylight street scenes airy',
    {
      light: { contrast: 14, shadows: 6, highlights: -8, blacks: -10, whites: 12 },
      color: { temperature: -3, vibrance: 18 },
      detail: { texture: 9, clarity: 7, dehaze: 8, sharpening: 16 },
      hsl: { green: { h: -7, s: -12 }, blue: { h: -5, s: -7, l: 5 }, aqua: { s: -4 } },
      colorGrading: { shadows: { hue: 202, sat: 4 } },
    },
  ),
  preset(
    'food-korean-vivid',
    '한식 붉은 요리 선명 톤',
    'Vivid Korean Cuisine',
    'food',
    '붉은 양념과 고명 색을 살리고 재료의 질감을 또렷하게 해요.',
    'Accentuate red sauces, green garnish and texture.',
    '한식 맛집 음식 김치 양념',
    'korean food kimchi spicy',
    '매콤한 요리의 윤기를 강조',
    'Show the gloss of spicy dishes',
    {
      light: { exposure: 0.06, contrast: 6, highlights: -15, shadows: 9, blacks: -3 },
      color: { vibrance: 5, saturation: -2 },
      hsl: { red: { s: 4, l: 3 }, orange: { s: -4 }, green: { s: 5 } },
      detail: { texture: 7, sharpening: 4 },
    },
  ),
  preset(
    'cafe-wood-cozy',
    '우드톤 감성 카페',
    'Cozy Wood Cafe',
    'cafe',
    '나뭇결에 호박빛을 더하고 가장자리를 은은하게 눌러요.',
    'Warm timber with amber tones and soften the edges.',
    '우드톤 카페 커피 실내',
    'coffee wood interior',
    '잔과 원목 테이블에 시선 집중',
    'Frame the cup against natural wood',
    {
      light: { contrast: 4, highlights: -14, shadows: 8, blacks: -4 },
      color: { temperature: 5, tint: 2, saturation: -4 },
      hsl: { orange: { l: 3, s: -3 }, yellow: { s: -9 } },
      colorGrading: { midtones: { hue: 36, sat: 5 } },
      effects: { vignette: { amount: -8 } },
    },
  ),
  preset(
    'dessert-pastel-soft',
    '부드러운 파스텔 디저트',
    'Soft Pastel Dessert',
    'dessert',
    '밝은 크림의 질감을 지키고 과일 색을 부드럽게 띄워요.',
    'Hold cream highlights and brighten pastel fruit.',
    '디저트 카페 케이크 파스텔',
    'dessert cake cafe pastry',
    '부드러운 크림과 과일의 대비',
    'Balance fruit against soft cream',
    {
      light: { exposure: 0.14, contrast: -4, highlights: -18, shadows: 12, whites: 3 },
      color: { vibrance: 4, saturation: -8, tint: 3 },
      detail: { clarity: -4 },
      hsl: { magenta: { l: 6 }, red: { l: 5 } },
    },
  ),
  preset(
    'portrait-backlit-airy',
    '역광 화사한 인물',
    'Airy Backlit Portrait',
    'portrait',
    '배경 빛을 누르고 얼굴의 어두운 부분을 열어요.',
    'Recover bright backgrounds and lift facial shadows.',
    '인물 역광 피부 햇살',
    'portrait backlight skin sun',
    '역광에서도 피부톤을 자연스럽게',
    'Preserve skin tone against the sun',
    {
      light: { exposure: 0.12, shadows: 16, highlights: -14, contrast: 12, blacks: -8, whites: 10 },
      color: { temperature: 3, tint: 2, vibrance: 14 },
      hsl: { orange: { l: 5, s: -4 }, red: { s: -3 } },
      detail: { texture: 6, clarity: 5, dehaze: 5, sharpening: 12 },
    },
  ),
  preset(
    'night-city-cinematic',
    '선명한 야경 시네마틱',
    'Cinematic City Night',
    'night',
    '간판의 번짐을 줄이고 차가운 암부와 따뜻한 불빛을 나눠요.',
    'Tame signs and contrast cool shadows with warm lights.',
    '야경 도시 네온 시네마틱',
    'city night neon cinema',
    '밤거리의 깊은 검정 유지',
    'Maintain deep blacks in city streets',
    {
      light: { highlights: -24, shadows: 5, contrast: 6, blacks: -3 },
      color: { saturation: -4, vibrance: 4 },
      colorGrading: { shadows: { hue: 210, sat: 7 }, highlights: { hue: 38, sat: 5 } },
      detail: { dehaze: 3 },
    },
  ),
  preset(
    'travel-jeju-ocean',
    '제주 에메랄드 바다',
    'Jeju Emerald Ocean',
    'travel',
    '얕은 바다의 청록을 살리고 수평선의 안개를 걷어내요.',
    'Boost shallow turquoise water and clear haze at the horizon.',
    '제주 바다 여행 풍경 에메랄드',
    'jeju sea ocean beach landscape',
    '해변 물빛과 흰 파도 구분',
    'Separate turquoise shallows from white surf',
    {
      light: { highlights: -17, whites: 5, contrast: 6, shadows: 6, blacks: -3 },
      color: { temperature: -2, vibrance: 4, saturation: -4 },
      hsl: { aqua: { s: 3, l: 4 }, blue: { h: -6, s: -6, l: 2 }, green: { s: -8 } },
      detail: { dehaze: 4, clarity: 3 },
    },
  ),
  preset(
    'film-classic-chrome',
    '후지 클래식 크롬 스냅',
    'Fuji Classic Chrome',
    'film',
    '채도를 낮추고 그림자에 푸른 기운을 얹어 거리를 차분하게 담아요.',
    'Mute street colors and cool the shadows.',
    '후지 필름 스냅 거리 여행',
    'film street travel analog',
    '다큐멘터리 느낌의 거리 스냅',
    'Create understated documentary tones',
    {
      light: { contrast: 9, highlights: -14, shadows: 5, blacks: -5 },
      color: { saturation: -11 },
      hsl: { green: { s: -13 }, blue: { s: -9, h: 4 } },
      colorGrading: { shadows: { hue: 205, sat: 5 } },
      effects: { grain: { amount: 11 } },
    },
  ),
  preset(
    'product-clean-review',
    '깔끔한 제품 리뷰',
    'Crisp Product Review',
    'product',
    '반사를 누르고 작은 글씨와 소재 표면을 선명하게 해요.',
    'Reduce reflections and sharpen small print and materials.',
    '제품 리뷰 상품 글씨 디테일',
    'product review text detail',
    '실물 색을 유지하며 라벨을 읽기 쉽게',
    'Keep colors faithful and labels readable',
    {
      light: { highlights: -12, shadows: 7, whites: 4, contrast: 3, blacks: -2 },
      detail: { texture: 6, sharpening: 6, clarity: 2 },
    },
  ),
];
export const luts = ['portra-warm', 'fuji-fresh', 'clean-cafe'].map((id, i) => {
  const { recipe, ...meta } = presets[[2, 3, 0][i]];
  return {
    ...meta,
    id,
    kind: 'lut' as const,
    src: 'luts/' + id + '.cube',
    url: new URL('../luts/' + id + '.cube', import.meta.url),
    name: meta.name + ' LUT',
    nameEn: meta.nameEn + ' LUT',
  };
});
export const catalog = [...presets, ...luts];
export type CatalogItem = (typeof catalog)[number];
export function getCatalogItem(id: string) {
  return catalog.find(
    (item) => item.id === id || (item.kind === 'lut' && (item.src === id || item.id + '.cube' === id)),
  );
}
export function searchCatalog({
  query = '',
  category,
  kind,
}: { query?: string; category?: string; kind?: CatalogItem['kind'] } = {}) {
  const tokens = query.normalize().toLowerCase().trim().split(/\s+/);
  return catalog.filter(
    ({ id, category: c, kind: k, name, nameEn, summary, summaryEn, tags, tagsEn, intent, intentEn }) => {
      const haystack = [id, c, k, name, nameEn, summary, summaryEn, ...tags, ...tagsEn, intent, intentEn]
        .join(' ')
        .normalize()
        .toLowerCase();
      return (
        (!category || category === c) && (!kind || kind === k) && tokens.every((t) => haystack.includes(t))
      );
    },
  );
}

export * from './references.js';
