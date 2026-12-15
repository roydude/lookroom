import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { decodeImageFile } from '@lookroom/engine';
import type { SubjectOptions } from './contract.js';
import { atomic } from './workspace.js';

const run = promisify(execFile);

// Embed the source in the CLI so tsc builds and published packages need no extra resources.
const source = String.raw`
import Foundation
import Vision
import CoreImage

func option(_ name: String) -> String? {
    let args = CommandLine.arguments
    guard let i = args.firstIndex(of: name), i+1 < args.count else { return nil }
    return args[i+1]
}

guard let input = option("--input"), let output = option("--output") else { exit(2) }
let x = Double(option("--x") ?? "") ?? 0.5
let y = Double(option("--y") ?? "") ?? 0.5
let kind = option("--kind") ?? "auto"
let handler = VNImageRequestHandler(url: URL(fileURLWithPath: input), orientation: .up)

// Vision's label buffer is stored in image scanline order (top left origin).
func sample(_ buffer: CVPixelBuffer) -> Int {
    guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_OneComponent8,
          CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess else { return 0 }
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let raw = CVPixelBufferGetBaseAddress(buffer) else { return 0 }
    let w = CVPixelBufferGetWidth(buffer), h = CVPixelBufferGetHeight(buffer)
    let col = min(w-1, max(0, Int(x * Double(w))))
    let row = min(h-1, max(0, Int(y * Double(h))))
    return Int(raw.load(fromByteOffset: row * CVPixelBufferGetBytesPerRow(buffer) + col, as: UInt8.self))
}

func person() throws -> CVPixelBuffer? {
    let request = VNGeneratePersonSegmentationRequest()
    request.qualityLevel = .accurate
    request.outputPixelFormat = kCVPixelFormatType_OneComponent8
    try handler.perform([request])
    return request.results?.first?.pixelBuffer
}

func matte() throws -> CVPixelBuffer? {
    let request = VNGenerateForegroundInstanceMaskRequest()
    try? handler.perform([request])
    let observation = request.results?.first
    let label = observation.map { sample($0.instanceMask) } ?? 0
    if kind == "person" || label == 0 {
        if let people = try? person(), sample(people) > 0 {
            // Person segmentation covers everyone. Keep an explicit instance selection
            // when several foreground objects (e.g. a group portrait) are present.
            if label == 0 || (observation?.allInstances.count ?? 0) < 2 { return people }
        }
    }
    guard let result = observation, !result.allInstances.isEmpty else { return nil }
    let ids = label == 0 ? result.allInstances : IndexSet(integer: label)
    return try result.generateScaledMaskForImage(forInstances: ids, from: handler)
}

guard let mask = try matte() else { exit(3) }
let context = CIContext(options: [.workingColorSpace: NSNull()])
try context.writePNGRepresentation(of: CIImage(cvPixelBuffer: mask), to: URL(fileURLWithPath: output),
    format: .L8, colorSpace: CGColorSpaceCreateDeviceGray())
`;

async function compile() {
  if (process.platform !== 'darwin' || parseInt(release(), 10) < 23) return;
  // Never execute binaries supplied by a photo workspace or a shared writable directory.
  const uid = process.getuid!();
  const dir = join(tmpdir(), 'lookroom-vision-' + uid);
  await mkdir(dir, { mode: 0o700, recursive: true });
  const stat = await lstat(dir);
  if (!stat.isDirectory() || stat.uid !== uid || stat.mode & 0o077) return;
  const binary = join(
    dir,
    'helper-' + process.arch + '-' + createHash('sha256').update(source).digest('hex').slice(0, 16),
  );
  if ((await lstat(binary).catch(() => undefined))?.isFile()) return binary;
  const tmp = join(dir, randomUUID());
  try {
    await writeFile(tmp + '.swift', source);
    await run('/usr/bin/swiftc', ['-O', tmp + '.swift', '-o', tmp], { timeout: 90_000 });
    await rename(tmp, binary);
    return binary;
  } finally {
    await Promise.all([tmp, tmp + '.swift'].map((file) => rm(file, { force: true })));
  }
}

let compiled: Promise<string | undefined> | undefined;
function helper() {
  return (compiled ??= compile().catch(() => undefined));
}

export async function hasNativeAppleVision() {
  return !!(await helper());
}

// Normalize orientation exactly once. Fall back to the engine's HEIC decoder
// when the installed libvips doesn't have HEVC.
export async function normalizedPhoto(path: string, size: number, format: 'png' | 'jpeg') {
  const encode = (image: sharp.Sharp) => {
    image.resize(size, size, { fit: 'inside', withoutEnlargement: true });
    return format === 'png' ? image.png({ compressionLevel: 1 }).toBuffer() : image.jpeg().toBuffer();
  };
  try {
    return await encode(sharp(path).rotate());
  } catch {
    const { data, width, height } = await decodeImageFile(path);
    return encode(sharp(data, { raw: { width, height, channels: 4 } }));
  }
}

export async function extractAppleVisionMask(photoPath: string, outPath: string, opts: SubjectOptions = {}) {
  const binary = await helper();
  if (!binary) throw Error('Apple Vision unavailable');
  const [x, y] = opts.center ?? [0.5, 0.5];
  if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) throw Error('Invalid focus center');
  const dir = await mkdtemp(join(tmpdir(), 'lookroom-matte-'));
  const input = join(dir, 'input.png'),
    output = join(dir, 'mask.png');
  try {
    const png = await normalizedPhoto(photoPath, 4096, 'png');
    await writeFile(input, png);
    await run(
      binary,
      [
        '--input',
        input,
        '--output',
        output,
        '--x',
        String(x),
        '--y',
        String(y),
        '--kind',
        opts.kind ?? 'auto',
      ],
      {
        timeout: 30_000,
      },
    );
    const { width, height } = await sharp(png).metadata();
    // Person segmentation may return a lower resolution buffer than the request.
    const matte = sharp(await readFile(output))
      .resize(width, height, { fit: 'fill' })
      .toColourspace('b-w');
    const data = await matte.raw().toBuffer();
    if (!data.some((v) => v > 0) || !data.some((v) => v < 255)) throw Error('No foreground found');
    const result = await sharp(data, { raw: { width, height, channels: 1 } })
      .toColourspace('b-w')
      .png()
      .toBuffer();
    await atomic(outPath, result);
    return { width, height };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
