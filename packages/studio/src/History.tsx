import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { History, Redo2, Undo2, X } from 'lucide-react';
import type { HistoryItem, StudioState } from '@lookroom/cli/contract';
import type { StudioAdapter } from './adapter.js';
import { i18n, type Locale } from './i18n.js';

type HistoryProps = {
  adapter: StudioAdapter;
  state?: StudioState;
  locale: Locale;
  onHistory: (action: 'undo' | 'redo') => void;
  commandOpen: boolean;
  closeCommand: () => void;
};

export function HistoryList({ items, locale }: { items: HistoryItem[]; locale: Locale }) {
  const t = i18n[locale];
  if (!items.length) return <p role="status">{t.historyEmpty}</p>;
  const clock = new Intl.DateTimeFormat(locale, {
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return (
    <ol className="lr-scroll" tabIndex={0} aria-label={t.appliedHistory}>
      {items.map((item) => {
        const actor =
          item.actor === 'user' ? t.historyYou : item.actor === 'instant' ? t.historyInstant : 'AI';
        const label = (locale === 'en' && item.labelEn) || item.label;
        const chips = locale === 'en' ? (item.chipsEn ?? item.chips) : item.chips;
        const date = new Date(item.timestamp);
        return (
          <li key={item.id} data-undone={item.undone || undefined}>
            <div className="lr-history-meta">
              <time dateTime={item.timestamp} title={date.toLocaleString(locale)}>
                {Number.isNaN(date.valueOf()) ? item.timestamp : clock.format(date)}
              </time>
              <span className="lr-history-actor" data-actor={item.actor}>
                {actor}
              </span>
              {item.undone && <span className="lr-history-undone">{t.historyUndone}</span>}
              {item.photoName && <small data-tooltip={item.photoName}>{item.photoName}</small>}
            </div>
            <div className="lr-history-label" data-tooltip={item.variantName}>
              {label}
            </div>
            {!!chips?.length && (
              <div className="lr-chips">
                {chips.map((chip, index) => (
                  <span key={index}>{chip}</span>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// Preserve native keyboard activation and list scrolling instead of Studio's Space preview.
function keepSpace(event: ReactKeyboardEvent) {
  if (event.key === ' ') event.stopPropagation();
}

export function HistoryPopover({
  adapter,
  state,
  locale,
  onHistory,
  commandOpen,
  closeCommand,
}: HistoryProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<HistoryItem[]>();
  const [failed, setFailed] = useState(false);
  const t = i18n[locale];
  const count = state?.historyCount ?? 0;

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (!open) return;
    const node = panel.current!;
    const header = trigger.current!.closest('header')!;
    // The web toolbar wraps on narrow screens. Keep the panel outside its scroll area.
    const position = () => node.style.setProperty('--lr-history-top', header.offsetHeight + 6 + 'px');
    const observer = new ResizeObserver(position);
    observer.observe(header);
    position();
    node.focus({ preventScroll: true });
    function outside(event: PointerEvent) {
      if (!node.contains(event.target as Node) && !trigger.current?.contains(event.target as Node))
        setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  useEffect(() => {
    if (commandOpen) setOpen(false);
  }, [commandOpen]);

  useEffect(() => {
    if (!open || !adapter.loadHistory) return;
    let live = true;
    adapter.loadHistory().then(
      (next) => {
        if (live) {
          setItems(next);
          setFailed(false);
        }
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [adapter, open, count, state?.revision]);

  if (!adapter.loadHistory) return null;
  return (
    <>
      <button
        className="lr-history-trigger"
        ref={trigger}
        data-tooltip={t.appliedHistory}
        aria-label={t.history}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onKeyDown={keepSpace}
        onClick={() => {
          if (open) return close();
          closeCommand();
          setFailed(false);
          setItems(undefined);
          setOpen(true);
        }}
      >
        <History aria-hidden />
        {count > 0 && <span>{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          tabIndex={-1}
          aria-label={t.appliedHistory}
          className="lr-history"
          onKeyDown={keepSpace}
        >
          <div className="lr-history-head">
            <strong>{t.appliedHistory}</strong>
            <button
              data-tooltip={t.undo + ' (⌘Z)'}
              aria-label={t.undo}
              disabled={!items?.length}
              onClick={() => onHistory('undo')}
            >
              <Undo2 />
            </button>
            <button
              data-tooltip={t.redo + ' (⇧⌘Z)'}
              aria-label={t.redo}
              disabled={!items?.length}
              onClick={() => onHistory('redo')}
            >
              <Redo2 />
            </button>
            <button aria-label={t.close} onClick={close}>
              <X />
            </button>
          </div>
          {failed ? (
            <p role="alert">{t.historyFailed}</p>
          ) : items ? (
            <HistoryList items={items} locale={locale} />
          ) : (
            <p role="status">{t.loading}</p>
          )}
        </div>
      )}
    </>
  );
}
