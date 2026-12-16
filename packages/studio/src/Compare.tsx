import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { ChevronsLeftRight, Minus, Plus, ChevronLeft, ChevronRight } from 'lucide-react';
import { clamp, summarizeRecipeChips } from '@lookroom/core';
import type { Variant, Photo } from '@lookroom/cli/contract';
import { geometryMap } from '@lookroom/engine/browser';
import type { Frames } from './renderer.js';
import { diagnosis, diagnosisItems, i18n, summary, variantName, type Locale } from './i18n.js';
import { splitKey } from './controls.js';
export function Picture({ image, style }: { image?: ImageData; style?: CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (image) ref.current!.getContext('2d')!.putImageData(image, 0, 0);
  }, [image]);
  return <canvas ref={ref} width={image?.width} height={image?.height} style={style} />;
}
type Props = {
  locale: Locale;
  photo: Photo;
  frames: Frames;
  left?: Variant;
  right?: Variant;
  split: number;
  setSplit: (x: number) => void;
  safe: boolean;
  hold: boolean;
  overlay?: boolean;
  pickPoint?: (center: [number, number]) => void;
};
export function Compare({
  locale,
  photo,
  frames,
  left,
  right,
  split,
  setSplit,
  safe,
  hold,
  pickPoint,
  overlay,
}: Props) {
  const t = i18n[locale],
    orig = frames.get('original')?.image;
  const [pressed, press] = useState(false),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    origin = useRef([0, 0, split]);
  const before = frames.get(left?.id ?? 'original')?.image ?? orig,
    after = frames.get(right?.id ?? 'original')?.image ?? orig;
  const a = variantName(left, locale),
    b = variantName(right, locale);
  const only = hold || pressed;
  const [point, setPoint] = useState<[number, number]>();
  function coordinates(e: PointerEvent<HTMLDivElement>): [number, number] {
    const box = e.currentTarget.getBoundingClientRect();
    return [clamp((e.clientX - box.left) / box.width, 0, 1), clamp((e.clientY - box.top) / box.height, 0, 1)];
  }
  function jump(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    setSplit(clamp((e.clientX - box.left) / box.width, 0, 1));
  }
  function release() {
    clearTimeout(timer.current);
    press(false);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!orig || !after) return <div className="lr-loading">{photo.error ? t.badImage : t.loading}</div>;
  const focus = right?.recipe.effects.focus;
  const map =
    pickPoint && right && (focus?.mode === 'subject' || focus?.mode === 'depth')
      ? geometryMap(orig.width, orig.height, right.recipe.geometry)
      : undefined;
  const center = focus?.center ?? [0.5, 0.5];
  const reticle = point ?? (map ? map.outputPoint(center[0], center[1]) : center);
  const tint = overlay && right && !only ? frames.get(right.id)?.overlay : undefined;
  const ratio = after.width / after.height,
    pct = Math.round((1 - split) * 100);
  const info = diagnosis(photo.analysis, locale),
    diagItems = diagnosisItems(photo.analysis, locale);
  return (
    <div className="lr-comparison" style={{ '--lr-aspect': ratio } as CSSProperties}>
      <div className="lr-stage">
        <div
          className="lr-frame"
          data-picking={pickPoint ? true : undefined}
          data-overlay={tint ? true : undefined}
          onPointerLeave={() => setPoint(undefined)}
          style={{ width: 'min(100cqw, ' + ratio * 100 + 'cqh)', aspectRatio: ratio }}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            if (pickPoint) {
              const [u, v] = coordinates(e);
              if (map) {
                const x = u * map.W - 0.5,
                  y = v * map.H - 0.5;
                pickPoint([(map.sourceX(x, y) + 0.5) / orig.width, (map.sourceY(x, y) + 0.5) / orig.height]);
              } else pickPoint([u, v]);
              setPoint(undefined);
              return;
            }
            if (tint) return;
            e.currentTarget.querySelector<HTMLElement>('[role=slider]')?.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            origin.current = [e.clientX, e.clientY, split];
            if (e.pointerType !== 'mouse')
              timer.current = setTimeout(() => {
                press(true);
                setSplit(origin.current[2]);
              }, 420);
            jump(e);
          }}
          onPointerMove={(e) => {
            if (pickPoint) return setPoint(coordinates(e));
            if (!e.currentTarget.hasPointerCapture(e.pointerId) || pressed) return;
            if (Math.hypot(e.clientX - origin.current[0], e.clientY - origin.current[1]) > 5)
              clearTimeout(timer.current);
            jump(e);
          }}
          onLostPointerCapture={release}
          onPointerCancel={release}
          onPointerUp={release}
        >
          <Picture image={after} />
          <Picture image={before} style={{ clipPath: 'inset(0 ' + (1 - split) * 100 + '% 0 0)' }} />
          {only && <Picture image={orig} style={{ objectFit: 'contain' }} />}
          {tint && <Picture image={tint} style={{ background: 'transparent' }} />}
          {safe && !only && <div className="lr-safe" />}
          {pickPoint && (
            <div
              className="lr-reticle"
              style={{
                left: reticle[0] * 100 + '%',
                top: reticle[1] * 100 + '%',
              }}
            />
          )}
          <span
            className="lr-badge"
            style={{
              opacity: only || split < 0.15 ? 0 : 1,
              maxWidth: 'min(42%, ' + (split * 100 - 7) + '%)',
            }}
          >
            {a}
          </span>
          <span
            className="lr-badge lr-right"
            style={{
              opacity: only || split > 0.85 ? 0 : 1,
              maxWidth: 'min(42%, ' + (93 - split * 100) + '%)',
            }}
          >
            {b}
          </span>
          {only && <span className="lr-badge lr-hold">{t.original}</span>}
          <div className="lr-divider" style={{ left: split * 100 + '%', opacity: only ? 0 : 1 }}>
            <div
              className="lr-handle"
              role="slider"
              tabIndex={0}
              aria-label={t.compare}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-valuetext={pct + t.showing}
              onKeyDown={(e) => {
                const x = splitKey(e.key, split, e.shiftKey);
                if (x !== undefined) {
                  e.preventDefault();
                  setSplit(x);
                }
              }}
            >
              <ChevronsLeftRight />
            </div>
          </div>
        </div>
      </div>
      <div className="lr-captions">
        {([left, right] as const).map((v, i) => (
          <div key={i}>
            <strong data-tooltip={i ? b : a}>{i ? b : a}</strong>
            {v ? (
              <>
                <p title={summary(v, locale)}>{summary(v, locale)}</p>
                <div className="lr-chips">
                  {summarizeRecipeChips(v.recipe, locale)
                    .slice(0, 3)
                    .map((chip) => (
                      <span key={chip}>{chip}</span>
                    ))}
                </div>
              </>
            ) : (
              <div className="lr-diag lr-diag-caption" title={info}>
                {diagItems.map((item) => (
                  <span key={item.label} className={'lr-diag-' + item.kind}>
                    {item.value ? (
                      <>
                        <span className="lr-diag-label">{item.label}</span>
                        <span className="lr-diag-value">{item.value}</span>
                      </>
                    ) : (
                      item.label
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
export function VariantMenu({
  x,
  y,
  locale,
  close,
  rename,
  duplicate,
  remove,
  pending,
}: {
  pending: boolean;
  x: number;
  y: number;
  locale: Locale;
  close: () => void;
  rename: () => void;
  duplicate: () => void;
  remove: () => void;
}) {
  const t = i18n[locale];
  return (
    <ContextMenu x={x} y={y} close={close} pending={pending}>
      <button role="menuitem" disabled={pending} onClick={rename}>
        {t.rename}
      </button>
      <button role="menuitem" disabled={pending} onClick={duplicate}>
        {t.duplicate}
      </button>
      <button role="menuitem" disabled={pending} className="lr-delete" onClick={remove}>
        {t.delete}
      </button>
    </ContextMenu>
  );
}
export function ContextMenu({
  x,
  y,
  close,
  pending = false,
  children,
}: {
  x: number;
  y: number;
  close: () => void;
  pending?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current!;
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = Math.max(0, Math.min(x, window.innerWidth - width - 6)) + 'px';
    menu.style.top = Math.max(0, Math.min(y, window.innerHeight - height - 6)) + 'px';
    (pending ? menu : menu.querySelector('button')!).focus({ preventScroll: true });
    function outside(e: Event) {
      if (!menu.contains(e.target as Node)) close();
    }
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('focusin', outside);
    window.addEventListener('scroll', close, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('focusin', outside);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [x, y, close, pending]);
  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      className="lr-menu"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const items = Array.from(e.currentTarget.querySelectorAll('button'));
          const index = items.indexOf(e.target as HTMLButtonElement);
          const delta = e.key === 'ArrowDown' ? 1 : -1;
          items[(index + delta + items.length) % items.length].focus();
        }
      }}
    >
      {children}
    </div>
  );
}
export function Grid({
  activeId,
  variants,
  frames,
  locale,
  choose,
  openMenu,
  hold,
}: {
  activeId?: string;
  variants: Variant[];
  frames: Frames;
  locale: Locale;
  choose: (id: string | null) => void;
  openMenu: (event: React.MouseEvent, id: string) => void;
  hold: boolean;
}) {
  const t = i18n[locale];
  const [view, set] = useState({ z: 1, x: 0, y: 0 }),
    start = useRef({ x: 0, y: 0, dx: 0, dy: 0, moved: false });
  function change(z: number, x = view.x, y = view.y) {
    z = clamp(+z.toFixed(2), 1, 3);
    const limit = (z - 1) * 50;
    set({ z, x: clamp(x, -limit, limit), y: clamp(y, -limit, limit) });
  }
  // Pack from the end so a newly added batch of four always shares a page.
  const pages = Math.max(1, Math.ceil(variants.length / 4));
  const offset = pages * 4 - variants.length;
  const activeIndex = variants.findIndex((v) => v.id === activeId);
  const activePage = activeIndex < 0 ? 0 : Math.floor((activeIndex + offset) / 4);
  const [page, setPage] = useState(activePage);
  useLayoutEffect(() => setPage(activePage), [activeId, activePage]);
  const index = Math.min(page, pages - 1);
  const first = index * 4 - offset;
  const visible: (Variant | undefined)[] = variants.slice(Math.max(0, first), first + 4);
  if (visible.length < 4) visible.unshift(undefined);
  const columns = 2;
  const rows = Math.ceil(visible.length / columns);
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = grid.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      change(view.z - Math.sign(e.deltaY) * 0.1);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });
  return (
    <div className="lr-survey">
      <div className="lr-zoom">
        {pages > 1 && (
          <>
            <button disabled={!index} aria-label={t.previous} onClick={() => setPage(index - 1)}>
              <ChevronLeft />
            </button>
            {index + 1} / {pages}
            <button disabled={index + 1 === pages} aria-label={t.next} onClick={() => setPage(index + 1)}>
              <ChevronRight />
            </button>
          </>
        )}
        <button aria-label={t.zoomOut} onClick={() => change(view.z - 0.25)}>
          <Minus />
        </button>
        <button onClick={() => change(1)}>{Math.round(view.z * 100)}%</button>
        <button aria-label={t.zoomIn} onClick={() => change(view.z + 0.25)}>
          <Plus />
        </button>
      </div>
      <div className="lr-grid" ref={grid} style={{ gridTemplateColumns: `repeat(${columns}, auto)` }}>
        {visible.map((v) => {
          const image = frames.get(hold ? 'original' : (v?.id ?? 'original'))?.image;
          const frame = image ?? frames.get('original')?.image;
          const ratio = frame ? frame.width / frame.height : 1;
          return (
            <button
              data-tooltip={variantName(hold ? undefined : v, locale)}
              aria-pressed={activeId === v?.id}
              style={{
                aspectRatio: ratio,
                width: `min((100cqw - ${(columns - 1) * 10}px) / ${columns}, (100cqh - ${(rows - 1) * 10}px) / ${rows} * ${ratio})`,
              }}
              key={v?.id ?? 'original'}
              onContextMenu={v ? (e) => openMenu(e, v.id) : undefined}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                start.current = { x: e.clientX, y: e.clientY, dx: view.x, dy: view.y, moved: false };
              }}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const s = start.current,
                  x = e.clientX - s.x,
                  y = e.clientY - s.y;
                if (Math.hypot(x, y) > 4) s.moved = true;
                change(
                  view.z,
                  s.dx + (x / e.currentTarget.clientWidth) * 100,
                  s.dy + (y / e.currentTarget.clientHeight) * 100,
                );
              }}
              onClick={(e) => {
                if (!e.detail || !start.current.moved) choose(v?.id ?? null);
              }}
            >
              <Picture
                image={image}
                style={{ transform: 'translate(' + view.x + '%,' + view.y + '%) scale(' + view.z + ')' }}
              />
              <span className="lr-badge">{variantName(hold ? undefined : v, locale)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
