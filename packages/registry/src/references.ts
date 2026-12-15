import type { Analysis, RecipePatch } from '@lookroom/core';

type Scene = 'food' | 'portrait' | 'landscape' | 'cafe' | 'travel' | 'night' | 'product';
export interface PhotographicReference {
  id: string;
  presetId: string;
  name: string;
  nameEn: string;
  scenes: Scene[];
  keywords: string[];
  tonalTarget: string;
  guardrails: {
    maxClarity: number;
    maxDehaze: number;
    maxFocusAmount: number;
    preferFocusMode: 'depth' | 'subject' | 'off';
  };
  referenceRecipe: RecipePatch;
}

export const references: PhotographicReference[] = [
  {
    id: 'editorial-bistro-food',
    presetId: 'food-appetizing-warm',
    name: '비스트로 음식 화보',
    nameEn: 'Editorial Bistro Food',
    scenes: ['food'],
    keywords: [
      '음식',
      '치킨',
      '요리',
      '맛집',
      '브런치',
      '접시',
      '푸드',
      '식욕',
      'food',
      'dish',
      'chicken',
      'restaurant',
      'brunch',
      'bistro',
    ],
    tonalTarget:
      'Anchor the wood blacks, soften plate reflections and keep crust golden brown. Separate herbs from warm food without pushing red or orange saturation.',
    guardrails: { maxClarity: 5, maxDehaze: 3, maxFocusAmount: 28, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { exposure: 0.08, contrast: 6, blacks: -4, shadows: 8, highlights: -16 },
      color: { saturation: -4, vibrance: 3 },
      hsl: { orange: { s: -5, l: 3 }, yellow: { s: -8 } },
      detail: { texture: 5 },
    },
  },
  {
    id: 'minimal-white-cafe',
    presetId: 'cafe-clean-white',
    name: '화이트 카페',
    nameEn: 'Minimal White Café',
    scenes: ['cafe', 'product'],
    keywords: ['카페', '화이트', '디저트', '케이크', 'cafe', 'café', 'white', 'dessert', 'pastry'],
    tonalTarget:
      'Retain contact shadows under cups and texture in white walls. Neutralize yellow light gently, keeping cream highlights warm and pastel colours quiet.',
    guardrails: { maxClarity: 3, maxDehaze: 2, maxFocusAmount: 22, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { exposure: 0.12, shadows: 12, highlights: -15, whites: 4, blacks: -3 },
      color: { temperature: -4, tint: 2 },
      hsl: { yellow: { s: -14 } },
    },
  },
  {
    id: 'kodak-portra-portrait',
    presetId: 'film-kodak-portra',
    name: '포트라 인물 사진',
    nameEn: 'Portra Portrait',
    scenes: ['portrait'],
    keywords: [
      '인물',
      '사람',
      '얼굴',
      '피부',
      '여자',
      '남자',
      '전신',
      '포트라',
      '코닥',
      '역광',
      'portrait',
      'face',
      'skin',
      'person',
      'people',
      'girlfriend',
      'friend',
      'boyfriend',
      'portra',
      'kodak',
      'selfie',
    ],
    tonalTarget:
      'Keep dark hair dimensional and roll sunlight gently off cheeks. Warm peach midtones against quiet greens, restrained orange saturation and intact pores.',
    guardrails: { maxClarity: 3, maxDehaze: 3, maxFocusAmount: 36, preferFocusMode: 'subject' },
    referenceRecipe: {
      light: { exposure: 0.1, shadows: 16, highlights: -20, blacks: -2 },
      color: { temperature: 3, tint: 2, saturation: -4 },
      hsl: { orange: { l: 4, s: -4 } },
      detail: { texture: -2 },
    },
  },
  {
    id: 'fuji-classic-street',
    presetId: 'film-classic-chrome',
    name: '후지 거리 스냅',
    nameEn: 'Fuji Classic Street',
    scenes: ['travel', 'landscape'],
    keywords: [
      '후지',
      '일본',
      '여행',
      '거리',
      '스냅',
      '필름',
      'fuji',
      'travel',
      'street',
      'chrome',
      'film',
      'station',
    ],
    tonalTarget:
      'Firm S curve with open architectural shade and soft pavement highlights. Cool shadows and muted greens frame warm faces. Avoid saturated blues.',
    guardrails: { maxClarity: 6, maxDehaze: 5, maxFocusAmount: 26, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { contrast: 8, blacks: -4, shadows: 7, highlights: -15 },
      color: { saturation: -8 },
      colorGrading: { shadows: { hue: 205, sat: 4 } },
    },
  },
  {
    id: 'coastal-editorial-landscape',
    presetId: 'travel-jeju-ocean',
    name: '해안 풍경 화보',
    nameEn: 'Coastal Editorial Landscape',
    scenes: ['landscape', 'travel'],
    keywords: [
      '풍경',
      '바다',
      '제주',
      '해변',
      '하늘',
      '산맥',
      '산등성이',
      '자연경관',
      '호수',
      'landscape',
      'coast',
      'sea',
      'seaside',
      'ocean',
      'mountain',
      'mountains',
      'sky',
      'lake',
      'beach',
      'scenery',
    ],
    tonalTarget:
      'Keep rocks deep, preserve atmospheric distance and roll off bright surf. Separate blue sky from water with small luminance changes. Restrain cyan and green.',
    guardrails: { maxClarity: 5, maxDehaze: 7, maxFocusAmount: 18, preferFocusMode: 'off' },
    referenceRecipe: {
      light: { contrast: 6, highlights: -18, blacks: -3, shadows: 6, whites: 4 },
      color: { saturation: -3 },
      hsl: { blue: { s: -6, l: 3 } },
      detail: { clarity: 3, dehaze: 4 },
    },
  },
  {
    id: 'warm-wood-coffee',
    presetId: 'cafe-wood-cozy',
    name: '원목 테이블과 커피',
    nameEn: 'Warm Wood Coffee',
    scenes: ['cafe', 'food'],
    keywords: ['원목', '커피', '우드', '라떼', 'coffee', 'timber', 'wood', 'latte', 'espresso'],
    tonalTarget:
      'Hold espresso blacks and milk foam detail. Balance amber timber with neutral ceramics, lowering yellow saturation under warm lamps.',
    guardrails: { maxClarity: 4, maxDehaze: 3, maxFocusAmount: 28, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { contrast: 5, blacks: -4, shadows: 7, highlights: -14 },
      color: { temperature: 4, saturation: -4 },
      hsl: { yellow: { s: -9 } },
    },
  },
  {
    id: 'night-cinematic-neon',
    presetId: 'night-city-cinematic',
    name: '야경과 네온사인',
    nameEn: 'Cinematic Night Neon',
    scenes: ['night'],
    keywords: ['야경', '네온', '밤거리', '야간', 'night', 'neon', 'nighttime', 'cinematic'],
    tonalTarget:
      'Keep unlit streets black and compress sign highlights. Contrast cool shade with amber windows. Avoid raising saturation in coloured lights.',
    guardrails: { maxClarity: 4, maxDehaze: 4, maxFocusAmount: 30, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { highlights: -24, shadows: 4, blacks: -3, contrast: 5 },
      color: { saturation: -5 },
      colorGrading: { shadows: { hue: 210, sat: 6 }, highlights: { hue: 38, sat: 4 } },
    },
  },
  {
    id: 'clean-natural-polish',
    presetId: 'product-clean-review',
    name: '자연스러운 기본 보정',
    nameEn: 'Clean Natural Polish',
    scenes: ['product'],
    keywords: [
      '자연스럽',
      '기본',
      '깔끔',
      '제품',
      '상품',
      '리뷰',
      'clean',
      'natural',
      'polish',
      'product',
      'review',
    ],
    tonalTarget:
      'Preserve true blacks and neutral whites. Ease specular peaks while keeping midtone separation and faithful material colours. Leave saturation close to the original.',
    guardrails: { maxClarity: 5, maxDehaze: 4, maxFocusAmount: 26, preferFocusMode: 'off' },
    referenceRecipe: {
      light: { contrast: 4, shadows: 6, highlights: -10, blacks: -2, whites: 3 },
      detail: { texture: 3 },
    },
  },
];

export function matchReferences(prompt: string, analysis?: Analysis, limit = 2) {
  const text = prompt.normalize('NFKC').toLowerCase();
  const words = new Set(text.match(/[a-z]+/g));
  const hint = analysis?.sceneHint;
  const scene =
    hint === 'warm-indoor'
      ? 'cafe'
      : hint === 'neutral-product'
        ? 'product'
        : hint === 'backlit'
          ? 'portrait'
          : hint;
  const styleWords = new Set(['자연스럽', '깔끔', 'natural', 'clean', 'polish', '기본']);
  const ranked = references.map((ref) => {
    let score = ref.id === 'clean-natural-polish' ? 1 : ref.id === 'fuji-classic-street' ? 0.5 : 0;
    if (scene && ref.scenes[0] === scene) score += 3;
    for (const key of ref.keywords) {
      if (/^[a-z]+$/.test(key) ? words.has(key) : text.includes(key)) score += styleWords.has(key) ? 2 : 8;
    }
    return { ref, score };
  });
  return ranked
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, limit))
    .map(({ ref }) => ref);
}
