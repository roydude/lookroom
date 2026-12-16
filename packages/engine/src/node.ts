import { crc32, deflateSync } from 'node:zlib';
import sharp from 'sharp';
import exifr from 'exifr';
import { readFile, realpath, stat } from 'node:fs/promises';
import { parse, resolve, join } from 'node:path';
import {
  clamp,
  createDefaultRecipe,
  mergeRecipe,
  summarizeRecipeChips,
  type Recipe,
  type RecipePatch,
  type CubeLut,
} from '@lookroom/core';
import { renderRgba8, type PipelineOptions, type SubjectMask } from './pipeline.js';

// libheif returns untagged pixels. Reattach the original ICC profile in a
// lossless PNG container so libvips can convert wide-gamut HEIC to sRGB.
async function convertHeicProfile(pixels: Buffer, width: number, height: number, profile: Buffer) {
  const png = await sharp(pixels, { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 0 })
    .toBuffer();
  const payload = Buffer.concat([Buffer.from('iCCPsource\0\0'), deflateSync(profile)]);
  const chunk = Buffer.alloc(payload.length + 8);
  chunk.writeUInt32BE(payload.length - 4);
  payload.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(payload), payload.length + 4);
  const tagged = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
  return sharp(tagged).toColourspace('srgb').ensureAlpha().raw().toBuffer();
}
export async function decodeImageFile(inputPath: string) {
  const input = await readFile(inputPath);
  const metadata = await sharp(input)
    .metadata()
    .catch(() => undefined);
  const exif: Record<string, unknown> | undefined = await exifr.parse(input).catch(() => undefined);
  try {
    const { data, info } = await sharp(input)
      .autoOrient()
      .toColourspace('srgb')
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height, exif, metadata };
  } catch (error) {
    // Prebuilt libvips often has AV1 but no HEVC. libheif applies HEIF item transforms.
    if (!['heic', 'heix', 'mif1', 'hevc', 'hevx'].includes(input.toString('ascii', 8, 12))) throw error;
    const decode = (await import('heic-decode')).default;
    const { data, width, height } = await decode({ buffer: input });
    const pixels = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const srgb = metadata?.icc ? await convertHeicProfile(pixels, width, height, metadata.icc) : pixels;
    return { data: srgb, width, height, exif, metadata };
  }
}
type Pixels = ReturnType<typeof renderRgba8>;
const raw = (p: Pixels) =>
  sharp(Buffer.from(p.data.buffer), { raw: { width: p.width, height: p.height, channels: 4 } });
export type ExportOptions = PipelineOptions &
  NonNullable<RecipePatch['export']> & { outPath?: string; thumbnailPath?: string };
async function protectInput(input: string, ...paths: string[]) {
  const seen = new Set<string>();
  for (const path of [input, ...paths]) {
    const file = await stat(path).catch(() => null);
    const key = file
      ? file.dev + ':' + file.ino
      : join(await realpath(parse(resolve(path)).dir), parse(path).base);
    if (seen.has(key)) throw new Error('Input and output paths must be distinct');
    seen.add(key);
  }
}
export async function renderImageFile(inputPath: string, recipe: Recipe, options: ExportOptions = {}) {
  const { outPath, thumbnailPath, lut, subjectMask, depthMap, ...overrides } = options;
  const config = mergeRecipe(recipe, { export: overrides }).export;
  const { target, thumbnail, format } = config;
  const source = parse(inputPath),
    ext = format === 'jpeg' ? 'jpg' : format;
  const output = outPath ?? join(source.dir, source.name + '-lookroom.' + ext);
  const thumb = thumbnail.enabled
    ? (thumbnailPath ?? join(parse(output).dir, parse(output).name + '-thumb.' + ext))
    : undefined;
  await protectInput(inputPath, output, ...(thumb ? [thumb] : []));
  const input = await decodeImageFile(inputPath);
  const pixels = renderRgba8(input.data, input.width, input.height, recipe, { lut, subjectMask, depthMap });
  const quality = target === 'naver-blog' ? clamp(config.quality, 88, 92) : config.quality;
  const encode = (image: sharp.Sharp) => {
    if (!config.stripGps && input.metadata?.exif) {
      // raw() removes metadata. Restore selected fields only when explicitly requested.
      const tags: Record<string, string> = {};
      for (const k of ['Make', 'Model', 'Artist', 'Copyright'])
        if (input.exif?.[k]) tags[k] = String(input.exif[k]);
      const latitude = input.exif?.latitude,
        longitude = input.exif?.longitude;
      const dms = (degrees: number) => {
        const d = Math.abs(degrees),
          m = (d % 1) * 60;
        return Math.floor(d) + '/1 ' + Math.floor(m) + '/1 ' + Math.round((m % 1) * 6000000) + '/100000';
      };
      if (typeof latitude === 'number' && typeof longitude === 'number') {
        image.withExif({
          IFD0: tags,
          IFD3: {
            GPSLatitudeRef: latitude < 0 ? 'S' : 'N',
            GPSLatitude: dms(latitude),
            GPSLongitudeRef: longitude < 0 ? 'W' : 'E',
            GPSLongitude: dms(longitude),
          },
        });
      } else image.withExif({ IFD0: tags });
    }
    // Passing quality to sharp's PNG encoder enables palette quantization.
    const srgb = image.withIccProfile('srgb');
    return format === 'png' ? srgb.png() : srgb.toFormat(format, { quality });
  };
  const image = raw(pixels);
  if (target !== 'original') {
    const width = target === 'instagram' ? 1080 : config.maxWidth;
    if (target === 'naver-blog' && width !== 966 && width !== 1200)
      throw new Error('Naver width must be 966 or 1200');
    image.resize({ width, withoutEnlargement: true });
  }
  const info = await encode(image).toFile(output);
  if (thumb) {
    const height = thumbnail.aspect === '1:1' ? thumbnail.size : Math.round((thumbnail.size * 2) / 3);
    await encode(raw(pixels).resize(thumbnail.size, height, { fit: 'cover', position: 'centre' })).toFile(
      thumb,
    );
  }
  return { outPath: output, thumbnailPath: thumb, width: info.width, height: info.height, size: info.size };
}
const escapeXml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export interface SheetOptions {
  tileWidth?: number;
  tileHeight?: number;
  columns?: number;
  locale?: 'ko' | 'en';
  luts?: Record<string, CubeLut>;
  subjectMask?: SubjectMask;
  depthMap?: SubjectMask;
  subjectMasks?: Record<string, SubjectMask>;
}
export async function renderCompareSheet(
  inputPath: string,
  variants: Recipe[],
  outPath: string,
  options: SheetOptions = {},
) {
  if (variants.length < 3 || variants.length > 6) throw new RangeError('Expected 3 to 6 variants');
  await protectInput(inputPath, outPath);
  const {
    tileWidth: w = 540,
    tileHeight: h = 360,
    columns = variants.length === 3 ? 2 : 3,
    locale = 'ko',
  } = options;
  if (![w, h, columns].every((v) => Number.isInteger(v) && v > 0))
    throw new RangeError('Invalid grid dimensions');
  const width = columns * w,
    height = Math.ceil((variants.length + 1) / columns) * (h + 88);
  const decoded = await decodeImageFile(inputPath);
  const { data, info } = await sharp(decoded.data, {
    raw: { width: decoded.width, height: decoded.height, channels: 4 },
  })
    .resize(2 * w, 2 * h, { fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const layers: sharp.OverlayOptions[] = [];
  for (const [i, r] of [createDefaultRecipe(), ...variants].entries()) {
    const left = (i % columns) * w,
      top = Math.floor(i / columns) * (h + 88);
    const ref = r.effects.focus?.maskRef;
    const p = renderRgba8(data, info.width, info.height, r, {
      lut: options.luts?.[r.lut.src ?? r.id],
      depthMap: options.subjectMasks?.[r.effects.focus?.depthRef ?? ''] ?? options.depthMap,
      subjectMask: (ref ? options.subjectMasks?.[ref] : undefined) ?? options.subjectMask,
    });
    const photo = await raw(p)
      .resize(w - 8, h, { fit: 'contain', background: '#17191e' })
      .png()
      .toBuffer();
    const title = locale === 'en' ? (i ? (r.nameEn ?? r.name) : 'Original') : r.name;
    const chips = summarizeRecipeChips(r, locale).slice(0, 4);
    const textWidth = (text: string, size: number) =>
      Array.from(text).reduce((sum, c) => sum + (c.charCodeAt(0) > 127 ? 0.98 : 0.58), 0) * size;
    const titleSize = Math.min(22, (w - 28) / Math.max(1, textWidth(title, 1)));
    const titleSvg = `<text x="14" y="32" font-size="${titleSize}" font-weight="700" fill="#ffffff">${escapeXml(title)}</text>`;
    const chipSize = 13;
    let cx = 14;
    const chipSvg = chips
      .map((chip) => {
        const m = chip.match(/^(.+?)\s+([+-]?\d+(?:\.\d+)?%?)$/);
        const padX = 8,
          gap = 6;
        const inner = m
          ? `<tspan fill="#a8b3c7" font-weight="400">${escapeXml(m[1])}</tspan><tspan dx="4" fill="#f3f6fc" font-weight="700">${escapeXml(m[2])}</tspan>`
          : `<tspan fill="#d9e0ef" font-weight="500">${escapeXml(chip)}</tspan>`;
        const cw = Math.ceil(textWidth(chip, chipSize) + padX * 2 + (m ? 4 : 0));
        if (cx + cw > w - 12) return '';
        const x = cx;
        cx += cw + gap;
        return `<rect x="${x}" y="44" width="${cw}" height="24" rx="6" fill="#252932" stroke="#353b48" stroke-width="1"/><text x="${x + padX}" y="60" font-size="${chipSize}">${inner}</text>`;
      })
      .join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="88" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, sans-serif">${titleSvg}${chipSvg}</svg>`;
    layers.push({ input: photo, left: left + 4, top }, { input: Buffer.from(svg), left, top: top + h });
  }
  const result = await sharp({ create: { width, height, channels: 3, background: '#17191e' } })
    .composite(layers)
    .png()
    .toFile(outPath);
  return { outPath, width: result.width, height: result.height };
}
