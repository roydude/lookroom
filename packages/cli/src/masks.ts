import { lstat, readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import sharp from 'sharp';
import type { SubjectMask } from '@lookroom/engine';
import type { Recipe } from '@lookroom/core';
import type { Photo, SubjectOptions, NativeMask } from './contract.js';
import { recipeForPhoto } from './contract.js';
import { extractAppleVisionMask, hasNativeAppleVision } from './vision.js';
import { atomic, folder } from './workspace.js';

export const maskByteLimit = 8 * 1024 * 1024;

async function maskPath(root: string, id: string) {
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id))
    throw Error('Invalid mask reference');
  const directory = join(folder(root), 'masks');
  const stat = await lstat(directory).catch(missing);
  if (stat && !stat.isDirectory()) throw Error('Invalid mask directory');
  return join(directory, id + '.png');
}

function missing(error: NodeJS.ErrnoException) {
  if (error.code !== 'ENOENT') throw error;
  return undefined;
}

export async function readMaskPng(root: string, maskRef: string) {
  // Older Studio versions saved subject-<id> as just <id>.
  const refs = maskRef.startsWith('subject-') ? [maskRef, maskRef.slice(8)] : [maskRef];
  for (const id of refs) {
    const file = await maskPath(root, id);
    const stat = await lstat(file).catch(missing);
    if (!stat) continue;
    if (!stat.isFile() || stat.size > maskByteLimit) throw Error('Invalid mask file');
    return readFile(file);
  }
}

async function decodeMask(png: Buffer): Promise<SubjectMask> {
  const image = sharp(png, { limitInputPixels: 4096 ** 2, failOn: 'warning' });
  const metadata = await image.metadata();
  if (metadata.format !== 'png' || (metadata.pages ?? 1) > 1) throw Error('Expected a PNG mask');
  const { data, info } = await image
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const mask = new Uint8Array(info.width * info.height);
  for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
    if (data[j] !== data[j + 1] || data[j] !== data[j + 2] || data[j + 3] !== 255)
      throw Error('Expected an opaque grayscale mask');
    mask[i] = data[j];
  }
  return { data: mask, width: info.width, height: info.height };
}

export async function writeMaskPng(root: string, maskRef: string, png: Buffer) {
  await decodeMask(png);
  await atomic(await maskPath(root, maskRef), png);
}

export async function focusMapsFor(root: string, recipe: Recipe, photo?: Photo) {
  if (!photo) return {};
  const { mode, maskRef, center, depthRef } = recipeForPhoto(recipe, photo.id).effects.focus;
  if ((mode !== 'subject' && mode !== 'depth') || !maskRef) return {};
  let png = await readMaskPng(root, maskRef);
  // A synced look may reach batch export before that photo has been selected.
  // Never reinterpret an unavailable depth pack as an instance matte.
  if (!png && mode === 'subject' && !maskRef.startsWith('depth-') && (await hasNativeAppleVision())) {
    const native = await nativeMaskFor(root, photo, { center }).catch(() => undefined);
    if (native) png = await readMaskPng(root, native.maskRef);
  }
  const secondary = depthRef ?? (maskRef.startsWith('vision-') ? 'depth-' + photo.id : null);
  const depth = secondary && (await readMaskPng(root, secondary));
  return {
    subjectMask: png ? await decodeMask(png) : undefined,
    depthMap: depth ? await decodeMask(depth) : undefined,
  };
}

export async function nativeMaskFor(
  root: string,
  photo: Photo,
  options: SubjectOptions,
): Promise<NativeMask> {
  const { size, mtimeMs } = await stat(photo.path);
  const { center = [0.5, 0.5], kind = 'auto' } = options;
  const hash = createHash('sha256')
    .update(JSON.stringify([size, mtimeMs, center, kind]))
    .digest('hex')
    .slice(0, 20);
  const maskRef = 'vision-' + photo.id + '-' + hash;
  const cached = await readMaskPng(root, maskRef);
  const { width, height } = cached
    ? await sharp(cached).metadata()
    : await extractAppleVisionMask(photo.path, await maskPath(root, maskRef), options);
  return { maskRef, engine: 'apple-vision', width, height };
}
