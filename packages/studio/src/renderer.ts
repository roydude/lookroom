import type { SubjectMask } from '@lookroom/engine/browser';
import type { StudioAdapter } from './adapter.js';
import type { Variant } from '@lookroom/cli/contract';
export const createRenderWorker = () =>
  new Worker(new URL('./render.worker.js', import.meta.url), { type: 'module' });
export interface Frame {
  image: ImageData;
  key: string;
  full: boolean;
  maskVersion?: number;
}
export type Frames = Map<string, Frame>;
// Keep a single in-flight job and replace the rest on each input event.
// Small interactive passes take priority, then refine visible imagery at proxy resolution.
export function createStudioRenderer(
  adapter: StudioAdapter,
  photo: string,
  paint: (frames: Frames) => void,
  fail: (e: unknown) => void,
) {
  const worker = createRenderWorker(),
    frames: Frames = new Map(),
    luts = new Set<string>();
  let stopped = false,
    busy = true;
  let mask: SubjectMask | undefined, maskVersion = 0;
  type Task = { variant: Variant; key: string; full: boolean; maskVersion: number };
  let queue: Task[] = [],
    current: Task | undefined;
  let settle: ReturnType<typeof setTimeout>;
  const next = async () => {
    if (busy || stopped) return;
    while ((current = queue.shift())) {
      const { variant, key, full } = current,
        old = frames.get(variant.id);
      if (old?.key === key && old.maskVersion === current.maskVersion && (old.full || !full)) continue;
      busy = true;
      const recipe = variant.recipe,
        name = recipe.lut.src;
      try {
        const cube =
          name && recipe.lut.intensity && !luts.has(name) ? await adapter.loadLut(name) : undefined;
        if (!stopped) worker.postMessage({ recipe, edge: full ? 0 : 360, cube });
      } catch (error) {
        finish(undefined, error);
      }
      return;
    }
  };
  function finish(image?: ImageData, error?: unknown) {
    if (stopped) return;
    const id = current?.variant.id ?? 'original';
    if (image) {
      const name = current?.variant.recipe.lut.src;
      if (name && current?.variant.recipe.lut.intensity) luts.add(name);
      frames.set(id, { image, maskVersion: current?.maskVersion, key: current?.key ?? id, full: current?.full ?? true });
      paint(new Map(frames));
    } else fail(error);
    busy = false;
    void next();
  }
  worker.onmessage = (e) => finish(e.data.image, e.data.error);
  worker.onerror = fail;
  adapter
    .loadProxy(photo)
    .then((source) => {
      if (!stopped) worker.postMessage({ source });
    })
    .catch(fail);
  return {
    request(variants: Variant[], visible: string[], subjectMask?: SubjectMask) {
      // A cached mask can arrive after the first radial preview. Invalidate only
      // subject frames and send a single copy for all subsequent slider changes.
      if (mask !== subjectMask) {
        mask = subjectMask;
        maskVersion++;
        worker.postMessage({subjectMask: mask});
      }
      const tasks = variants.map((variant) => ({
        variant,
        key: JSON.stringify(variant.recipe),
        maskVersion: variant.recipe.effects.focus.mode === 'subject' ? maskVersion : 0,
        full: false,
      }));
      const priority = tasks.filter((t) => visible.includes(t.variant.id));
      for (const id of frames.keys())
        if (id !== 'original' && !variants.some((v) => v.id === id)) frames.delete(id);
      queue = [...priority, ...tasks.filter((t) => !priority.includes(t))];
      clearTimeout(settle);
      settle = setTimeout(() => {
        queue.push(...priority.map((t) => ({ ...t, full: true })));
        void next();
      }, 120);
      void next();
    },
    dispose() {
      stopped = true;
      clearTimeout(settle);
      worker.terminate();
    },
  };
}
