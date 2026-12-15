import { useEffect, useMemo, useRef, useState } from 'react';
import { createDefaultRecipe, focusModes, mergeRecipe, type Recipe } from '@lookroom/core';
import type { Variant } from '@lookroom/cli/contract';
import type { SubjectMask } from '@lookroom/engine/browser';
import { Slider } from './Slider.js';
import { i18n, type Locale } from './i18n.js';
import type { StudioAdapter } from './adapter.js';
import { decodeSubjectMask, extractDepth, packInstalled, type PackState } from './subjectMask.js';

type Focus = Recipe['effects']['focus'];
const original = createDefaultRecipe();
export function useFocusMasks(
  adapter: StudioAdapter,
  photoId: string | undefined,
  variants: Variant[],
  active: Variant | undefined,
  edit: (recipe: Recipe) => void,
) {
  const [masks, setMasks] = useState(new Map<string, SubjectMask>());
  const [state, setState] = useState<PackState>({ status: 'idle' });
  const [locating, setLocating] = useState(false);
  const [attempt, retry] = useState(0);
  const consent = useRef(false);
  const capability = useRef<Promise<boolean> | undefined>(undefined);
  const generation = useRef(0);
  const latest = useRef({ active, edit });
  latest.current = { active, edit };
  const recipe = active?.recipe ?? original;
  const focus = recipe.effects.focus;
  const activeRef = focus.mode === 'depth' || focus.mode === 'subject' ? focus.maskRef : null;
  const depthRef = 'depth-' + photoId;
  const native = activeRef?.startsWith('vision-');
  const activeDepth = native || focus.depthRef ? depthRef : activeRef;
  const cache = useMemo(() => new Map<string, SubjectMask>(), [adapter, photoId]);
  useEffect(() => {
    capability.current = adapter
      .focusCapabilities?.()
      .then((c) => c.nativeSubject)
      .catch(() => false);
    consent.current = false;
  }, [adapter]);
  const previous = useRef({ photoId, id: active?.id, mode: focus.mode, activeRef });
  useEffect(() => {
    const prior = previous.current;
    previous.current = { photoId, id: active?.id, mode: focus.mode, activeRef };
    if (
      prior.photoId === photoId &&
      prior.id === 'draft' &&
      active &&
      prior.mode === focus.mode &&
      prior.activeRef === activeRef
    )
      return;
    generation.current++;
    setLocating(false);
  }, [photoId, active?.id, focus.mode, activeRef]);
  useEffect(
    () => () => {
      generation.current++;
    },
    [adapter],
  );

  // Bind the exact instance before committing a single history edit. A late
  // result must never overwrite a new selection or another photo.
  async function target(mode: Focus['mode'], center = focus.center) {
    const token = ++generation.current;
    setLocating(mode === 'subject');
    let maskRef: string | null = mode === 'depth' ? depthRef : null;
    if (mode === 'subject' && photoId) {
      maskRef = depthRef;
      if ((await capability.current) && adapter.extractNativeSubjectMask) {
        try {
          const native = await adapter.extractNativeSubjectMask(photoId, { center, kind: 'auto' });
          maskRef = native.maskRef;
        } catch {
          // No instance here, or Vision became unavailable. Try the depth pack.
        }
      }
    }
    // Keep the selected instance on switching to Depth. A new depth tap
    // deliberately releases the matte so users can rack focus elsewhere.
    if (mode === 'depth' && focus.mode === 'subject' && native) maskRef = activeRef;
    const dual =
      maskRef?.startsWith('vision-') &&
      (mode === 'depth' ||
        (await adapter.loadSubjectMask?.(depthRef).catch(() => null)) ||
        (await packInstalled().catch(() => false)));
    if (generation.current !== token) return;
    setLocating(false);
    const base = latest.current.active?.recipe ?? original;
    const current = base.effects.focus;
    const amount = mode === 'off' ? 0 : current.mode === mode ? current.amount : current.amount || 26;
    latest.current.edit(
      mergeRecipe(base, {
        effects: {
          focus: { mode, center, amount, focusDepth: null, maskRef, depthRef: dual ? depthRef : null },
        },
      }),
    );
  }

  // Compare/grid can show several different Vision instances and one common
  // depth plane map. Slider movements and rack focus reuse the decoded maps.
  const refs = JSON.stringify(
    [
      ...new Set(
        variants.flatMap(({ recipe }) => {
          const { mode, maskRef, depthRef: secondary } = recipe.effects.focus;
          if ((mode !== 'subject' && mode !== 'depth') || !maskRef) return [];
          return secondary || maskRef.startsWith('vision-') ? [maskRef, depthRef] : [maskRef];
        }),
      ),
    ].sort(),
  );
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const keys: string[] = JSON.parse(refs);
    for (const key of cache.keys()) if (!keys.includes(key)) cache.delete(key);
    setMasks(new Map(cache));
    setState({ status: 'idle' });
    if (!photoId) return;
    async function load(ref: string, id: string) {
      const progress = (next: PackState) => {
        if (!signal.aborted && ref === activeDepth) setState(next);
      };
      try {
        if (!cache.has(ref)) {
          let png = await adapter.loadSubjectMask?.(ref);
          signal.throwIfAborted();
          if (!png && ref !== depthRef) {
            // Imported/synced looks can reference a subject that was never
            // extracted on this machine. Rebind when the look becomes active.
            if (ref === activeRef) void target('subject');
            return;
          }
          if (!png) {
            const download = !(await packInstalled());
            if (download && !consent.current) {
              if (native && focus.mode === 'subject' && !focus.depthRef) return;
              return progress({ status: 'needs-download' });
            }
            signal.throwIfAborted();
            progress(download ? { status: 'downloading', percent: 0 } : { status: 'extracting' });
            png = await extractDepth(await adapter.loadProxy(id), download, progress, signal);
            signal.throwIfAborted();
            await adapter.saveSubjectMask?.(ref, png);
          }
          const mask = await decodeSubjectMask(png);
          signal.throwIfAborted();
          cache.set(ref, mask);
          setMasks(new Map(cache));
        }
        progress({ status: 'ready' });
      } catch {
        progress({ status: 'error' });
      }
    }
    for (const ref of keys) void load(ref, photoId);
    return () => controller.abort();
  }, [adapter, photoId, refs, activeRef, activeDepth, focus.mode, focus.depthRef, cache, attempt]);
  function download() {
    if (state.status === 'needs-download') consent.current = true;
    retry((n) => n + 1);
  }
  return { masks, state, download, locating, target, depthRef };
}

export interface FocusProps {
  subject: ReturnType<typeof useFocusMasks>;
  picking: boolean;
  pick: (enabled: boolean) => void;
  overlay: boolean;
  showOverlay: (enabled: boolean) => void;
}

type Props = FocusProps & {
  locale: Locale;
  recipe: Recipe;
  edit: (recipe: Recipe) => void;
  pro?: boolean;
};

export function FocusControls({
  locale,
  recipe,
  edit,
  subject,
  picking,
  pick,
  overlay,
  showOverlay,
  pro,
}: Props) {
  const t = i18n[locale];
  const f = recipe.effects.focus;
  const { state, download, locating, target } = subject;
  const geometric = f.mode === 'radial' || f.mode === 'tilt';
  const depth =
    f.mode === 'depth' ||
    (f.mode === 'subject' &&
      (f.maskRef?.startsWith('depth-') ||
        f.depthRef ||
        (f.maskRef?.startsWith('vision-') && subject.masks.has(subject.depthRef))));
  function update(patch: Partial<Focus>) {
    edit(mergeRecipe(recipe, { effects: { focus: patch } }));
  }
  return (
    <div className="lr-focus">
      {!pro && <b>{t.focus}</b>}
      <div className="lr-segment" role="group" aria-label={t.focus}>
        {focusModes.map((mode) => (
          <button
            key={mode}
            aria-pressed={mode === (locating ? 'subject' : f.mode)}
            onClick={() => {
              if (mode === f.mode && !locating) return;
              pick(false);
              void target(mode);
            }}
          >
            {t[mode]}
          </button>
        ))}
      </div>
      {locating ? (
        <div className="lr-pack" role="status">
          {t.nativeExtracting}
        </div>
      ) : (
        (f.mode === 'subject' || depth) &&
        state.status !== 'ready' &&
        state.status !== 'idle' && (
          <div className="lr-pack" role="status" data-status={state.status}>
            {state.status === 'needs-download' || state.status === 'error' ? (
              <>
                <p>{state.status === 'error' ? t.packError : t.packInfo}</p>
                <button className="lr-primary" onClick={download}>
                  {state.status === 'error' ? t.packRetry : t.packDownload}
                </button>
              </>
            ) : state.status === 'downloading' ? (
              <>
                {t.packDownloading} {state.percent}%
                <progress max={100} value={state.percent} />
              </>
            ) : (
              t.packExtracting
            )}
          </div>
        )
      )}
      {f.mode !== 'off' && (
        <>
          <Slider label={t.blurAmount} min={0} value={f.amount} onChange={(amount) => update({ amount })} />
          {f.mode === 'subject' && f.maskRef?.startsWith('vision-') && !depth && state.status === 'idle' && (
            <div className="lr-focus-actions">
              <button onClick={() => update({ depthRef: subject.depthRef })}>
                {locale === 'ko' ? '거리별 흐림 추가' : 'Add depth falloff'}
              </button>
            </div>
          )}
          {depth && (
            <Slider
              label={t.focalRange}
              min={0}
              reset={36}
              value={f.focalRange}
              onChange={(focalRange) => update({ focalRange })}
            />
          )}
          <Slider
            label={t.bokeh}
            min={0}
            reset={22}
            value={f.bokeh}
            onChange={(bokeh) => update({ bokeh })}
          />
          {pro && (
            <Slider
              label={t.feather}
              min={0}
              value={f.feather}
              reset={35}
              onChange={(feather) => update({ feather })}
            />
          )}
          {pro && geometric && (
            <Slider
              label={t.radius}
              min={0.08}
              max={0.85}
              step={0.01}
              value={f.radius}
              reset={0.36}
              onChange={(radius) => update({ radius })}
            />
          )}
          <div className="lr-focus-actions">
            <label className="lr-invert">
              <input
                type="checkbox"
                checked={f.invert}
                onChange={(e) => update({ invert: e.target.checked })}
              />
              {t.focusOut}
            </label>
            <button aria-pressed={overlay} onClick={() => showOverlay(!overlay)}>
              {t.overlay}
            </button>
          </div>
          <div className="lr-focus-actions">
            <button aria-pressed={picking} onClick={() => pick(!picking)}>
              {picking ? t.pickCancel : t.pickPoint}
            </button>
            {pro && (
              <button
                onClick={() => {
                  pick(false);
                  void target(f.mode, [0.5, 0.5]);
                }}
              >
                {t.resetPoint}
              </button>
            )}
          </div>
          {depth && <p className="lr-depth-hint">{t.depthHint}</p>}
        </>
      )}
    </div>
  );
}
