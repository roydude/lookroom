import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { createDefaultRecipe, mergeRecipe } from '@lookroom/core';
import { decodeImageFile, renderImageFile, renderCompareSheet } from '@lookroom/engine';
import { fixture } from './fixtures.js';
let dir: string, input: string;
const base = createDefaultRecipe();
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lookroom-test-'));
  input = join(dir, 'source.jpg');
  await sharp({ create: { width: 1320, height: 860, channels: 3, background: '#e8bc81' } })
    .withExif({
      IFD0: { Make: 'Lookroom' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '37/1 30/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '126/1 45/1 0/1',
      },
    })
    .jpeg()
    .toFile(input);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
it('exports both Naver widths with embedded sRGB, no sensitive EXIF and a centered thumbnail', async () => {
  const source = await decodeImageFile(input);
  expect(source.exif?.latitude).toBeCloseTo(37.5);
  for (const maxWidth of [966, 1200]) {
    const result = await renderImageFile(input, base, {
      outPath: join(dir, maxWidth + '.jpg'),
      maxWidth,
      thumbnail: { enabled: true },
    });
    const image = await sharp(result.outPath).metadata();
    expect(image).toMatchObject({ width: maxWidth, format: 'jpeg', space: 'srgb', hasProfile: true });
    expect(image.exif).toBeUndefined();
    expect(await sharp(result.thumbnailPath).metadata()).toMatchObject({
      width: 1200,
      height: 1200,
      hasProfile: true,
    });
  }
  await expect(renderImageFile(input, base, { outPath: input })).rejects.toThrow('distinct');
});
it('respects original and Instagram sizes and 3:2 thumbnail', async () => {
  const photo = await renderImageFile(input, base, { target: 'original', format: 'png' });
  expect(photo.width).toBe(1320);
  const ig = await renderImageFile(input, base, {
    target: 'instagram',
    thumbnail: { enabled: true, size: 600, aspect: '3:2' },
  });
  expect(ig.width).toBe(1080);
  expect(await sharp(ig.thumbnailPath).metadata()).toMatchObject({ width: 600, height: 400 });
});
it('preserves exact skin tones without a palette on identity PNG export', async () => {
  const path = join(dir, 'skin.png');
  // 1,024 distinct rosy shades cannot fit in a 256-colour palette.
  const size = 32;
  const skin = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      skin.set([214 + x, 143 + y, 134 + y], (y * size + x) * 3);
  await sharp(skin, { raw: { width: size, height: size, channels: 3 } }).png().toFile(path);
  const { outPath, thumbnailPath } = await renderImageFile(path, base, {
    target: 'original',
    format: 'png',
    quality: 90,
    thumbnail: { enabled: true, size, aspect: '1:1' },
  });
  for (const file of [outPath, thumbnailPath]) {
    const png = sharp(file);
    const metadata = await png.metadata();
    expect(metadata).toMatchObject({ format: 'png', space: 'srgb', hasProfile: true, isPalette: false });
    expect(metadata).not.toHaveProperty('paletteBitDepth');
    expect((await png.removeAlpha().raw().toBuffer()).equals(skin)).toBe(true);
  }
});
it('honors EXIF rotation and decodes supported formats', async () => {
  const { data, width, height } = fixture('landscape');
  for (const format of ['jpeg', 'webp', 'png', 'avif'] as const) {
    const path = join(dir, 'test.' + format);
    await sharp(data, { raw: { width, height, channels: 4 } })
      .withMetadata({ orientation: 6 })
      .toFormat(format)
      .toFile(path);
    const decoded = await decodeImageFile(path);
    expect(decoded.data.length).toBe(width * height * 4);
    if (format === 'jpeg') expect([decoded.width, decoded.height]).toEqual([height, width]);
  }
});
it('renders an original + three named variants with label pixels', async () => {
  const out = join(dir, 'sheet.png');
  const variants = [-1, 0.25, 0.6].map((exposure) =>
    mergeRecipe(base, { light: { exposure }, name: '빛 & <밝기>' }),
  );
  await renderCompareSheet(input, variants, out, { tileWidth: 360, tileHeight: 220 });
  expect(await sharp(out).metadata()).toMatchObject({ format: 'png', width: 720, height: 616 });
  const pixels = await sharp(out).extract({ left: 360, top: 220, width: 360, height: 88 }).raw().toBuffer();
  expect(pixels.some((v) => v > 200)).toBe(true);
});
it('retains location only after explicit opt-in', async () => {
  const file = await renderImageFile(input, base, { stripGps: false, outPath: join(dir, 'keep.jpg') });
  const decoded = await decodeImageFile(file.outPath);
  expect(decoded.exif?.latitude).toBeCloseTo(37.5);
  expect(decoded.exif?.Make).toBe('Lookroom');
});

it.runIf(process.platform === 'darwin')('converts a Display P3 HEIC fixture back to sRGB', async () => {
  const png = join(dir, 'swatch.png'),
    heic = join(dir, 'swatch.heic');
  await sharp({ create: { width: 128, height: 96, channels: 3, background: '#ffbb77' } })
    .png()
    .toFile(png);
  execFileSync('/usr/bin/sips', [
    '-m',
    '/System/Library/ColorSync/Profiles/Display P3.icc',
    '-s',
    'format',
    'heic',
    png,
    '--out',
    heic,
  ]);
  const result = await decodeImageFile(heic);
  expect(result.metadata?.hasProfile).toBe(true);
  expect(result.width).toBe(128);
  for (const [k, expected] of [255, 187, 119].entries())
    expect(Math.abs(result.data[k] - expected)).toBeLessThanOrEqual(4);
});
