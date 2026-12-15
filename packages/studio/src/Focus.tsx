import { useEffect, useState, useCallback, useRef } from 'react';
import { mergeRecipe, type Recipe } from '@lookroom/core';
import type { SubjectMask } from '@lookroom/engine/browser';
import { Slider } from './Slider.js';
import { i18n, type Locale } from './i18n.js';
import type { StudioAdapter } from './adapter.js';
import { decodeSubjectMask, extractSubject, packInstalled, type PackState } from './subjectMask.js';

export function useSubjectMask(adapter: StudioAdapter, photoId: string | undefined, needed: boolean) {
  const [result, setResult] = useState<{photoId: string; mask: SubjectMask}>();
  const [state, setState] = useState<PackState>({status:'idle'});
  const controller = useRef<AbortController | undefined>(undefined);
  const load = useCallback(async (download: boolean) => {
    controller.current?.abort();
    if (!needed || !photoId) return;
    const { signal } = controller.current = new AbortController();
    const progress = (next: PackState) => {
      if (!signal.aborted) setState(next);
    };
    progress(download ? {status:'downloading',percent:0} : {status:'idle'});
    try {
      let png = await adapter.loadSubjectMask?.(photoId);
      if (!png) {
        if (!download && !(await packInstalled())) return progress({status:'needs-download'});
        if (!download) progress({status:'extracting'});
        signal.throwIfAborted();
        png = await extractSubject(await adapter.loadProxy(photoId), download, progress, signal);
        await adapter.saveSubjectMask?.(photoId, png);
      }
      const mask = await decodeSubjectMask(png);
      if (!signal.aborted) {
        setResult({ photoId, mask });
        progress({status:'ready'});
      }
    } catch {
      progress({status:'error'});
    }
  }, [adapter, photoId, needed]);
  useEffect(() => {
    setResult(undefined);
    void load(false);
    return () => controller.current?.abort();
  }, [load]);
  return {state, download: () => void load(true), mask: result?.photoId === photoId ? result?.mask : undefined};
}

export interface FocusProps {
  subject: ReturnType<typeof useSubjectMask>;
  picking: boolean;
  pick: (enabled: boolean) => void;
}

type Focus = Recipe['effects']['focus'];
type Props = FocusProps & {
  locale: Locale;
  recipe: Recipe;
  edit: (recipe: Recipe) => void;
  photo: { id: string };
  pro?: boolean;
};

export function FocusControls({ locale, recipe, edit, photo, subject, picking, pick, pro }: Props) {
  const t = i18n[locale];
  const f = recipe.effects.focus;
  const {state, download} = subject;
  const optical = f.mode === 'radial' || f.mode === 'tilt';
  function update(patch: Partial<Focus>) {
    edit(mergeRecipe(recipe, {effects:{focus:patch}}));
  }
  function select(mode: Focus['mode']) {
    if (mode === f.mode) return;
    pick(false);
    update({mode, amount: mode === 'off' ? 0 : f.amount || 45, maskRef: mode === 'subject' ? 'subject-' + photo.id : null});
  }
  return <div className="lr-focus">
    {!pro && <b>{t.focus}</b>}
    <div className="lr-segment" role="group" aria-label={t.focus}>
      {(['off','subject','radial','tilt'] as const).map(mode => (
        <button key={mode} aria-pressed={mode===f.mode} onClick={() => select(mode)}>{t[mode]}</button>
      ))}
    </div>
    {f.mode === 'subject' && state.status !== 'ready' && state.status !== 'idle' &&
      <div className="lr-pack" role="status" data-status={state.status}>
        {state.status === 'needs-download' || state.status === 'error' ? <>
          <p>{state.status === 'error' ? t.packError : t.packInfo}</p>
          <button className="lr-primary" onClick={download}>{state.status === 'error' ? t.packRetry : t.packDownload}</button>
        </> : state.status === 'downloading' ? <>
          {t.packDownloading} {state.percent}%
          <progress max={100} value={state.percent} />
        </> : t.packExtracting}
      </div>}
    {f.mode !== 'off' && <>
      <Slider label={t.blurAmount} min={0} value={f.amount} onChange={amount=>update({amount})} />
      {pro && <Slider label={t.feather} min={0} value={f.feather} reset={35} onChange={feather=>update({feather})} />}
      {pro && optical && <Slider label={t.radius} min={0.08} max={0.85} step={0.01} value={f.radius} reset={0.36} onChange={radius=>update({radius})} />}
      <label className="lr-invert"><input type="checkbox" checked={f.invert} onChange={e=>update({invert:e.target.checked})} />{t.focusOut}</label>
      {optical && <div className="lr-focus-actions">
        <button aria-pressed={picking} onClick={()=>pick(!picking)}>{picking ? t.pickCancel : t.pickPoint}</button>
        {pro && <button onClick={()=>{pick(false);update({center:[0.5,0.5]})}}>{t.resetPoint}</button>}
      </div>}
    </>}
  </div>;
}
