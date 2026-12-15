import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import type { SubjectMask } from '@lookroom/engine';
import { atomic, folder } from './workspace.js';

export const maskByteLimit = 8 * 1024 * 1024;

async function maskPath(root: string, id: string) {
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id)) throw Error('Invalid photo ID');
  const directory = join(folder(root), 'masks');
  const stat = await lstat(directory).catch(missing);
  if (stat && !stat.isDirectory()) throw Error('Invalid mask directory');
  return join(directory, id + '.png');
}

function missing(error: NodeJS.ErrnoException) {
  if (error.code !== 'ENOENT') throw error;
  return undefined;
}

export async function readMaskPng(root: string, photoId: string) {
  // Use workspace IDs only. A recipe imported from another photo cannot select its mask.
  for (const id of [photoId, 'subject-' + photoId]) {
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

export async function writeMaskPng(root: string, photoId: string, png: Buffer) {
  await decodeMask(png);
  await atomic(await maskPath(root, photoId), png);
}

export async function subjectMaskFor(root: string, photoId?: string) {
  const png = photoId && (await readMaskPng(root, photoId));
  return png ? decodeMask(png) : undefined;
}
