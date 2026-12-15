import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, LoaderCircle, Plus, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react';
import {
  agentProviders,
  createDefaultRecipe,
  mergeRecipe,
  isShortcutPhrase,
  parseLocalCommand,
  promotionCandidates,
  summarizeRecipeChips,
  type CommandShortcut,
  type Recipe,
  type ShortcutDictionary,
  type ShortcutUpdate,
  type UiAction,
} from '@lookroom/core';
import type { AgentSettings, AgentStatus, CatalogEntry } from '@lookroom/cli/contract';
import type { StudioAdapter } from './adapter.js';
import { i18n, type Labels, type Locale } from './i18n.js';

const providerNames = { codex: 'Codex', antigravity: 'Antigravity', claude: 'Claude', smart: 'Local Smart' };

function AgentPriority({
  status: { order, disabled, installed },
  busy,
  save,
  t,
}: {
  status: AgentStatus;
  busy: boolean;
  save(settings: AgentSettings): void;
  t: Labels;
}) {
  function move(index: number, offset: number) {
    const next = [...order];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    save({ order: next, disabled });
  }
  return (
    <section className="lr-priority" aria-label={t.aiPriority}>
      <div className="lr-row">
        <small>{t.priorityHint}</small>
        <button disabled={busy} onClick={() => save({ order: [...agentProviders], disabled: [] })}>
          {t.resetPriority}
        </button>
      </div>
      {order.map((provider, index) => {
        const name = providerNames[provider];
        const ready = installed.includes(provider);
        const enabled = !disabled.includes(provider);
        return (
          <div className="lr-provider-row" key={provider}>
            <span className="lr-rank">{index + 1}</span>
            <span>{name}</span>
            <span className="lr-install" data-ready={ready}>
              {ready ? t.installed : t.notInstalled}
            </span>
            <button
              aria-label={name + ' ' + t.moveUp}
              data-tooltip={t.moveUp}
              disabled={busy || index === 0}
              onClick={() => move(index, -1)}
            >
              <ArrowUp />
            </button>
            <button
              aria-label={name + ' ' + t.moveDown}
              data-tooltip={t.moveDown}
              disabled={busy || index === order.length - 1}
              onClick={() => move(index, 1)}
            >
              <ArrowDown />
            </button>
            <button
              role="switch"
              aria-label={t.useProvider.replace('{name}', name)}
              aria-checked={enabled}
              disabled={busy}
              onClick={() =>
                save({
                  order,
                  disabled: enabled ? [...disabled, provider] : disabled.filter((p) => p !== provider),
                })
              }
            />
          </div>
        );
      })}
    </section>
  );
}

function actionLabel(action: UiAction, t: Labels) {
  switch (action.type) {
    case 'compareMode':
      return t[action.value];
    case 'theme':
      return action.value === 'dark' ? t.darkTheme : t.lightTheme;
    case 'locale':
      return t[action.value];
    case 'filmstrip':
      return t.film;
    case 'safeGuide':
      return t.safe;
    case 'openExport':
      return t.export;
    case 'undo':
    case 'redo':
      return t[action.type];
  }
}

function shortcutChips(item: CommandShortcut, locale: Locale) {
  const t = i18n[locale];
  const actions = item.uiActions?.map((a) => actionLabel(a, t)) ?? [];
  if (item.exportPrefill && !actions.includes(t.export)) actions.push(t.export);
  if (item.createVariants) {
    const count = item.createVariants.length;
    actions.push(locale === 'en' && count === 1 ? '1 look' : t.looks.replace('{n}', String(count)));
  }
  if (item.applyPreset) actions.push(t.presets);
  if (item.syncTone !== undefined) actions.push(t.sync);
  if (item.recipePatch) {
    const chips = summarizeRecipeChips(mergeRecipe(createDefaultRecipe(), item.recipePatch), locale);
    actions.push(...(chips.length ? chips : [t.manual]));
  }
  return actions.slice(0, 3);
}

type CommandProps = {
  adapter: StudioAdapter;
  locale: Locale;
  catalog: CatalogEntry[];
  recipe?: Recipe;
  grid: boolean;
  close(): void;
  pending?: { prompt: string; ai: boolean };
  submit(prompt: string, instant: boolean): void;
  children?: ReactNode;
};

export function CommandDock({
  adapter,
  locale,
  catalog,
  recipe,
  grid,
  close,
  submit,
  pending,
  children,
}: CommandProps) {
  const dock = useRef<HTMLDivElement>(null);
  const [prompt, setPrompt] = useState('');
  const [status, setStatus] = useState<AgentStatus>();
  const [priorityOpen, setPriorityOpen] = useState(false);
  const agent = status?.active;
  const [dictionary, setDictionary] = useState<ShortcutDictionary>({ shortcuts: [], usage: [] });
  const [saving, save] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [error, setError] = useState('');
  const [busy, wait] = useState(false);
  const [loading, load] = useState(!!adapter.loadShortcuts);
  const t = i18n[locale];
  const { shortcuts } = dictionary;
  const matched = parseLocalCommand(prompt, { locale, catalog, shortcuts }).matched;
  const [candidate] = promotionCandidates(dictionary);
  const suggestions = [
    ...new Set([
      ...shortcuts.slice(0, 2).map((s) => s.phrase),
      t.brunch,
      t.focusExample,
      t.lessYellow,
      grid ? t.split : t.grid,
      recipe ? t.moreLight : t.whiteCafe,
    ]),
  ];

  useEffect(() => {
    dock.current?.querySelector('input')?.focus();
  }, []);
  useEffect(() => {
    function outside(e: PointerEvent) {
      const target = e.target;
      if (
        target instanceof Element &&
        !dock.current?.contains(target) &&
        !target.closest('.lr-command-trigger')
      )
        close();
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) close();
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [close]);
  useEffect(() => {
    let live = true;
    adapter
      .agentStatus?.()
      .then((next) => {
        if (live) setStatus(next);
      })
      .catch(() => {
        if (live && adapter.saveAgentSettings) setError(t.failed);
      });
    if (adapter.loadShortcuts) {
      adapter
        .loadShortcuts()
        .then(
          (next) => {
            if (live) setDictionary(next);
          },
          () => {
            if (live) setError(t.failed);
          },
        )
        .finally(() => {
          if (live) load(false);
        });
    }
    return () => {
      live = false;
    };
  }, [adapter]);

  async function savePriority(settings: AgentSettings) {
    if (!adapter.saveAgentSettings || busy) return;
    wait(true);
    setError('');
    try {
      setStatus(await adapter.saveAgentSettings(settings));
    } catch {
      setError(t.failed);
    } finally {
      wait(false);
    }
  }

  async function update(change: ShortcutUpdate) {
    if (!adapter.updateShortcuts || busy) return;
    wait(true);
    setError('');
    try {
      setDictionary(await adapter.updateShortcuts(change));
      if (change.action === 'save') {
        setPhrase('');
        save(false);
      }
    } catch {
      setError(t.failed);
    } finally {
      wait(false);
    }
  }

  function run(input: string) {
    if (!pending && !busy && input.trim()) {
      submit(input.trim(), parseLocalCommand(input, { locale, catalog, shortcuts }).matched);
    }
  }
  return (
    <div role="dialog" className="lr-command" ref={dock} aria-label={t.command} aria-busy={!!pending}>
      <div>
        <form
          className="lr-prompt"
          onSubmit={(e) => {
            e.preventDefault();
            run(prompt);
          }}
        >
          <Sparkles aria-hidden />
          <input
            autoComplete="off"
            maxLength={2000}
            aria-label={t.command}
            value={pending?.prompt ?? prompt}
            disabled={!!pending}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault();
            }}
            placeholder={t.commandInput}
          />
          {pending ? (
            <span className="lr-running" role="status">
              <span>{t.received}</span>
              <span>{pending.ai ? t.analyzing : t.applying}</span>
            </span>
          ) : (
            prompt.trim() && (
              <span className="lr-route" data-instant={matched} role="status">
                <span>{matched ? t.instant : t.agent}</span>
                {!matched && agent && <span className="lr-provider">{providerNames[agent]}</span>}
              </span>
            )
          )}
          {pending || prompt.trim() ? (
            <button key="run" className="lr-primary" aria-label={t.runCommand} disabled={busy || !!pending}>
              {pending ? <LoaderCircle className="lr-spinner" aria-hidden /> : <ArrowUp />}
            </button>
          ) : (
            <button key="close" type="button" aria-label={t.close} onClick={close}>
              <X />
            </button>
          )}
        </form>
        {!pending && (
          <>
            {agent && agent !== 'smart' && !matched && <small>{t.previewNotice}</small>}
            <div className="lr-suggestions">
              <div className="lr-wrap">
                {suggestions.map((text) => (
                  <button key={text} data-tooltip={text} disabled={busy} onClick={() => run(text)}>
                    <span>{text}</span>
                  </button>
                ))}
              </div>
              {adapter.saveAgentSettings && (
                <button
                  aria-label={t.aiPriority}
                  data-tooltip={t.aiPriority}
                  aria-expanded={priorityOpen}
                  disabled={!status}
                  onClick={() => setPriorityOpen(!priorityOpen)}
                >
                  <SlidersHorizontal />
                </button>
              )}
            </div>
            {adapter.saveAgentSettings && priorityOpen && status && (
              <AgentPriority status={status} busy={busy} save={savePriority} t={t} />
            )}
            {adapter.updateShortcuts && (
              <>
                {candidate && (
                  <div className="lr-promotion">
                    <span>{t.promote.replace('{phrase}', () => candidate.phrase)}</span>
                    <button
                      className="lr-primary"
                      disabled={busy}
                      onClick={() => update({ action: 'accept', normalized: candidate.normalized })}
                    >
                      {t.register}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => update({ action: 'dismiss', normalized: candidate.normalized })}
                    >
                      {t.dismiss}
                    </button>
                  </div>
                )}
                <details>
                  <summary>
                    {t.shortcuts} ({shortcuts.length})
                  </summary>
                  {shortcuts.map((s) => (
                    <div className="lr-row" key={s.id}>
                      <button className="lr-shortcut" disabled={busy} onClick={() => run(s.phrase)}>
                        <span>{s.phrase}</span>
                        <div className="lr-chips">
                          {shortcutChips(s, locale).map((chip, i) => (
                            <span key={i}>{chip}</span>
                          ))}
                        </div>
                      </button>
                      <small>
                        {(s.hits === 1 ? t.shortcutUse : t.shortcutUses).replace('{n}', String(s.hits))}
                      </small>
                      <button
                        data-tooltip={t.delete}
                        aria-label={t.delete + ' ' + s.phrase}
                        disabled={busy}
                        onClick={() => update({ action: 'delete', id: s.id })}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  ))}
                  {saving && recipe ? (
                    <form
                      className="lr-row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!phrase.trim()) return;
                        const parsed = parseLocalCommand(phrase, { locale, catalog, shortcuts });
                        if (parsed.matched) return setError(t.duplicateShortcut);
                        if (!isShortcutPhrase(phrase)) return setError(t.invalidShortcut);
                        void update({ action: 'save', phrase: phrase.trim(), recipePatch: recipe });
                      }}
                    >
                      <input
                        autoFocus
                        maxLength={120}
                        value={phrase}
                        autoComplete="off"
                        aria-label={t.shortcutName}
                        placeholder={t.shortcutHint}
                        onChange={(e) => {
                          setPhrase(e.target.value);
                          setError('');
                        }}
                      />
                      <button className="lr-primary" disabled={!phrase.trim() || busy}>
                        {t.save}
                      </button>
                      <button
                        type="button"
                        aria-label={t.close}
                        onClick={() => {
                          save(false);
                          setError('');
                        }}
                      >
                        <X />
                      </button>
                    </form>
                  ) : (
                    <button
                      className="lr-save-look"
                      disabled={!recipe || busy || loading}
                      onClick={() => save(true)}
                    >
                      <Plus />
                      {t.saveLook}
                    </button>
                  )}
                </details>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            {children}
          </>
        )}
      </div>
    </div>
  );
}
