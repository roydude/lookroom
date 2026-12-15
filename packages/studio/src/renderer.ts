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
  depthVersion?: number;
  overlay?: ImageData;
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
  const masks = new Map<string, { mask: SubjectMask; version: number }>();
  let version = 0;
  type Task = {
    depthRef?: string | null;
    variant: Variant;
    key: string;
    full: boolean;
    maskVersion: number;
    depthVersion: number;
    overlay: boolean;
  };
  let queue: Task[] = [],
    current: Task | undefined;
  let settle: ReturnType<typeof setTimeout>;
  const next = async () => {
    if (busy || stopped) return;
    while ((current = queue.shift())) {
      const { variant, key, full } = current,
        old = frames.get(variant.id);
      if (
        old?.key === key &&
        old.maskVersion === current.maskVersion &&
        old.depthVersion === current.depthVersion &&
        !!old.overlay === current.overlay &&
        (old.full || !full)
      )
        continue;
      busy = true;
      const recipe = variant.recipe,
        name = recipe.lut.src;
      try {
        const cube =
          name && recipe.lut.intensity && !luts.has(name) ? await adapter.loadLut(name) : undefined;
        if (!stopped)
          worker.postMessage({
            recipe,
            depthRef: current.depthRef,
            edge: full ? 0 : 360,
            cube,
            overlay: current.overlay,
          });
      } catch (error) {
        finish(undefined, error);
      }
      return;
    }
  };
  function finish(image?: ImageData, error?: unknown, overlay?: ImageData) {
    if (stopped) return;
    const id = current?.variant.id ?? 'original';
    if (image) {
      const name = current?.variant.recipe.lut.src;
      if (name && current?.variant.recipe.lut.intensity) luts.add(name);
      frames.set(id, {
        image,
        overlay,
        maskVersion: current?.maskVersion,
        depthVersion: current?.depthVersion,
        key: current?.key ?? id,
        full: current?.full ?? true,
      });
      paint(new Map(frames));
    } else fail(error);
    busy = false;
    void next();
  }
  worker.onmessage = (e) => finish(e.data.image, e.data.error, e.data.overlay);
  worker.onerror = fail;
  adapter
    .loadProxy(photo)
    .then((source) => {
      if (!stopped) worker.postMessage({ source });
    })
    .catch(fail);
  return {
    request(
      variants: Variant[],
      visible: string[],
      loaded: ReadonlyMap<string, SubjectMask> = new Map(),
      overlayId?: string,
    ) {
      // Transfer each map once. Instance changes must not evict another look's depth map.
      for (const ref of masks.keys()) {
        if (loaded.has(ref)) continue;
        masks.delete(ref);
        worker.postMessage({ ref, mask: undefined });
      }
      for (const [ref, mask] of loaded) {
        if (masks.get(ref)?.mask === mask) continue;
        masks.set(ref, { mask, version: ++version });
        worker.postMessage({ ref, mask });
      }
      const tasks = variants.map((variant) => {
        const focus = variant.recipe.effects.focus;
        const depthRef = focus.depthRef ?? (focus.maskRef?.startsWith('vision-') ? 'depth-' + photo : null);
        return {
          variant,
          depthRef,
          key: JSON.stringify(variant.recipe),
          maskVersion: masks.get(focus.maskRef ?? '')?.version ?? 0,
          depthVersion: masks.get(depthRef ?? '')?.version ?? 0,
          overlay: variant.id === overlayId,
          full: false,
        };
      });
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
