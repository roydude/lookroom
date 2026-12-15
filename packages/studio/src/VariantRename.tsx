import { useLayoutEffect, useRef } from 'react';
import { i18n, type Locale } from './i18n.js';

export function VariantRename({
  anchor,
  initial,
  locale,
  close,
  commit,
}: {
  anchor: HTMLElement;
  initial: string;
  locale: Locale;
  close: () => void;
  commit: (name: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    // Overlay the tile label without nesting an input inside its button.
    const field = input.current!;
    const label = anchor.querySelector('span') ?? anchor;
    const { x, y, width, height } = label.getBoundingClientRect();
    const w = Math.min(window.innerWidth - 16, anchor.closest('.lr-grid') ? 230 : width);
    field.style.width = w + 'px';
    field.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + 'px';
    field.style.top =
      Math.max(
        8,
        Math.min(y + (height - field.offsetHeight) / 2, window.innerHeight - field.offsetHeight - 8),
      ) + 'px';
    field.focus({ preventScroll: true });
    field.select();
    function onScroll(e: Event) {
      if (e.target !== field) close();
    }
    window.addEventListener('resize', close);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [anchor, close]);
  return (
    <input
      ref={input}
      aria-label={i18n[locale].rename}
      className="lr-rename"
      defaultValue={initial}
      onBlur={close}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        event.preventDefault();
        const next = event.currentTarget.value.trim();
        close();
        if (event.key === 'Enter' && next && next !== initial) commit(next);
      }}
    />
  );
}
