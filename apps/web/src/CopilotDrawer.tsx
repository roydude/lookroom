import { useEffect, useRef, useState } from 'react';
import { Bookmark, Link2, Trash2, X, ImagePlus } from 'lucide-react';
import { localizedName, type HeaderContext } from '@lookroom/studio';
import { models, type Model } from './copilot';
import { labels } from './i18n';
import { decodeRecipe, encodeRecipe, portable } from './share';
import type { BrowserStudioAdapter } from './browserAdapter';

type Props = HeaderContext & { adapter: BrowserStudioAdapter };
const keyName = (model: Model) => 'lookroom.key.' + (model.startsWith('gpt') ? 'openai' : model);
export function CommandSettings({ adapter, locale, notify }: Props) {
  const t = labels[locale];
  const [{ model, key }, setSettings] = useState(adapter.commandSettings);
  function configure(next: Model, value: string) {
    adapter.commandSettings = { model: next, key: value };
    setSettings(adapter.commandSettings);
  }
  function choose(next: Model) {
    try {
      configure(next, next === 'local' ? '' : (localStorage.getItem(keyName(next)) ?? ''));
    } catch {
      configure(next, '');
    }
  }
  function changeKey(value: string) {
    configure(model, value);
    try {
      if (value) localStorage.setItem(keyName(model), value);
      else localStorage.removeItem(keyName(model));
    } catch {
      notify(t.storage);
    }
  }
  return (
    <details className="web-settings">
      <summary>
        {t.settings}
        <span className="web-status">{model === 'local' || !key.trim() ? t.local : model}</span>
      </summary>
      <select aria-label={t.settings} value={model} onChange={(e) => choose(e.target.value as Model)}>
        {models.map((m) => (
          <option key={m} value={m}>
            {m === 'local'
              ? t.local
              : m.startsWith('gpt')
                ? 'OpenAI / ' + m
                : m.startsWith('claude')
                  ? 'Anthropic / ' + m
                  : 'Gemini / ' + m}
          </option>
        ))}
      </select>
      {model !== 'local' && (
        <>
          <p>{t.privacy}</p>
          <input
            type="password"
            autoComplete="off"
            aria-label={t.key}
            placeholder={t.key}
            value={key}
            onChange={(e) => changeKey(e.target.value)}
          />
          {!key.trim() && <p>{t.noKey}</p>}
        </>
      )}
    </details>
  );
}

export function CopilotDrawer({ state, run, notify, locale, adapter }: Props) {
  const t = labels[locale],
    active = state?.variants.find((v) => v.id === state.activeVariantId);
  const [panel, open] = useState<'mine' | 'copy'>();
  const [drag, setDrag] = useState(false),
    [link, setLink] = useState(''),
    [name, setName] = useState('');
  const drawer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  useEffect(() => {
    if (!state?.activePhotoId) return;
    function applyHash() {
      if (!location.hash.startsWith('#recipe=')) return;
      const recipe = decodeRecipe(location.hash);
      history.replaceState(null, '', location.pathname + location.search);
      if (!recipe || !portable(recipe)) {
        notify(t.invalid);
        return;
      }
      run(() => adapter.addRecipes([recipe]));
    }
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, [!!state?.activePhotoId, locale]);
  useEffect(() => {
    if (state && adapter.volatile) notify(t.volatile);
  }, [!!state, adapter.volatile]);
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        setDrag(true);
      }
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDrag(false);
    };
    const end = () => {
      setDrag(false);
      open(undefined);
    };
    const drop = (e: DragEvent) => {
      if (e.dataTransfer?.files.length && !e.defaultPrevented) {
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files);
        run(async () => {
          try {
            return await adapter.addPhotos(files);
          } catch {
            notify(t.failed);
            return adapter.loadState();
          }
        });
      }
      end();
    };
    const outside = (e: PointerEvent) => {
      if (!drawer.current?.contains(e.target as Node)) open(undefined);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') open(undefined);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    window.addEventListener('dragend', end);
    window.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragend', end);
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape);
    };
  }, [locale]);
  async function share() {
    if (!active) return;
    if (!portable(active.recipe)) {
      notify(t.custom);
      return;
    }
    const url = new URL(location.href);
    url.hash = encodeRecipe(active.recipe);
    try {
      await navigator.clipboard.writeText(url.href);
      notify(t.copied);
    } catch {
      setLink(url.href);
      open('copy');
    }
  }
  return (
    <>
      <div className="web-tools" ref={drawer}>
        <button
          aria-label={t.mine}
          aria-pressed={panel === 'mine'}
          onClick={() => {
            setName(active ? localizedName(active.recipe, locale) : '');
            open(panel === 'mine' ? undefined : 'mine');
          }}
        >
          <Bookmark />
          <span>{t.mine}</span>
        </button>
        <button aria-label={t.share} disabled={!active} onClick={share}>
          <Link2 />
          <span>{t.share}</span>
        </button>
        {panel && (
          <div
            className="web-drawer"
            role="dialog"
            aria-label={panel === 'copy' ? t.share : t[panel]}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') e.stopPropagation();
            }}
          >
            <div className="lr-row">
              <strong>{panel === 'copy' ? t.share : t[panel]}</strong>
              <button aria-label={t.close} onClick={() => open(undefined)}>
                <X />
              </button>
            </div>
            {panel === 'copy' ? (
              <>
                <p>{t.copyFailed}</p>
                <input readOnly value={link} onFocus={(e) => e.target.select()} />
              </>
            ) : (
              <>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (active && name.trim())
                      run(
                        () => adapter.saveMyRecipe(name, active.recipe),
                        () => {
                          notify(t.saved);
                          setName('');
                        },
                      );
                  }}
                >
                  <input
                    autoFocus
                    placeholder={t.name}
                    aria-label={t.name}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={80}
                  />
                  <button className="lr-primary" disabled={!active || !name.trim()}>
                    {t.save}
                  </button>
                </form>
                {!adapter.myRecipes.length && <p>{t.empty}</p>}
                {adapter.myRecipes.map((r) => (
                  <div className="lr-row" key={r.id}>
                    <button
                      className="web-saved"
                      disabled={!state?.activePhotoId}
                      data-tooltip={r.name}
                      onClick={() =>
                        run(
                          () => adapter.applyMyRecipe(r.id),
                          () => open(undefined),
                        )
                      }
                    >
                      {r.name}
                    </button>
                    <button
                      aria-label={t.remove}
                      onClick={() =>
                        run(
                          () => adapter.removeMyRecipe(r.id),
                          () => notify(locale === 'en' ? `${t.remove}: ${r.name}` : `${r.name} 삭제했어요`),
                        )
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </div>
      {drag && (
        <div className="web-drop">
          <ImagePlus />
          {t.drop}
        </div>
      )}
    </>
  );
}
