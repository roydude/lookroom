import type { SubjectMask } from '@lookroom/engine/browser';

export async function decodeSubjectMask(blob: Blob): Promise<SubjectMask> {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const { width, height } = bitmap;
  const ctx = new OffscreenCanvas(width, height).getContext('2d')!;
  try {
    ctx.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = rgba[4 * i];
  return { data, width, height };
}

export const modelId = 'Xenova/modnet';
export const packCache = 'lookroom-modnet-v1';

export async function packInstalled() {
  if (!globalThis.caches) return false;
  const cache = await caches.open(packCache);
  const keys = new Set((await cache.keys()).map((key) => key.url));
  return ['config.json', 'preprocessor_config.json', 'onnx/model.onnx'].every((file) =>
    keys.has('https://huggingface.co/' + modelId + '/resolve/main/' + file),
  );
}

export type PackState =
  | { status: 'idle' | 'needs-download' | 'extracting' | 'ready' | 'error' }
  | { status: 'downloading'; percent: number };

export function extractSubject(
  source: Blob | ImageData,
  download: boolean,
  progress: (state: PackState) => void,
  signal: AbortSignal,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./subject.worker.js', import.meta.url), { type: 'module' });
    function stop() {
      worker.terminate();
      signal.removeEventListener('abort', stop);
      reject(new Error('Subject extraction stopped'));
    }
    signal.addEventListener('abort', stop);
    worker.onerror = stop;
    worker.onmessage = ({ data }) => {
      if (data instanceof Blob) {
        worker.terminate();
        signal.removeEventListener('abort', stop);
        resolve(data);
      } else if (data.status === 'error') stop();
      else progress(data);
    };
    worker.postMessage({ source, download, modelId, packCache });
  });
}
