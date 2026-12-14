import { clamp, type RecipePatch } from './recipe.js';
export function assertDimensions(length: number, w: number, h: number) {
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || length !== w * h * 4)
    throw new RangeError('Invalid RGBA dimensions');
}
// Luminance is encoded Rec.709 luma in [0,1]. Distributions and clipping are percentages.
export function analyzeRgbaBuffer(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  exif?: Record<string, unknown>,
) {
  assertDimensions(rgba.length, width, height);
  const bins = (): number[] => Array(256).fill(0);
  const histograms = { red: bins(), green: bins(), blue: bins() };
  const zones = [0, 0, 0, 0, 0],
    sat = [0, 0, 0];
  let n = 0,
    sum = 0,
    bright = 0,
    dark = 0,
    low = 1,
    high = 0,
    warm = 0,
    green = 0,
    yellow = 0,
    totalS = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i + 3]) continue;
    const r = rgba[i],
      g = rgba[i + 1],
      b = rgba[i + 2],
      y = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const max = Math.max(r, g, b),
      s = max ? (max - Math.min(r, g, b)) / max : 0;
    histograms.red[r]++;
    histograms.green[g]++;
    histograms.blue[b]++;
    n++;
    sum += y;
    low = Math.min(y, low);
    high = Math.max(y, high);
    zones[y < 0.1 ? 0 : y < 0.35 ? 1 : y < 0.7 ? 2 : y < 0.9 ? 3 : 4]++;
    sat[s < 0.2 ? 0 : s < 0.6 ? 1 : 2]++;
    totalS += s;
    if (y >= 0.98) bright++;
    if (y <= 0.02) dark++;
    warm += (r - b) / 255;
    green += (g - (r + b) / 2) / 255;
    yellow += (Math.min(r, g) - b) / 255;
  }
  if (!n) throw new Error('No visible pixels');
  const percent = (v: number) => (100 * v) / n;
  const [blacks, shadows, midtones, highlights, whites] = zones.map(percent);
  const [muted, moderate, vivid] = sat.map(percent);
  const meanLuminance = sum / n;
  const colorCast = {
    yellow: Math.max(0, percent(yellow)),
    blue: Math.max(0, -percent(warm)),
    green: Math.max(0, percent(green)),
    magenta: Math.max(0, -percent(green)),
    warmCool: percent(warm),
  };
  const sceneHint =
    meanLuminance < 0.23 && highlights + whites > 0
      ? 'night'
      : blacks + shadows > 25 && highlights + whites > 25
        ? 'backlit'
        : meanLuminance > 0.82
          ? 'overexposed'
          : meanLuminance < 0.3
            ? 'dark'
            : colorCast.yellow > 10
              ? 'warm-indoor'
              : muted > 80
                ? 'neutral-product'
                : 'general';
  const diagnosis: { ko: string; en: string }[] = [];
  const light: RecipePatch['light'] = {},
    color: RecipePatch['color'] = {};
  const starterDelta: RecipePatch = { light, color };
  if (sceneHint === 'night') {
    Object.assign(light, { highlights: -35, shadows: -10, contrast: 10 });
    diagnosis.push({
      ko: '간판은 밝고 주변은 어두워요. 그림자 노이즈가 드러나지 않게 밝은 부분을 낮춰보세요.',
      en: 'Bright signs stand out against deep shadows. Lower highlights and avoid lifting noise.',
    });
  } else if (sceneHint === 'backlit') {
    Object.assign(light, { shadows: 48, highlights: -32, contrast: -10 });
    diagnosis.push({
      ko: '명암 차이가 커요. 밝은 배경을 누르고 그림자를 열어보세요.',
      en: 'High contrast. Lift shadows and soften the bright background.',
    });
  } else if (sceneHint === 'dark' || sceneHint === 'overexposed') {
    const under = sceneHint === 'dark';
    light.exposure = clamp(Math.round(Math.log2(0.5 / Math.max(0.01, meanLuminance)) * 100) / 100, -1, 1);
    if (under) light.shadows = 28;
    else light.highlights = -38;
    diagnosis.push(
      under
        ? {
            ko: '전체가 어두워요. 노출과 그림자를 올려보세요.',
            en: 'Dark image. Raise exposure and shadows.',
          }
        : {
            ko: '전체가 밝아요. 노출과 하이라이트를 낮춰보세요.',
            en: 'Very bright image. Lower exposure and highlights.',
          },
    );
  } else if (sceneHint === 'neutral-product') {
    light.highlights = -10;
    light.shadows = 10;
    starterDelta.detail = { texture: 10, sharpening: 10 };
    diagnosis.push({
      ko: '무채색이 많아요. 반사를 줄이고 글자 윤곽을 살려보세요.',
      en: 'Mostly neutral tones. Soften reflections and sharpen lettering.',
    });
  }
  if (colorCast.yellow > 10) {
    color.temperature = -8;
    color.tint = 3;
    light.shadows ??= 25;
    light.highlights ??= -30;
    starterDelta.hsl = { yellow: { s: -30 }, orange: { s: 16 }, red: { s: 10 } };
    diagnosis.push({
      ko: '노란기가 강해요. 주황과 빨강은 살리고 노랑 채도만 낮춰보세요.',
      en: 'Yellow cast. Reduce yellow saturation while protecting oranges and reds.',
    });
  } else if (colorCast.blue > 10) {
    color.temperature = 8;
    diagnosis.push({ ko: '푸른기가 강해요. 색온도를 올려보세요.', en: 'Blue cast. Increase temperature.' });
  }
  if (Math.abs(percent(green)) > 12 && colorCast.yellow <= 10) {
    color.tint = green > 0 ? 8 : -8;
    diagnosis.push(
      green > 0
        ? { ko: '녹색이 강해요. 자홍색을 조금 더해보세요.', en: 'Green cast. Add a little magenta.' }
        : { ko: '자홍색이 강해요. 녹색을 조금 더해보세요.', en: 'Magenta cast. Add a little green.' },
    );
  }
  if (!diagnosis.length)
    diagnosis.push({
      ko: '큰 편향이 없어 기본 톤을 유지해도 좋아요.',
      en: 'No strong bias. Keep the base tones.',
    });
  return {
    width,
    height,
    exif,
    meanLuminance,
    tonalDistribution: { blacks, shadows, midtones, highlights, whites },
    histograms,
    clipping: { highlights: percent(bright), shadows: percent(dark) },
    colorCast,
    saturation: { mean: totalS / n, muted, moderate, vivid },
    dynamicRange: high - low,
    sceneHint,
    diagnosis,
    starterDelta,
  };
}
export type Analysis = ReturnType<typeof analyzeRgbaBuffer>;
