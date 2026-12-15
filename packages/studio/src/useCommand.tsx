import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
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
  const [pending, setPending] = useState<{ prompt: string; ai: boolean }>();
  const [busy, wait] = useState(false);
  const [last, setLast] = useState<Receipt>();
  const [visible, setVisible] = useState(false);
  const t = i18n[locale];
  useEffect(() => {
    if (!last) return;
    const id = setTimeout(() => setVisible(false), 10000);
    return () => clearTimeout(id);
  }, [last]);

  async function reverse({ response, restore }: Receipt, current: StudioState) {
    const history = response.uiActions.find((action) => action.type === 'undo' || action.type === 'redo');
    if (response.uiCommandId) {
      current = await adapter.history('undo', response.uiCommandId);
    } else if (response.canUndo || history) {
      current = await adapter.history(history?.type === 'undo' ? 'redo' : 'undo');
    } else if (response.usageId) {
      await adapter.updateShortcuts?.({ action: 'undo', usageId: response.usageId });
    }
    restore();
    return current;
  }

  // Queue behind slider drafts. A retry must finish undo before it sends the original prompt.
  function execute(prompt: string, previous?: Receipt, retry = false, instant = false) {
    if (!adapter.runCommand || !state || busy) return;
    const language = previous?.locale ?? locale;
    const request = adapter.runCommand.bind(adapter);
    if (!previous || retry) {
      setPending({ prompt, ai: retry || !instant });
      show(true);
    }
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
          setPending(undefined);
          show(false);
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
        setVisible(true);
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
  const applied =
    receipt &&
    (receipt.response.canUndo || receipt.response.uiActions.length || receipt.response.exportPrefill)
      ? receipt.response
      : undefined;
  const toast =
    pending && !open ? (
      <div className="lr-toast" role="status">
        {pending.ai ? t.analyzing : t.applying}
      </div>
    ) : receipt && visible && !open ? (
      <div className="lr-toast lr-command-toast" role="status">
        {applied && <Check aria-hidden />}
        <span title={receipt.response.summary}>
          {receipt.response.fallback
            ? (applied ? t.fallback : t.fallbackUnchanged) + ' '
            : applied && (local ? t.applied : t.appliedAi) + ': '}
          {receipt.response.summary}
        </span>
        {applied && <button onClick={() => execute(receipt.prompt, receipt)}>{t.revert}</button>}
        {local && <button onClick={() => execute(receipt.prompt, receipt, true)}>{t.retryAi}</button>}
        <button aria-label={t.close} onClick={() => setVisible(false)}>
          <X />
        </button>
      </div>
    ) : null;
  // Retain the latest UI undo target even when the notification times out. Otherwise
  // Cmd+Z after a theme switch could undo a previous, unrelated recipe edit.
  const undo =
    receipt &&
    receipt.response.uiActions.some((action) =>
      ['theme', 'locale', 'safeGuide', 'filmstrip'].includes(action.type),
    )
      ? () => execute(receipt.prompt, receipt)
      : undefined;
  return {
    open,
    show,
    busy,
    pending,
    applied,
    toast,
    undo,
    submit: (prompt: string, instant: boolean) => execute(prompt, undefined, false, instant),
    dismiss: () => setVisible(false),
  };
}
