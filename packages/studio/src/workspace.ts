import { useEffect, useRef, useState } from 'react';
import type { StudioState, Selection, CatalogEntry } from '@lookroom/cli/contract';
import type { Recipe } from '@lookroom/core';
import type { StudioAdapter } from './adapter.js';
import type { Labels } from './i18n.js';
function newSession() {
  return {
    tail: Promise.resolve(),
    version: 0,
    waiting: 0,
    live: true,
    revision: -1,
    failed: false,
    afterWrite: undefined as (() => void) | undefined,
  };
}
export function useWorkspace(adapter: StudioAdapter, t: Labels) {
  const [state, set] = useState<StudioState>(),
    [catalog, setCatalog] = useState<CatalogEntry[]>([]),
    [toast, message] = useState(''),
    [failed, error] = useState(false);
  const session = useRef(newSession());
  const draft = useRef<(() => void) | undefined>(undefined);
  const labels = useRef(t);
  labels.current = t;
  const hide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function notify(text: string) {
    clearTimeout(hide.current);
    message(text);
    hide.current = setTimeout(() => message(''), 3200);
  }
  function fail(e: unknown) {
    console.error(e);
    notify(labels.current.failed);
  }
  function refresh() {
    adapter.loadCatalog().then(setCatalog, fail);
  }
  // Optimistic state stays on screen while older revisions finish writing.
  function enqueue(work: () => Promise<StudioState>, done?: () => void) {
    const s = session.current,
      version = ++s.version;
    s.waiting++;
    s.tail = s.tail.then(async () => {
      try {
        const result = await work();
        s.failed = false;
        s.revision = Math.max(s.revision, result.revision);
        if (s.live && s.version === version) set(result);
        if (s.live) done?.();
      } catch (e) {
        s.failed = true;
        if (s.live) {
          fail(e);
          if (s.version === version) await adapter.loadState().then(set, () => error(true));
        }
      } finally {
        s.waiting--;
        if (!s.waiting && !draft.current && s.live) {
          s.afterWrite?.();
          s.afterWrite = undefined;
        }
      }
    });
  }
  function flush() {
    draft.current?.();
    draft.current = undefined;
  }
  function run(work: () => Promise<StudioState>, done?: () => void) {
    flush();
    enqueue(work, done);
  }
  function later(work: () => Promise<StudioState>, ms: number) {
    session.current.version++;
    const timer = (editTimer.current = setTimeout(flush, ms));
    draft.current = () => {
      clearTimeout(timer);
      enqueue(work);
    };
  }
  const editTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function edit(recipe: Recipe) {
    if (!state) return;
    const id = state.activeVariantId,
      photoId = state.activePhotoId!;
    if (!id || id === 'draft') {
      const v = { id: 'draft', name: recipe.name, photoId, recipe };
      set({ ...state, activeVariantId: v.id, variants: [...state.variants.filter((x) => x.id !== v.id), v] });
    } else set({ ...state, variants: state.variants.map((v) => (v.id === id ? { ...v, recipe } : v)) });
    clearTimeout(editTimer.current);
    later(
      () =>
        !id || id === 'draft'
          ? adapter.addVariant({ photoId, recipe })
          : adapter.updateVariant(id, { recipe }),
      300,
    );
  }
  function select(patch: Partial<Selection>) {
    if (!state) return;
    set({ ...state, ...patch });
    run(() => adapter.select(patch));
  }
  useEffect(() => {
    const s = (session.current = newSession());
    async function reload(count = 0, announce = false) {
      const version = s.version;
      try {
        const next = await adapter.loadState();
        if (!s.live || version !== s.version || s.waiting || draft.current || next.revision <= s.revision)
          return;
        if (announce && s.revision >= 0)
          notify(
            count === 1
              ? labels.current.single
              : count
                ? labels.current.added.replace('{n}', String(count))
                : labels.current.updated,
          );
        s.revision = next.revision;
        set(next);
        error(false);
      } catch (e) {
        if (s.live) {
          error(true);
          fail(e);
        }
      }
    }
    refresh();
    void reload();
    const unsubscribe = adapter.subscribe?.((e) => {
      if (e?.type === 'error') {
        fail(e.error);
        return;
      }
      if (e && e.revision <= s.revision) return;
      const update = () => {
        if (e && e.revision <= s.revision) return;
        if (e?.addedVariants.length) refresh();
        void reload(e?.addedVariants.length, !!e);
      };
      if (s.waiting || draft.current) {
        // Reconcile a newer remote revision even when it arrived during our write.
        s.afterWrite = update;
      } else update();
    });
    window.addEventListener('pagehide', flush);
    return () => {
      s.live = false;
      flush();
      unsubscribe?.();
      clearTimeout(hide.current);
      window.removeEventListener('pagehide', flush);
    };
  }, [adapter]);
  return {
    state,
    edit,
    select,
    run,
    refresh,
    notify,
    toast,
    failed,
    catalog,
    fail,
    flush,
    settled: async () => {
      flush();
      await session.current.tail;
      if (session.current.failed) throw Error(labels.current.failed);
    },
  };
}
