import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { CommandResponse, StudioState } from '@lookroom/cli/contract';
import type { ExportPrefill, UiAction } from '@lookroom/core';
import type { StudioAdapter } from './adapter.js';
import { i18n, type Locale } from './i18n.js';
import type { useWorkspace } from './workspace.js';

type Receipt = {
  prompt: string;
  locale: Locale;
  response: CommandResponse;
  restore: () => void;
  apply: Options['apply'];
};

type Options = Pick<ReturnType<typeof useWorkspace>, 'run' | 'state' | 'notify'> & {
  adapter: StudioAdapter;
  locale: Locale;
  apply: (action: UiAction) => (() => void) | undefined;
  openExport: (prefill: ExportPrefill) => void;
  closeExport: () => void;
};

export function useCommand({ adapter, state, run, notify, locale, apply, openExport, closeExport }: Options) {
  const [open, show] = useState(false);
  const [busy, wait] = useState(false);
  const [last, setLast] = useState<Receipt>();
  const t = i18n[locale];
  useEffect(() => {
    if (!last) return;
    const id = setTimeout(() => setLast(undefined), 10000);
    return () => clearTimeout(id);
  }, [last]);

  async function reverse({ response, restore }: Receipt, current: StudioState) {
    const history = response.uiActions.find((action) => action.type === 'undo' || action.type === 'redo');
    if (response.canUndo || history) {
      current = await adapter.history(history?.type === 'undo' ? 'redo' : 'undo');
    } else if (response.usageId) {
      await adapter.updateShortcuts?.({ action: 'undo', usageId: response.usageId });
    }
    restore();
    return current;
  }

  // Queue behind slider drafts. A retry must finish undo before it sends the original prompt.
  function execute(prompt: string, previous?: Receipt, retry = false) {
    if (!adapter.runCommand || !state || busy) return;
    const language = previous?.locale ?? locale;
    const request = adapter.runCommand.bind(adapter);
    show(false);
    wait(true);
    setLast(undefined);
    if (previous) closeExport();
    let response: CommandResponse | undefined;
    run(
      async () => {
        try {
          let current = state;
          if (previous || current.activeVariantId === 'draft') current = await adapter.loadState();
          if (previous) {
            if (current.revision !== previous.response.state.revision) {
              notify(t.updated);
              return current;
            }
            current = await reverse(previous, current);
            if (!retry) return current;
          }
          response = await request({
            prompt,
            forceAi: retry,
            locale: language,
            photoId: current.activePhotoId,
            activeVariantId: current.activeVariantId,
          });
          return response.state;
        } finally {
          wait(false);
        }
      },
      () => {
        if (!response) return;
        // Retry toggles relative to the initial UI, not the temporarily applied result.
        const initial = previous?.apply ?? apply;
        const inverses = response.uiActions.map(initial).reverse();
        if (response.exportPrefill || response.uiActions.some((a) => a.type === 'openExport'))
          openExport(response.exportPrefill ?? {});
        setLast({
          prompt,
          locale: language,
          response,
          apply: initial,
          restore: () => inverses.forEach((undo) => undo?.()),
        });
      },
    );
  }

  // Any subsequent edit (including an uncommitted slider draft) invalidates the undo target.
  const receipt = last && state === last.response.state ? last : undefined;
  const local = receipt?.response.engine === 'local';
  const toast = busy ? (
    <div className="lr-toast" role="status">
      {t.analyzing}
    </div>
  ) : receipt ? (
    <div className="lr-toast lr-command-toast" role="status">
      <span>
        {local && t.applied + ': '}
        {receipt.response.engine === 'smart-fallback' && 'Local Smart: '}
        {receipt.response.summary}
      </span>
      {(receipt.response.canUndo ||
        receipt.response.uiActions.length > 0 ||
        receipt.response.exportPrefill) && (
        <button onClick={() => execute(receipt.prompt, receipt)}>{t.revert}</button>
      )}
      {local && <button onClick={() => execute(receipt.prompt, receipt, true)}>{t.retryAi}</button>}
      <button title={t.close} onClick={() => setLast(undefined)}>
        <X />
      </button>
    </div>
  ) : null;
  // A keyboard undo during the toast restores UI-only actions as well. Otherwise
  // Cmd+Z after a theme switch could undo a previous, unrelated recipe edit.
  const undo =
    receipt &&
    receipt.response.uiActions.some((action) =>
      ['theme', 'locale', 'safeGuide', 'filmstrip'].includes(action.type),
    )
      ? () => execute(receipt.prompt, receipt)
      : undefined;
  return { open, show, busy, execute, toast, undo, dismiss: () => setLast(undefined) };
}
