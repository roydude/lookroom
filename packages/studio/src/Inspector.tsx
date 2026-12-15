import { useState, useRef, useEffect, type PointerEvent, type ReactNode } from 'react';
import { RotateCcw, Search, ScanLine, Plus } from 'lucide-react';
import {
  channels,
  curves,
  wheels,
  clamp,
  createDefaultRecipe,
  getCapabilities,
  mergeRecipe,
  validateRecipe,
  type Recipe,
  type RecipePatch,
} from '@lookroom/core';
import type { CatalogEntry, Variant, Photo } from '@lookroom/cli/contract';
import { i18n, localizedName, diagnosisItems, summary, type Locale, type Labels } from './i18n.js';
import { mood, actions, nudge } from './controls.js';
import { FocusControls, type FocusProps } from './Focus.js';
import { Slider } from './Slider.js';
import type { StudioAdapter, Format } from './adapter.js';
const defaults = createDefaultRecipe(),
  bounds = getCapabilities().parameters;
type Edit = (recipe: Recipe) => void;
type Props = FocusProps & {
  locale: Locale;
  photo: Photo;
  active?: Variant;
  recipe: Recipe;
  edit: Edit;
  add: Edit;
  catalog: CatalogEntry[];
  adapter: StudioAdapter;
  notify: (message: string) => void;
  refresh: () => void;
  extra?: ReactNode;
};
function xy(e: PointerEvent<Element>) {
  const box = e.currentTarget.getBoundingClientRect();
  return [clamp((e.clientX - box.left) / box.width, 0, 1), clamp((e.clientY - box.top) / box.height, 0, 1)];
}
function Pad({ t, recipe, edit }: { t: Labels; recipe: Recipe; edit: Edit }) {
  const [pad, set] = useState({ base: recipe, x: 0, y: 0, result: recipe });
  const { base, x, y } =
    pad.result === recipe || JSON.stringify(pad.result) === JSON.stringify(recipe)
      ? pad
      : { base: recipe, x: 0, y: 0 };
  function move(x: number, y: number) {
    x = clamp(x, -1, 1);
    y = clamp(y, -1, 1);
    const result = mood(base, x, y);
    set({ x, y, base, result });
    edit(result);
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    const [a, b] = xy(e);
    move(a * 2 - 1, 1 - b * 2);
  }
  return (
    <>
      <div className="lr-row">
        <b>{t.mood}</b>
        <button aria-label={t.resetMood} onClick={() => move(0, 0)}>
          <RotateCcw />
        </button>
      </div>
      <div
        className="lr-pad"
        tabIndex={0}
        role="group"
        aria-label={t.mood}
        onKeyDown={(e) => {
          if (e.key.startsWith('Arrow')) {
            e.preventDefault();
            move(
              x + (e.key === 'ArrowLeft' ? -0.05 : e.key === 'ArrowRight' ? 0.05 : 0),
              y + (e.key === 'ArrowUp' ? 0.05 : e.key === 'ArrowDown' ? -0.05 : 0),
            );
          }
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e);
        }}
      >
        <span>{t.lighten}</span>
        <span>{t.cool}</span>
        <span>{t.warm}</span>
        <span>{t.moody}</span>
        <i style={{ left: 50 + 50 * x + '%', top: 50 - 50 * y + '%' }} />
      </div>
      <div className="lr-wrap">
        {actions.map((k) => (
          <button key={k} onClick={() => edit(nudge(recipe, k))}>
            {k === 'level' && recipe.geometry.straighten ? t.clearLevel : t[k]}
          </button>
        ))}
      </div>
    </>
  );
}
type Curve = Recipe['curves']['luma'];
function CurveEditor({ t, points, change }: { t: Labels; points: Curve; change: (points: Curve) => void }) {
  const drag = useRef(-1);
  function update(i: number, x: number, y: number) {
    const p = structuredClone(points);
    const lo = i ? p[i - 1][0] + 0.00001 : 0,
      hi = i < p.length - 1 ? p[i + 1][0] - 0.00001 : 1;
    p[i] = [lo <= hi && i && i < p.length - 1 ? clamp(x, lo, hi) : p[i][0], clamp(y, 0, 1)];
    change(p);
  }
  function remove(i: number) {
    change(i <= 0 || i === points.length - 1 ? defaults.curves.luma : points.filter((_, j) => j !== i));
  }
  return (
    <>
      <svg
        className="lr-curve"
        viewBox="0 0 200 200"
        aria-label={t.curves}
        onPointerDown={(e) => {
          const [x, y] = xy(e);
          let i = points.findIndex(([a, b]) => Math.hypot(x - a, 1 - y - b) < 0.04);
          if (i < 0) {
            if (points.length >= 256 || points.some(([a]) => Math.abs(a - x) < 0.00001)) return;
            i = points.filter(([a]) => a < x).length;
            const p = points.slice();
            p.splice(i, 0, [x, 1 - y]);
            change(p);
          }
          drag.current = i;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current >= 0 && e.currentTarget.hasPointerCapture(e.pointerId)) {
            const [x, y] = xy(e);
            update(drag.current, x, 1 - y);
          }
        }}
        onDoubleClick={() => remove(drag.current)}
      >
        <path d="M0 200L200 0" stroke="currentColor" opacity=".3" />
        <polyline
          points={points.map(([x, y]) => [x * 200, 200 - y * 200].join(',')).join(' ')}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
        {points.map(([x, y], i) => (
          <circle
            key={i}
            cx={x * 200}
            cy={200 - y * 200}
            r="4"
            tabIndex={0}
            aria-label={t.point + ' ' + (i + 1)}
            onKeyDown={(e) => {
              if (e.key === 'Delete' || e.key === 'Backspace') remove(i);
              if (e.key.startsWith('Arrow')) {
                e.preventDefault();
                update(
                  i,
                  x + (e.key === 'ArrowLeft' ? -0.01 : e.key === 'ArrowRight' ? 0.01 : 0),
                  y + (e.key === 'ArrowUp' ? 0.01 : e.key === 'ArrowDown' ? -0.01 : 0),
                );
              }
            }}
          />
        ))}
      </svg>
      <small>{t.curveHelp}</small>
    </>
  );
}
const colors = ['#db403d', '#f08c30', '#e4c733', '#4aa861', '#20bbba', '#387fdd', '#8754cd', '#ce4ea8'];
function Pro(props: Props & { upload: () => void }) {
  const { recipe: r, edit, catalog, locale, upload } = props;
  const t = i18n[locale];
  const [channel, setChannel] = useState<(typeof channels)[number]>('orange'),
    [curve, setCurve] = useState<(typeof curves)[number]>('luma');
  const focusPanel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (props.subject.state.status === 'needs-download' && focusPanel.current) {
      focusPanel.current.open = true;
      focusPanel.current.scrollIntoView({ block: 'nearest' });
    }
  }, [props.subject.state.status]);
  const patch = (p: RecipePatch) => edit(mergeRecipe(r, p));
  function sliders(group: string, keys: (keyof Labels)[], labels = keys) {
    const read = (obj: Recipe, key: string) =>
      [...group.split('.'), key].reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], obj) as number;
    return keys.map((k, i) => {
      const { min, max } = bounds[group + '.' + k];
      return (
        <Slider
          key={k}
          label={t[labels[i]]}
          min={k === 'straighten' ? -15 : min}
          max={k === 'straighten' ? 15 : max}
          value={read(r, k)}
          step={k === 'exposure' ? 0.01 : k === 'straighten' ? 0.1 : 1}
          reset={read(defaults, k)}
          onChange={(v) =>
            patch(group.split('.').reduceRight((o, key) => ({ [key]: o }), { [k]: v } as RecipePatch))
          }
        />
      );
    });
  }
  const luts = catalog.filter((c) => c.kind === 'lut');
  return (
    <>
      <details>
        <summary>{t.light}</summary>
        {sliders('light', ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks'])}
      </details>
      <details>
        <summary>{t.color}</summary>
        {sliders('color', ['temperature', 'tint', 'vibrance', 'saturation'])}
      </details>
      <details>
        <summary>{t.hsl}</summary>
        <div className="lr-row lr-dots">
          {channels.map((k, i) => (
            <button
              key={k}
              aria-label={t[k]}
              style={{ backgroundColor: colors[i] }}
              aria-pressed={channel === k}
              onClick={() => setChannel(k)}
            />
          ))}
        </div>
        {sliders('hsl.' + channel, ['h', 's', 'l'])}
      </details>
      <details>
        <summary>{t.curves}</summary>
        <div className="lr-row">
          {curves.map((k) => (
            <button key={k} aria-pressed={k === curve} onClick={() => setCurve(k)}>
              {t[k]}
            </button>
          ))}
          <button aria-label={t.reset} onClick={() => patch({ curves: { [curve]: defaults.curves[curve] } })}>
            <RotateCcw />
          </button>
        </div>
        <CurveEditor
          t={t}
          points={r.curves[curve]}
          change={(points) => patch({ curves: { [curve]: points } })}
        />
      </details>
      <details>
        <summary>{t.grading}</summary>
        {wheels.map((k) => {
          const { hue, sat, lum } = r.colorGrading[k],
            angle = (hue * Math.PI) / 180;
          function drag(e: PointerEvent<HTMLDivElement>) {
            const [x, y] = xy(e),
              hue = ((Math.atan2(y - 0.5, x - 0.5) * 180) / Math.PI + 360) % 360,
              sat = Math.min(100, Math.hypot(x - 0.5, y - 0.5) * 200);
            patch({ colorGrading: { [k]: { hue: Math.round(hue), sat: Math.round(sat) } } });
          }
          return (
            <div key={k}>
              <b>{t[k]}</b>
              <div className="lr-grade">
                <div
                  className="lr-wheel"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    drag(e);
                  }}
                  onPointerMove={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e);
                  }}
                >
                  <i
                    style={{
                      left: 50 + sat * 0.5 * Math.cos(angle) + '%',
                      top: 50 + sat * 0.5 * Math.sin(angle) + '%',
                    }}
                  />
                </div>
                <div>
                  {(['hue', 'sat', 'lum'] as const).map((key, i) => (
                    <Slider
                      key={key}
                      label={[t.h, t.s, t.l][i]}
                      value={[hue, sat, lum][i]}
                      min={i === 2 ? -100 : 0}
                      max={i ? 100 : 360}
                      onChange={(v) => patch({ colorGrading: { [k]: { [key]: v } } })}
                    />
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </details>
      <details ref={focusPanel}>
        <summary>{t.focus}</summary>
        <FocusControls {...props} pro />
      </details>
      <details>
        <summary>{t.detail}</summary>
        {sliders('detail', ['texture', 'clarity', 'dehaze', 'sharpening'])}
        {sliders('effects.grain', ['amount', 'size'], ['grain', 'size'])}
        {sliders('effects.vignette', ['amount', 'midpoint', 'feather'], ['vignette', 'midpoint', 'feather'])}
      </details>
      <details>
        <summary>{t.lut}</summary>
        <div className="lr-row">
          <select
            aria-label={t.lut}
            value={r.lut.src ?? ''}
            onChange={(e) =>
              patch({ lut: { src: e.target.value || null, intensity: e.target.value ? 1 : 0 } })
            }
          >
            <option value="">{t.none}</option>
            {r.lut.src && !luts.some((c) => c.src === r.lut.src) && <option>{r.lut.src}</option>}
            {luts.map((c) => (
              <option key={c.src} value={c.src}>
                {localizedName(c, locale)}
              </option>
            ))}
          </select>
          <button onClick={upload}>{t.upload}</button>
        </div>
        <Slider
          label={t.intensity}
          value={r.lut.intensity * 100}
          min={0}
          unit="%"
          onChange={(v) => patch({ lut: { intensity: v / 100 } })}
        />
      </details>
      <details>
        <summary>{t.geometry}</summary>
        {sliders('geometry', ['straighten'])}
        <div className="lr-wrap">
          {['free', '1:1', '3:4', '4:5', '4:3', '16:9'].map((aspect) => (
            <button
              key={aspect}
              aria-pressed={r.geometry.crop.aspect === aspect}
              onClick={() => patch({ geometry: { crop: { ...defaults.geometry.crop, aspect } } })}
            >
              {aspect === 'free' ? t.free : aspect}
            </button>
          ))}
        </div>
      </details>
    </>
  );
}
export function Inspector(props: Props) {
  const { locale, photo, active, recipe, edit, add, catalog, adapter, notify, refresh, extra } = props,
    t = i18n[locale];
  const [pro, setPro] = useState(false),
    [query, search] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const items = catalog
    .filter((c) => c.kind === 'preset')
    .filter((c) =>
      [c.name, c.nameEn, ...c.tags, ...c.tagsEn]
        .join(' ')
        .normalize()
        .toLowerCase()
        .includes(query.trim().normalize().toLowerCase()),
    );
  async function load(file: File, lutOnly: boolean) {
    try {
      const content = await file.text(),
        kind = file.name.split('.').pop()?.toLowerCase();
      const imported =
        kind === 'json'
          ? validateRecipe(JSON.parse(content))
          : await adapter.importRecipe(kind === 'cube' ? 'cube' : 'xmp', content, file.name);
      if (lutOnly) edit(mergeRecipe(recipe, { lut: imported.lut }));
      else add(imported);
      refresh();
    } catch {
      notify(t.failed);
    }
  }
  async function save(format: Format) {
    try {
      const blob = new Blob([await adapter.saveRecipe(format, recipe)]);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = recipe.id + '.' + format;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch {
      notify(t.failed);
    }
  }
  function pick(accept: string) {
    input.current!.accept = accept;
    input.current!.click();
  }
  const detail = photo.analysis?.diagnosis.map((d) => d[locale]).join(' ');
  const diagItems = diagnosisItems(photo.analysis, locale);
  return (
    <aside className="lr-inspector">
      <div className="lr-fixed">
        <b>
          <ScanLine />
          {t.analysis}
        </b>
        {diagItems.length > 0 && (
          <div className="lr-diag" title={detail}>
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
        <p title={summary(active, locale)}>{summary(active, locale)}</p>
        <Slider
          label={t.amount}
          min={0}
          max={150}
          unit="%"
          reset={100}
          value={Math.round(recipe.amount * 100)}
          onChange={(v) => edit({ ...recipe, amount: v / 100 })}
        />
        <div className="lr-segment">
          <button aria-pressed={!pro} onClick={() => setPro(false)}>
            {t.easy}
          </button>
          <button aria-pressed={pro} onClick={() => setPro(true)}>
            {t.pro}
          </button>
        </div>
      </div>
      <div className="lr-scroll">
        {extra}
        {pro ? (
          <Pro {...props} upload={() => pick('.cube')} />
        ) : (
          <>
            <Pad
              t={t}
              key={active?.recipe.id === 'original' || !active ? photo.id : active.id}
              recipe={recipe}
              edit={edit}
            />
            <FocusControls {...props} />
            <div className="lr-row lr-search">
              <b>{t.presets}</b>
              <label>
                <Search />
                <input
                  type="search"
                  value={query}
                  placeholder={t.search}
                  aria-label={t.search}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            </div>
            {!items.length && <p>{t.noMatch}</p>}
            {items.map((c) => (
              <button
                className="lr-preset"
                key={c.id}
                data-tooltip={locale === 'en' ? c.summaryEn : c.summary}
                onClick={() => add(c.recipe)}
              >
                {localizedName(c, locale)}
                <Plus />
              </button>
            ))}
          </>
        )}
      </div>
      <div className="lr-row lr-utils">
        <input
          type="file"
          ref={input}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void load(f, e.target.accept === '.cube');
            e.target.value = '';
          }}
        />
        <button
          onClick={() =>
            navigator.clipboard.writeText(JSON.stringify(recipe, null, 2)).then(
              () => notify(t.copied),
              () => notify(t.failed),
            )
          }
        >
          {t.copy}
        </button>
        <button onClick={() => pick('.json,.xmp,.cube')}>{t.import}</button>
        <select aria-label={t.save} value="" onChange={(e) => save(e.target.value as Format)}>
          <option value="" disabled>
            {t.save}
          </option>
          <option value="xmp">.xmp</option>
          <option value="cube">.cube</option>
        </select>
      </div>
    </aside>
  );
}
