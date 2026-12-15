import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { ExportPrefill } from '@lookroom/core';
import type { ExportRequest } from '@lookroom/cli/contract';
import { Slider } from './Slider.js';
import type { StudioAdapter } from './adapter.js';
import type { Labels } from './i18n.js';
export function ExportDialog({
  t,
  adapter,
  close,
  settled,
  photo,
  photoCount,
  prefill,
  children,
}: {
  t: Labels;
  adapter: StudioAdapter;
  close: () => void;
  settled: () => Promise<void>;
  photo: string;
  photoCount: number;
  prefill?: ExportPrefill;
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [input, set] = useState<ExportRequest>({
    target: prefill?.target ?? 'naver-blog',
    width: prefill?.width ?? 1200,
    quality: 90,
    thumbnail: prefill?.thumbnail ?? 'none',
    all: prefill?.scope === 'all',
    keepGps: false,
    syncExposure: prefill?.syncExposure ?? false,
  });
  const [busy, wait] = useState(false),
    [files, result] = useState<string[]>(),
    [error, fail] = useState(false);
  useEffect(() => {
    dialog.current!.showModal();
  }, []);
  function change(patch: ExportRequest) {
    set({ ...input, ...patch });
    result(undefined);
  }
  const canSync = input.all && photoCount > 1;
  async function submit() {
    wait(true);
    fail(false);
    try {
      await settled();
      const data = {
        ...input,
        syncExposure: canSync && input.syncExposure,
        referenceId: canSync && input.syncExposure ? photo : undefined,
      };
      if (input.target !== 'naver-blog') {
        delete data.width;
        delete data.thumbnail;
      }
      const { manifest } = await adapter.exportPhotos(data);
      result(
        manifest.flatMap((m) => {
          const label = (path: string, size?: number) =>
            size === undefined ? path : path + ' (' + size.toLocaleString() + ' B)';
          const main = label(m.outPath, m.size);
          return m.thumbnailPath ? [main, label(m.thumbnailPath, m.thumbnailSize)] : [main];
        }),
      );
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  }
  return (
    <dialog className="lr-dialog" aria-label={t.export} ref={dialog} onCancel={close}>
      <div className="lr-row">
        <strong>{t.export}</strong>
        <button aria-label={t.close} onClick={close}>
          <X />
        </button>
      </div>
      {!busy && !files && children}
      <fieldset disabled={busy}>
        <label>
          {t.target}
          <select
            value={input.target}
            onChange={(e) => change({ target: e.target.value as ExportRequest['target'] })}
          >
            <option value="naver-blog">{t.naver}</option>
            <option value="instagram">{t.instagram}</option>
            <option value="original">{t.original}</option>
          </select>
        </label>
        {input.target === 'naver-blog' && (
          <>
            <label>
              {t.width}
              <select
                value={input.width}
                onChange={(e) => change({ width: Number(e.target.value) as 966 | 1200 })}
              >
                <option value="966">966px</option>
                <option value="1200">1200px</option>
              </select>
            </label>
            <label>
              {t.thumbnail}
              <select
                value={input.thumbnail}
                onChange={(e) => change({ thumbnail: e.target.value as ExportRequest['thumbnail'] })}
              >
                <option value="none">{t.none}</option>
                <option>1:1</option>
                <option>3:2</option>
              </select>
            </label>
          </>
        )}
        <Slider
          label={t.quality}
          min={80}
          max={95}
          value={input.quality!}
          reset={90}
          unit="%"
          onChange={(quality) => change({ quality })}
        />
        <label>
          {t.strip}
          <input
            type="checkbox"
            disabled={adapter.stripsMetadata}
            checked={!input.keepGps}
            onChange={(e) => change({ keepGps: !e.target.checked })}
          />
        </label>
        <label>
          {t.scope}
          <select value={Number(input.all)} onChange={(e) => change({ all: e.target.value === '1' })}>
            <option value="0">{t.current}</option>
            <option value="1">{t.all}</option>
          </select>
        </label>
        {canSync && (
          <label>
            {t.syncExposure}
            <input
              type="checkbox"
              checked={input.syncExposure}
              onChange={(e) => change({ syncExposure: e.target.checked })}
            />
          </label>
        )}
      </fieldset>
      {error && <p role="alert">{t.failed}</p>}
      {files ? (
        <div role="status">
          <b>
            {t.result} {files.length}
          </b>
          {files.map((f) => (
            <p key={f}>{f}</p>
          ))}
        </div>
      ) : (
        <button className="lr-primary" onClick={submit} disabled={busy}>
          {busy ? t.working : t.export}
        </button>
      )}
    </dialog>
  );
}
