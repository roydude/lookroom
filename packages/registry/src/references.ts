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
      'Anchor dark wood, brighten white plates and define crisp crust edges without clipping reflections. Lift herbs with vibrance and keep red and orange food golden, never neon.',
    guardrails: { maxClarity: 12, maxDehaze: 12, maxFocusAmount: 28, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { exposure: 0.08, contrast: 14, blacks: -10, shadows: 6, highlights: -10, whites: 10 },
      color: { saturation: 0, vibrance: 14 },
      hsl: { orange: { s: -5, l: 3 }, red: { s: -3 }, yellow: { s: -8 } },
      detail: { texture: 10, clarity: 7, dehaze: 5, sharpening: 16 },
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
      'Give white walls a luminous finish with visible texture and crisp cup edges. Keep contact shadows grounded, neutralize yellow lamps and preserve warm cream and quiet pastels.',
    guardrails: { maxClarity: 12, maxDehaze: 12, maxFocusAmount: 26, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { exposure: 0.1, contrast: 10, shadows: 8, highlights: -10, whites: 10, blacks: -8 },
      color: { temperature: -4, tint: 2, saturation: 0, vibrance: 12 },
      hsl: { yellow: { s: -14 } },
      detail: { texture: 6, clarity: 5, dehaze: 5, sharpening: 12 },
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
      'full-body',
      'full body',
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
      'Clear overcast haze first. Anchor dark hair, brighten clean whites and define eyes and fabric with crisp contrast. Roll light off cheeks gently and lift muted colours with vibrance, keeping skin and pores natural.',
    guardrails: { maxClarity: 12, maxDehaze: 12, maxFocusAmount: 38, preferFocusMode: 'subject' },
    referenceRecipe: {
      light: { exposure: 0.08, contrast: 14, shadows: 6, highlights: -8, whites: 10, blacks: -10 },
      color: { temperature: 3, tint: 2, saturation: 0, vibrance: 16 },
      hsl: { orange: { l: 4, s: -4 }, green: { s: -6 } },
      detail: { texture: 8, clarity: 6, dehaze: 6, sharpening: 14 },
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
      'Cut grey haze with crisp architectural edges, deep street shadows and luminous pavement. Cool the shade and temper greens locally so faces stay warm and skies stay believable.',
    guardrails: { maxClarity: 12, maxDehaze: 14, maxFocusAmount: 30, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { contrast: 16, blacks: -12, shadows: 5, highlights: -8, whites: 12 },
      color: { saturation: 0, vibrance: 16 },
      hsl: { green: { s: -9 }, blue: { s: -5 } },
      colorGrading: { shadows: { hue: 205, sat: 4 } },
      detail: { texture: 9, clarity: 8, dehaze: 8, sharpening: 18 },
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
      'Anchor rocks and brighten surf without clipping foam. Cut haze for crisp ridgelines while retaining depth in distant hills. Lift muted water colours without neon cyan or halos.',
    guardrails: { maxClarity: 12, maxDehaze: 14, maxFocusAmount: 18, preferFocusMode: 'off' },
    referenceRecipe: {
      light: { contrast: 16, highlights: -12, blacks: -12, shadows: 5, whites: 12 },
      color: { saturation: 0, vibrance: 18 },
      hsl: { aqua: { s: -4 }, blue: { s: -6, l: 3 } },
      detail: { texture: 10, clarity: 8, dehaze: 8, sharpening: 18 },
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
      'Set deep espresso blacks and clean ceramic whites. Define wood grain and milk foam with crisp midtones, keeping amber timber warm without yellowing the cup.',
    guardrails: { maxClarity: 12, maxDehaze: 12, maxFocusAmount: 28, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { contrast: 12, blacks: -10, shadows: 6, highlights: -10, whites: 10 },
      color: { temperature: 3, saturation: 0, vibrance: 12 },
      hsl: { yellow: { s: -9 } },
      detail: { texture: 8, clarity: 6, dehaze: 5, sharpening: 14 },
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
      'Anchor unlit streets and keep luminous sign lettering sharp. Protect bright channels from clipping, separate cool shade from amber windows and avoid amplifying shadow noise.',
    guardrails: { maxClarity: 12, maxDehaze: 12, maxFocusAmount: 30, preferFocusMode: 'depth' },
    referenceRecipe: {
      light: { highlights: -22, whites: 6, shadows: 3, blacks: -8, contrast: 10 },
      color: { saturation: 0, vibrance: 8 },
      colorGrading: { shadows: { hue: 210, sat: 6 }, highlights: { hue: 38, sat: 4 } },
      detail: { texture: 4, clarity: 4, dehaze: 4, sharpening: 10 },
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
      'Clear dull haze with crisp midtone contrast, anchored blacks and bright neutral whites. Define fine edges and lift muted colours with vibrance while preserving materials and specular detail.',
    guardrails: { maxClarity: 12, maxDehaze: 12, maxFocusAmount: 30, preferFocusMode: 'off' },
    referenceRecipe: {
      light: { contrast: 12, shadows: 5, highlights: -8, blacks: -8, whites: 10 },
      color: { saturation: 0, vibrance: 12 },
      detail: { texture: 8, clarity: 6, dehaze: 5, sharpening: 14 },
    },
  },
];

export function isWideShot(prompt: string) {
  return /전신|광각|환경 인물|full[ -]body|wide[ -]shot|environmental/i.test(prompt);
}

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
    .map(({ ref }) =>
      ref.id === 'kodak-portra-portrait' && isWideShot(text)
        ? { ...ref, guardrails: { ...ref.guardrails, maxFocusAmount: 30 } }
        : ref,
    );
}
