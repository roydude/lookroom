import { useEffect, useId, type RefObject } from 'react';

// Delegation also covers controls contributed by the web app and dynamically opened dialogs.
export function useTooltips(root: RefObject<HTMLElement | null>) {
  const id = useId();
  useEffect(() => {
    const studio = root.current!;
    const tip = document.createElement('div');
    tip.className = 'lr-tooltip';
    tip.id = id;
    tip.role = 'tooltip';
    let owner: HTMLElement | undefined;
    function hide() {
      if (!owner) return;
      observer.disconnect();
      const descriptions = owner
        .getAttribute('aria-describedby')
        ?.split(' ')
        .filter((x) => x !== id);
      if (descriptions?.length) owner.setAttribute('aria-describedby', descriptions.join(' '));
      else owner.removeAttribute('aria-describedby');
      owner = undefined;
      tip.remove();
    }
    const observer = new MutationObserver(() => {
      if (!owner?.isConnected || !owner.getClientRects().length) hide();
    });
    function control(target: EventTarget | null) {
      return target instanceof Element
        ? target.closest<HTMLElement>('[data-tooltip], button[aria-label]')
        : null;
    }
    function show(event: PointerEvent | FocusEvent) {
      const element = control(event.target);
      if (!element || owner === element || ('pointerType' in event && event.pointerType === 'touch')) return;
      if (event.type === 'focusin' && !element.matches(':focus-visible')) return;
      const label = element.dataset.tooltip ?? element.getAttribute('aria-label');
      if (!label) return;
      hide();
      owner = element;
      tip.textContent = label;
      // A modal dialog is in the browser top layer, above any z-index in the page.
      (owner.closest('dialog') ?? studio).append(tip);
      owner.setAttribute(
        'aria-describedby',
        [owner.getAttribute('aria-describedby'), id].filter(Boolean).join(' '),
      );
      const rect = element.getBoundingClientRect();
      const { width, height } = tip.getBoundingClientRect();
      const x = rect.left + (rect.width - width) / 2;
      const y = rect.top >= height + 16 ? rect.top - height - 8 : rect.bottom + 8;
      tip.style.left = Math.max(8, Math.min(x, window.innerWidth - width - 8)) + 'px';
      tip.style.top = Math.max(8, Math.min(y, window.innerHeight - height - 8)) + 'px';
      observer.observe(studio, { childList: true, subtree: true });
    }
    function leave(event: PointerEvent | FocusEvent) {
      if (control(event.target) === owner && control(event.relatedTarget) !== owner) hide();
    }
    const abort = new AbortController();
    const options = { capture: true, signal: abort.signal };
    studio.addEventListener('pointerover', show, options);
    studio.addEventListener('pointerout', leave, options);
    studio.addEventListener('focusin', show, options);
    studio.addEventListener('focusout', leave, options);
    studio.addEventListener('pointerdown', hide, options);
    studio.addEventListener('keydown', hide, options);
    window.addEventListener('scroll', hide, options);
    window.addEventListener('resize', hide, options);
    window.addEventListener('blur', hide, options);
    return () => {
      hide();
      abort.abort();
    };
  }, [id, root]);
}
