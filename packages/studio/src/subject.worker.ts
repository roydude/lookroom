export {};

// Load the runtime from our own build. Keep the WASM binary and glue available
// across reloads, even when the user disconnects after installing the pack.
async function runtimeFile(cache: Cache, url: URL, type: string) {
  let response = await cache.match(url);
  if (!response) {
    response = await fetch(url);
    if (!response.ok) throw new Error('Depth runtime unavailable');
    await cache.put(url, response.clone());
  }
  return URL.createObjectURL(new Blob([await response.arrayBuffer()], { type }));
}

type Job = {
  source: Blob | ImageData;
  download: boolean;
  modelId: string;
  packCache: string;
};

self.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    const { env, pipeline, RawImage } = await import('@huggingface/transformers');
    const cache = await caches.open(data.packCache);
    env.useCustomCache = true;
    env.customCache = cache;
    env.allowLocalModels = !data.download;
    env.allowRemoteModels = data.download;
    const wasm = env.backends.onnx.wasm!;
    wasm.numThreads = 1;
    wasm.wasmPaths = {
      mjs: await runtimeFile(
        cache,
        new URL(
          '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs',
          import.meta.url,
        ),
        'text/javascript',
      ),
      wasm: await runtimeFile(
        cache,
        new URL(
          '../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm',
          import.meta.url,
        ),
        'application/wasm',
      ),
    };
    let lastPercent = -1;
    const estimate = await pipeline('depth-estimation', data.modelId, {
      dtype: 'q8',
      progress_callback(info) {
        if (!data.download || info.status !== 'progress' || !info.file.endsWith('.onnx')) return;
        // Some CDNs omit Content-Length. Transformers then reports total=loaded on each chunk.
        const percent = Math.min(100, Math.floor((info.loaded * 100) / Math.max(info.total, 27_258_801)));
        if (percent > lastPercent) {
          self.postMessage({ status: 'downloading', percent });
          lastPercent = percent;
        }
      },
    });
    self.postMessage({ status: 'extracting' });
    const source = data.source;
    const input =
      source instanceof Blob
        ? await RawImage.fromBlob(source)
        : new RawImage(source.data, source.width, source.height, 4);
    const output = await estimate(input);
    // The pipeline normalizes relative inverse depth at the original proxy
    // dimensions. Preserve all 256 distances (near white, far black).
    const { depth } = Array.isArray(output) ? output[0] : output;
    self.postMessage(await depth.toBlob('image/png'));
  } catch (error) {
    console.error(error);
    self.postMessage({ status: 'error' });
  }
};
