import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, type ReactNode } from 'react';
import {
  Columns2,
  LayoutGrid,
  PanelLeft,
  Undo2,
  Redo2,
  Sun,
  Moon,
  SquareDashed,
  Download,
  Sparkles,
  Plus,
  Check,
  X,
  Images,
  GalleryHorizontalEnd,
} from 'lucide-react';
import { useFocusMasks } from './Focus.js';
import { createDefaultRecipe, type ExportPrefill } from '@lookroom/core';
import { editableVariant } from '@lookroom/cli/contract';
import type { StudioAdapter } from './adapter.js';
import { i18n, variantName, type Locale } from './i18n.js';
import { useWorkspace } from './workspace.js';
import { createStudioRenderer, type Frames } from './renderer.js';
import { useTooltips } from './useTooltips.js';
import { VariantRename } from './VariantRename.js';
import { Compare, Grid, Picture, VariantMenu, ContextMenu } from './Compare.js';
import { Inspector } from './Inspector.js';
import { CommandDock } from './Command.js';
import { HistoryPopover } from './History.js';
import { useCommand } from './useCommand.js';
import { ExportDialog } from './Export.js';
import { shortcut } from './controls.js';
function Thumbnail({ adapter, id }: { adapter: StudioAdapter; id: string }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    let live = true,
      url: string;
    adapter
      .loadThumbnail(id)
      .then((blob) => {
        if (live) set((url = URL.createObjectURL(blob)));
      })
      .catch(() => set(undefined));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, adapter]);
  return src ? <img src={src} alt="" /> : <Images />;
}
export interface HeaderContext extends Pick<ReturnType<typeof useWorkspace>, 'state' | 'run' | 'notify'> {
  locale: Locale;
  theme: 'light' | 'dark';
}
function preference(key: string) {
  try {
    return globalThis.localStorage?.getItem(key);
  } catch {
    return null;
  }
}
export interface StudioProps {
  adapter: StudioAdapter;
  extraHeaderSlot?: ReactNode | ((context: HeaderContext) => ReactNode);
  extraPanelSlot?: ReactNode;
  extraCommandSlot?: (context: HeaderContext) => ReactNode;
}
const original = createDefaultRecipe();
export function LookroomStudio({ adapter, extraHeaderSlot, extraPanelSlot, extraCommandSlot }: StudioProps) {
  const studioRoot = useRef<HTMLElement>(null);
  useTooltips(studioRoot);
  const [locale, language] = useState<Locale>(() => (preference('lookroom.locale') === 'en' ? 'en' : 'ko'));
  const [dark, theme] = useState(() => preference('lookroom.theme') === 'dark');
  const [film, toggleFilm] = useState(() => globalThis.innerWidth > 1020),
    [safe, guide] = useState(false),
    [sync, exposure] = useState(false);
  const [modal, show] = useState<ExportPrefill>(),
    [hover, preview] = useState<string>(),
    [hold, press] = useState(false),
    [split, move] = useState(0.5);
  const [frames, paint] = useState<Frames>(new Map()),
    [badImage, bad] = useState(false);
  const t = i18n[locale],
    { state, select, edit, run, notify, refresh, catalog, toast, failed, fail, settled } = useWorkspace(
      adapter,
      t,
    );
  const context: HeaderContext = { state, run, notify, locale, theme: dark ? 'dark' : 'light' };
  const command = useCommand({
    adapter,
    state,
    run,
    notify,
    locale,
    openExport: show,
    closeExport: () => show(undefined),
    apply(action) {
      switch (action.type) {
        case 'theme':
          theme(action.value === 'dark');
          return () => theme(dark);
        case 'locale':
          language(action.value);
          return () => language(locale);
        case 'safeGuide':
          guide(action.value === 'toggle' ? !safe : action.value === '1:1');
          return () => guide(safe);
        case 'filmstrip':
          toggleFilm(action.value === 'toggle' ? !film : action.value);
          return () => toggleFilm(film);
      }
    },
  });
  const photo = state?.photos.find((p) => p.id === state.activePhotoId),
    photoId = photo?.id;
  const variants = useMemo(
    () => state?.variants.filter((v) => v.photoId === photoId) ?? [],
    [state?.variants, photoId],
  );
  const active = variants.find((v) => v.id === state?.activeVariantId);
  const editableIds = useMemo(() => variants.filter(editableVariant).map((v) => v.id), [variants]);
  const [selection, setSelection] = useState<{ ids: string[]; anchor?: string }>();
  useLayoutEffect(() => {
    setSelection(undefined);
  }, [photoId]);
  useLayoutEffect(() => {
    if (selection && (!editableIds.length || selection.ids.some((id) => !editableIds.includes(id))))
      setSelection(undefined);
  }, [editableIds, selection]);
  function stripClick(event: React.MouseEvent, id?: string) {
    if (!selection && !event.shiftKey && !event.metaKey && !event.ctrlKey) return choose(id ?? null);
    if (!id || !editableIds.includes(id)) return;
    preview(undefined);
    const ids = selection?.ids ?? [];
    if (event.shiftKey) {
      const anchor = selection?.anchor ?? active?.id;
      const from = anchor ? editableIds.indexOf(anchor) : -1;
      const to = editableIds.indexOf(id);
      const range = from < 0 ? [id] : editableIds.slice(Math.min(from, to), Math.max(from, to) + 1);
      setSelection({
        ids: event.metaKey || event.ctrlKey ? [...new Set([...ids, ...range])] : range,
        anchor: from < 0 ? id : anchor,
      });
    } else {
      setSelection({ ids: ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id], anchor: id });
    }
  }
  function deleteSelected() {
    const ids = selection?.ids;
    if (!ids?.length) return;
    setSelection(undefined);
    run(
      () => adapter.deleteVariants(ids),
      () => notify(ids.length === 1 ? t.deleted : t.bulkDeleted.replace('{n}', String(ids.length))),
    );
  }
  // Wait for the renderer's first matching pass, rather than pulsing over the previous frame.
  const applied =
    command.applied && (!active || frames.get(active.id)?.key === JSON.stringify(active.recipe));
  const left = variants.find((v) => v.id === state?.compareTarget),
    right = hover ? variants.find((v) => v.id === hover) : active;
  const grid = state?.compareMode === 'grid';
  const subject = useFocusMasks(adapter, photoId, variants, active, edit);
  const [overlay, setOverlay] = useState(false);
  const [picking, setPicking] = useState(false);
  const focusMode = active?.recipe.effects.focus.mode;
  useEffect(() => {
    if (grid || !focusMode || focusMode === 'off') {
      setPicking(false);
      setOverlay(false);
    }
  }, [grid, focusMode]);
  const previousFocus = useRef({ photoId, id: active?.id });
  useEffect(() => {
    const previous = previousFocus.current;
    previousFocus.current = { photoId, id: active?.id };
    // The first saved edit replaces the temporary draft ID on the same photo.
    if (previous.photoId === photoId && previous.id === 'draft' && active) return;
    setPicking(false);
    setOverlay(false);
  }, [photoId, active?.id]);
  function showOverlay(enabled: boolean) {
    if (enabled && grid) mode(false);
    setOverlay(enabled);
  }
  function pick(enabled: boolean) {
    if (enabled && grid) mode(false);
    setPicking(enabled);
  }
  const [menu, setMenu] = useState<{
    id: string;
    x: number;
    y: number;
    anchor: HTMLElement;
    kind: 'photo' | 'variant';
    renaming?: boolean;
  }>();
  const closeMenu = useCallback(() => setMenu(undefined), []);
  function openMenu(event: React.MouseEvent, id: string, kind: 'photo' | 'variant' = 'variant') {
    event.preventDefault();
    preview(undefined);
    setMenu({ id, kind, x: event.clientX, y: event.clientY, anchor: event.currentTarget as HTMLElement });
  }
  const target =
    menu?.kind === 'variant'
      ? menu.id === 'draft'
        ? active
        : variants.find((v) => v.id === menu.id)
      : undefined;
  const photoTarget = menu?.kind === 'photo' ? state?.photos.find((p) => p.id === menu.id) : undefined;
  useEffect(() => {
    if (menu && !target && !photoTarget) closeMenu();
  }, [menu, target, photoTarget, closeMenu]);
  function removePhoto(id: string) {
    closeMenu();
    command.show(false);
    command.dismiss();
    run(
      () => adapter.removePhoto!(id),
      () => notify(t.photoRemoved),
    );
  }
  const renderer = useRef<ReturnType<typeof createStudioRenderer> | undefined>(undefined);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = strip.current,
      tile = row?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
    if (row && tile) {
      const outside = tile.getBoundingClientRect().right - row.getBoundingClientRect().right;
      if (outside > 0) row.scrollLeft += outside + 10;
      else if (tile.getBoundingClientRect().left < row.getBoundingClientRect().left)
        row.scrollLeft += tile.getBoundingClientRect().left - row.getBoundingClientRect().left - 10;
    }
  }, [active?.id]);
  const picker = useRef<HTMLInputElement>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    try {
      localStorage.setItem('lookroom.locale', locale);
      localStorage.setItem('lookroom.theme', dark ? 'dark' : 'light');
    } catch {
      /* Session-only preferences */
    }
  }, [locale, dark]);
  useEffect(() => {
    paint(new Map());
    bad(false);
    preview(undefined);
    if (!photoId) return;
    const r = (renderer.current = createStudioRenderer(adapter, photoId, paint, (e) => {
      bad(true);
      fail(e);
    }));
    return () => {
      r.dispose();
      renderer.current = undefined;
    };
  }, [photoId, adapter]);
  useEffect(() => {
    renderer.current?.request(
      variants,
      grid ? variants.map((v) => v.id) : [left?.id ?? '', right?.id ?? ''],
      subject.masks,
      overlay ? active?.id : undefined,
    );
  }, [adapter, photoId, variants, grid, left?.id, right?.id, subject.masks, overlay, active?.id]);
  useEffect(() => {
    move(state?.split ?? 0.5);
  }, [state?.split]);
  useEffect(() => () => clearTimeout(timer.current), [photoId]);
  function position(x: number) {
    move(x);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => run(() => adapter.select({ split: x })), 300);
  }
  function mode(toGrid: boolean) {
    preview(undefined);
    select({ compareMode: toGrid ? 'grid' : 'split' });
  }
  function choose(id: string | null) {
    if (id === 'draft') return;
    preview(undefined);
    select({
      activeVariantId: id,
      compareMode: 'split',
      compareTarget: left?.id === id ? 'original' : state?.compareTarget,
    });
  }
  function history(action: 'undo' | 'redo') {
    if (action === 'undo' && command.undo) return command.undo();
    run(() => adapter.history(action));
  }
  function exportDialog() {
    command.dismiss();
    show({});
  }
  function addFiles(files: FileList | null) {
    if (!files?.length || !adapter.addPhotos) return;
    // The browser clears the live FileList when the input resets or a drop ends.
    const photos = Array.from(files);
    run(async () => {
      try {
        return await adapter.addPhotos!(photos);
      } catch {
        notify(t.unsupported);
        return adapter.loadState();
      }
    });
  }
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      const el = e.target as HTMLElement;
      if (!state || modal || menu || e.defaultPrevented || el.isContentEditable) return;
      const key = shortcut(e, command.open ? 'DIALOG' : el.tagName);
      if (!photo && (!state.historyCount || (key !== 'undo' && key !== 'redo'))) return;
      if (selection && !command.open && !el.matches('input, textarea, select')) {
        const cancel = e.key === 'Escape';
        if (cancel || (selection.ids.length && (e.key === 'Delete' || e.key === 'Backspace'))) {
          e.preventDefault();
          if (cancel) setSelection(undefined);
          else if (!e.repeat) deleteSelected();
          return;
        }
      }
      if (picking && e.key === 'Escape' && !command.open) {
        setPicking(false);
        return;
      }
      if (key === 'command' && adapter.runCommand) {
        e.preventDefault();
        if ((!command.busy || command.open) && !e.repeat) command.show(!command.open);
        return;
      }
      if (command.open) return;
      if (!key) return;
      e.preventDefault();
      if (e.repeat) return;
      if (key === 'hold') press(true);
      else if (key === 'g') mode(!grid);
      else if (key === 'c') {
        const other = variants.find((v) => v !== active && v.id !== 'draft');
        select({
          compareMode: 'split',
          compareTarget: left ? 'original' : (other?.id ?? 'original'),
          ...(!active && variants.length > 1 ? { activeVariantId: variants[1].id } : {}),
        });
      } else if (key === 'export') exportDialog();
      else if (key === 'undo' || key === 'redo') history(key);
      else if (variants[+key - 1]) choose(variants[+key - 1].id);
    }
    function up(e: KeyboardEvent) {
      if (e.key === ' ' || e.key === '\\') press(false);
    }
    function blur() {
      press(false);
    }
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  });
  return (
    <section
      ref={studioRoot}
      className={'lr' + (dark ? ' lr-dark' : '') + (film ? ' lr-open' : '')}
      lang={locale}
      onDragOver={(e) => {
        if (adapter.addPhotos) e.preventDefault();
      }}
      onDrop={(e) => {
        if (adapter.addPhotos) {
          e.preventDefault();
          addFiles(e.dataTransfer.files);
        }
      }}
    >
      <header>
        <div className="lr-tools">
          <button
            aria-label={t.film}
            aria-pressed={film && !!photo}
            disabled={!photo}
            onClick={() => toggleFilm(!film)}
          >
            <PanelLeft />
          </button>
          <b className="lr-brand">
            <GalleryHorizontalEnd />
            {t.brand}
          </b>
          <span className="lr-count">
            <Images />
            {state?.photos.length ?? 0} {t.photos}
          </span>
        </div>
        <div className="lr-tools">
          <div className="lr-segment">
            <button
              aria-label={t.split}
              data-tooltip={t.splitTip}
              aria-pressed={!grid}
              disabled={!photo}
              onClick={() => mode(false)}
            >
              <Columns2 />
              <span>{t.split}</span>
            </button>
            <button
              aria-label={t.grid}
              data-tooltip={t.gridTip}
              aria-pressed={grid}
              disabled={!photo}
              onClick={() => mode(true)}
            >
              <LayoutGrid />
              <span>{t.grid}</span>
            </button>
          </div>
          <button
            aria-label={t.safe}
            disabled={!photo || grid}
            aria-pressed={safe}
            onClick={() => guide(!safe)}
          >
            <SquareDashed />
            1:1
          </button>
        </div>
        <div className="lr-tools">
          <button
            aria-label={t.undo}
            data-tooltip={t.undo + ' (⌘Z)'}
            disabled={!photo && !state?.historyCount}
            onClick={() => history('undo')}
          >
            <Undo2 />
          </button>
          <button
            aria-label={t.redo}
            data-tooltip={t.redo + ' (⇧⌘Z)'}
            disabled={!photo && !state?.historyCount}
            onClick={() => history('redo')}
          >
            <Redo2 />
          </button>
          {adapter.loadHistory && (
            <HistoryPopover
              adapter={adapter}
              state={state}
              locale={locale}
              onHistory={history}
              commandOpen={command.open}
              closeCommand={() => command.show(false)}
            />
          )}
          <button aria-label={dark ? t.lightTheme : t.darkTheme} onClick={() => theme(!dark)}>
            {dark ? <Sun /> : <Moon />}
          </button>
          <button
            className="lr-language"
            aria-label={t.languageTip}
            onClick={() => language(locale === 'en' ? 'ko' : 'en')}
          >
            <span aria-current={locale === 'ko'}>{t.ko}</span> /{' '}
            <span aria-current={locale === 'en'}>{t.en}</span>
          </button>
          {typeof extraHeaderSlot === 'function' ? extraHeaderSlot(context) : extraHeaderSlot}
          {adapter.runCommand && (
            <button
              className="lr-command-trigger"
              aria-haspopup="dialog"
              aria-expanded={command.open}
              aria-label={t.chat}
              data-tooltip={t.chat + ' (⌘K / Ctrl+K)'}
              disabled={!photo || command.busy}
              onClick={() => command.show(!command.open)}
            >
              <Sparkles />
              <span>{t.chat}</span>
              <kbd>⌘K</kbd>
            </button>
          )}
          <button className="lr-primary" aria-label={t.export} disabled={!photo} onClick={exportDialog}>
            <Download />
            <span>{t.export}</span>
          </button>
        </div>
      </header>
      {adapter.addPhotos && (
        <input
          ref={picker}
          hidden
          multiple
          type="file"
          accept="image/*"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = '';
          }}
        />
      )}
      {film && !!state?.photos.length && (
        <aside className="lr-film">
          {adapter.addPhotos && (
            <button onClick={() => picker.current?.click()}>
              <Plus />
              {t.addPhotos}
            </button>
          )}
          <div className="lr-scroll">
            {state?.photos.map((p) => (
              <div
                key={p.id}
                className="lr-film-item"
                onContextMenu={adapter.removePhoto ? (e) => openMenu(e, p.id, 'photo') : undefined}
              >
                <button
                  className="lr-tile"
                  aria-pressed={p.id === photoId}
                  data-tooltip={p.name}
                  onClick={() => {
                    select({
                      activePhotoId: p.id,
                      activeVariantId: p.activeVariantId,
                      compareTarget: 'original',
                    });
                    if (innerWidth <= 1020) toggleFilm(false);
                  }}
                >
                  <Thumbnail id={p.id} adapter={adapter} />
                  <span>{p.name}</span>
                  {p.activeVariantId && (
                    <i aria-label={t.edited}>
                      <Check />
                    </i>
                  )}
                </button>
                {adapter.removePhoto && (
                  <button
                    className="lr-remove-photo"
                    aria-label={t.removePhotoTip}
                    data-tooltip={t.removePhotoTip}
                    onClick={(e) => {
                      e.stopPropagation();
                      removePhoto(p.id);
                    }}
                  >
                    <X aria-hidden />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="lr-sync">
            <label>
              <input type="checkbox" checked={sync} onChange={(e) => exposure(e.target.checked)} />
              {t.syncExposure}
            </label>
            <button
              disabled={!photo || state!.photos.length < 2}
              onClick={() =>
                run(
                  () => adapter.syncTone(sync),
                  () => notify(t.synced),
                )
              }
            >
              {t.sync}
            </button>
          </div>
        </aside>
      )}
      {photo && state ? (
        <>
          <main>
            <div className={'lr-photo-area' + (applied ? ' lr-applied' : '')}>
              {grid ? (
                <Grid
                  activeId={active?.id}
                  variants={variants}
                  frames={frames}
                  locale={locale}
                  choose={choose}
                  openMenu={openMenu}
                  hold={hold}
                />
              ) : badImage && !frames.size ? (
                <div className="lr-loading">{t.badImage}</div>
              ) : (
                <Compare
                  key={photo.id}
                  pickPoint={
                    picking && active
                      ? (center) => {
                          void subject.target(active.recipe.effects.focus.mode, center);
                          setPicking(false);
                        }
                      : undefined
                  }
                  overlay={overlay && right?.id === active?.id}
                  {...{ photo, frames, locale, left, right, split, setSplit: position, safe, hold }}
                />
              )}
              {command.open && (
                <CommandDock
                  adapter={adapter}
                  locale={locale}
                  grid={grid}
                  catalog={catalog}
                  recipe={active?.recipe}
                  close={() => command.show(false)}
                  submit={command.submit}
                  pending={command.pending}
                >
                  {extraCommandSlot?.(context)}
                </CommandDock>
              )}
            </div>
            <div ref={strip} className="lr-strip" onMouseLeave={() => preview(undefined)}>
              {[undefined, ...variants].map((v) => (
                <button
                  key={v?.id ?? 'original'}
                  data-tooltip={variantName(v, locale)}
                  className="lr-tile"
                  onContextMenu={v ? (e) => openMenu(e, v.id) : undefined}
                  disabled={!!selection && (!v || !editableVariant(v))}
                  aria-pressed={selection ? !!v && selection.ids.includes(v.id) : active === v}
                  onMouseEnter={() => !selection && preview(v?.id ?? 'original')}
                  onMouseLeave={() => preview(undefined)}
                  onClick={(e) => stripClick(e, v?.id)}
                >
                  <Picture image={frames.get(v?.id ?? 'original')?.image} />
                  {selection && v && editableVariant(v) && (
                    <i className="lr-variant-check" aria-hidden>
                      {selection.ids.includes(v.id) && <Check />}
                    </i>
                  )}
                  <span>{variantName(v, locale)}</span>
                </button>
              ))}
              <button
                className="lr-add"
                aria-label={t.variant}
                onClick={() =>
                  run(() =>
                    adapter.addVariant(
                      active && active.id !== 'draft' ? { duplicateOf: active.id } : { name: t.new },
                    ),
                  )
                }
              >
                <Plus />
                {t.variant}
              </button>
            </div>
            <footer>
              {selection ? (
                <div className="lr-selection">
                  <span role="status">
                    {selection.ids.length
                      ? t.selectionCount.replace('{n}', String(selection.ids.length))
                      : t.pickVariants}
                  </span>
                  <button onClick={() => setSelection({ ids: editableIds })}>{t.selectAll}</button>
                  <button className="lr-delete" disabled={!selection.ids.length} onClick={deleteSelected}>
                    {t.delete}
                  </button>
                  <button onClick={() => setSelection(undefined)}>{t.cancel}</button>
                </div>
              ) : (
                <>
                  <span>{t.compare}</span>
                  <select
                    value={left?.id ?? 'original'}
                    aria-label={t.left}
                    onChange={(e) => select({ compareTarget: e.target.value, compareMode: 'split' })}
                  >
                    <option value="original">{t.original}</option>
                    {variants
                      .filter((v) => v !== active)
                      .map((v) => (
                        <option key={v.id} value={v.id}>
                          {variantName(v, locale)}
                        </option>
                      ))}
                  </select>
                  {t.versus}
                  <select
                    value={active?.id ?? ''}
                    aria-label={t.right}
                    onChange={(e) => choose(e.target.value || null)}
                  >
                    <option value="">{t.original}</option>
                    {variants.map((v) => (
                      <option key={v.id} value={v.id}>
                        {variantName(v, locale)}
                      </option>
                    ))}
                  </select>
                  {editableIds.length >= 2 && (
                    <button className="lr-select-variants" onClick={() => setSelection({ ids: [] })}>
                      {t.selectVariants}
                    </button>
                  )}
                  <small>{t.hold}</small>
                </>
              )}
            </footer>
          </main>
          <Inspector
            {...{
              locale,
              photo,
              active,
              recipe: active?.recipe ?? original,
              subject,
              picking,
              pick,
              overlay,
              showOverlay,
              edit,
              add: (recipe) => run(() => adapter.addVariant({ photoId, recipe })),
              catalog,
              adapter,
              notify,
              refresh,
              extra: extraPanelSlot,
            }}
          />
          {modal && (
            <ExportDialog
              t={t}
              close={() => {
                show(undefined);
                command.dismiss();
              }}
              prefill={modal}
              adapter={adapter}
              photo={photo.id}
              photoCount={state.photos.length}
              settled={settled}
            >
              {command.toast}
            </ExportDialog>
          )}
        </>
      ) : (
        <div className="lr-loading">
          {failed ? (
            t.failed
          ) : !state ? (
            t.loading
          ) : adapter.addPhotos ? (
            <button onClick={() => picker.current?.click()}>
              <Plus />
              {t.drop}
            </button>
          ) : (
            t.empty
          )}
        </div>
      )}
      {menu && photoTarget && (
        <ContextMenu x={menu.x} y={menu.y} close={closeMenu}>
          <button role="menuitem" onClick={() => removePhoto(photoTarget.id)}>
            {t.removePhoto}
          </button>
        </ContextMenu>
      )}
      {menu?.renaming && target && (
        <VariantRename
          anchor={menu.anchor}
          initial={variantName(target, locale)}
          locale={locale}
          close={closeMenu}
          commit={(name) => {
            if (name !== target.name) run(() => adapter.updateVariant(target.id, { name, recipe: {} }));
          }}
        />
      )}
      {menu && !menu.renaming && target && (
        <VariantMenu
          x={menu.x}
          y={menu.y}
          locale={locale}
          close={closeMenu}
          pending={target.id === 'draft'}
          rename={() => {
            setSelection(undefined);
            setMenu({ ...menu, renaming: true });
          }}
          duplicate={() => {
            closeMenu();
            run(() => adapter.addVariant({ duplicateOf: target.id }));
          }}
          remove={() => {
            closeMenu();
            run(
              () => adapter.deleteVariant(target.id),
              () => notify(t.deleted),
            );
          }}
        />
      )}
      {!modal && command.toast}
      {toast && !command.toast && (
        <div className="lr-toast" role="status">
          {toast}
        </div>
      )}
    </section>
  );
}
