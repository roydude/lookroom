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
      light: { exposure: 0.2, contrast: -14, highlights: -32, shadows: 28, whites: 6 },
      color: { temperature: -5, tint: 3 },
      hsl: { yellow: { s: -34, l: 7 } },
      detail: { clarity: -4 },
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
      light: { exposure: 0.15, shadows: 32, highlights: -28 },
      color: { temperature: -6, tint: 3, vibrance: 18, saturation: -3 },
      hsl: { orange: { h: -6, s: 20, l: 12 }, red: { s: 14 }, yellow: { s: -30 } },
      detail: { texture: 10 },
    },
  ),
  preset(
    'film-kodak-portra',
    '따뜻한 코닥 포트라 필름',
    'Warm Kodak Portra 400',
    'film',
    '검정을 살짝 띄우고 중간톤에 따뜻한 빛과 고운 입자를 더해요.',
    'Lift blacks and add golden midtones with fine grain.',
    '필름 코닥 포트라 빵집 여행 빈티지',
    'film analog vintage bakery travel',
    '오후 햇살이 남은 일상 스냅',
    'Give everyday snapshots an afternoon glow',
    {
      light: { exposure: 0.15, highlights: -25 },
      color: { temperature: 5, tint: 3, saturation: -5 },
      curves: {
        luma: [
          [0, 0.018],
          [0.06, 0.085],
          [0.35, 0.35],
          [1, 0.96],
        ],
      },
      colorGrading: { midtones: { hue: 44, sat: 8 } },
      effects: { grain: { amount: 28, size: 30, seed: 400 } },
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
      light: { contrast: 12, shadows: 16, highlights: -22 },
      color: { temperature: -5 },
      hsl: { green: { h: -20, s: -30 }, blue: { h: -12, s: -16, l: 14 }, aqua: { s: 14 } },
      colorGrading: { shadows: { hue: 198, sat: 6 } },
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
      light: { highlights: -22, shadows: 17 },
      hsl: { red: { s: 22, l: 6 }, orange: { h: -7, s: 17 }, green: { s: 12 } },
      detail: { texture: 13, sharpening: 9 },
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
      light: { shadows: 15, blacks: -6 },
      color: { temperature: 8, tint: 4 },
      hsl: { orange: { l: 8, s: 12 }, yellow: { s: -15 } },
      colorGrading: { midtones: { hue: 36, sat: 9 } },
      effects: { vignette: { amount: -16 } },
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
      light: { exposure: 0.22, contrast: -17, highlights: -42, shadows: 24 },
      color: { vibrance: 16, saturation: -10, tint: 4 },
      detail: { clarity: -9 },
      hsl: { magenta: { l: 14 }, red: { l: 10 } },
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
      light: { shadows: 49, highlights: -34, contrast: -11 },
      color: { temperature: 5, tint: 2 },
      hsl: { orange: { l: 9, s: -4 } },
      detail: { texture: -5, clarity: -4 },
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
      light: { highlights: -35, shadows: -10, contrast: 10 },
      color: { vibrance: 15 },
      colorGrading: { shadows: { hue: 210, sat: 11 }, highlights: { hue: 38, sat: 8 } },
      detail: { dehaze: 8 },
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
      light: { highlights: -28, whites: 9 },
      color: { temperature: -4, vibrance: 14 },
      hsl: { aqua: { s: 24, l: 12 }, blue: { h: -24, s: 10 }, green: { s: -14 } },
      detail: { dehaze: 12, clarity: 6 },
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
      light: { contrast: 16, highlights: -17, blacks: -8 },
      color: { saturation: -17 },
      hsl: { green: { s: -27 }, blue: { s: -17, h: 10 } },
      colorGrading: { shadows: { hue: 205, sat: 8 } },
      effects: { grain: { amount: 19 } },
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
      light: { highlights: -10, shadows: 10, whites: 5 },
      detail: { texture: 10, sharpening: 10, clarity: 4 },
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
