'use client';

import './search.css';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { rankSuggestions, suggestKey, type SuggestCandidate } from '@gk/search/suggest';
import { Button, Icon, cn, toast } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { api } from '@/lib/api';
import { useFeature, useSearchCountry } from '@/state/config';
import { useLibrary } from '@/state/library';
import { looksLikeYouTubeLink, useSearch } from '@/state/search';
import { SEARCH_INPUT_ID, useUi } from '@/state/ui';

const MAX_SUGGESTIONS = 8;
const SERVER_DELAY_MS = 180;

/**
 * Suggestions while typing. What this browser knows (recent searches, favorites, recently played)
 * is offered at once; the server adds what it knows (earlier searches of all visitors, the
 * start-screen chart). Typing never calls the search provider, so it costs no search quota.
 */
function useSuggestions(input: string, enabled: boolean, country: string | null): string[] {
  const searches = useLibrary((state) => state.searches);
  const favorites = useLibrary((state) => state.favorites);
  const history = useLibrary((state) => state.history);
  const [remote, setRemote] = useState<{ for: string; items: string[] }>({ for: '', items: [] });
  const text = input.trim();
  const active = enabled && suggestKey(text).length >= 1 && !looksLikeYouTubeLink(text);

  useEffect(() => {
    if (!active) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: text.slice(0, 100) });
      if (country) params.set('country', country);
      api<unknown>(`/api/search/suggest?${params.toString()}`, { signal: abort.signal, timeoutMs: 4000 })
        .then((raw) => {
          const list = (raw as { suggestions?: unknown } | null)?.suggestions;
          const items = Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.slice(0, 100)).slice(0, MAX_SUGGESTIONS) : [];
          setRemote({ for: text, items });
        })
        .catch(() => {
          // Suggestions are a convenience: without the server the browser's own ones remain.
        });
    }, SERVER_DELAY_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [active, text, country]);

  return useMemo(() => {
    if (!active) return [];
    const candidates: SuggestCandidate[] = [];
    // The visitor's own searches first, newest first; then their songs; then the server's list
    // (it is re-ranked for the current text, so a list fetched a keystroke ago still fits).
    searches.forEach((query, index) => candidates.push({ text: query, weight: 3000 - index }));
    for (const song of [...favorites, ...history]) {
      const name = [song.songTitle, song.artist].filter(Boolean).join(' ').trim();
      if (name) candidates.push({ text: name, weight: 2000 });
    }
    remote.items.forEach((item, index) => candidates.push({ text: item, weight: 1000 - index }));
    return rankSuggestions(text, candidates, MAX_SUGGESTIONS);
  }, [active, text, searches, favorites, history, remote]);
}

/**
 * The search box of the header (work order §3.1). Song titles and artist names are searched;
 * a pasted YouTube address is looked up as a link instead. While typing, matching songs are
 * suggested below the box (also by Hangul initial consonants, e.g. "ㄴㅇㅇㅈㅇ").
 */
/** `videoBelow`: the video of this screen is under the header (see the suggestion list below). */
export function SearchBox({ videoBelow = false }: { videoBelow?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const searchOn = useFeature('search');
  const linkOn = useFeature('addByLink');
  const input = useSearch((state) => state.input);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  /** Open while the user is typing in the box; closed by Escape, by leaving the box and by searching. */
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  /** The delayed "close" after leaving the box; cancelled when the user comes straight back. */
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openList = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
    setOpen(true);
  };
  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
    },
    [],
  );
  const suggestions = useSuggestions(input, searchOn && open, country);
  const shown = open && suggestions.length > 0;

  useEffect(() => {
    setActiveIndex(-1);
  }, [input]);

  if (!searchOn && !linkOn) return null;
  const placeholder = searchOn ? t('search.placeholder') : t('search.linkOnly');

  const submit = (value: string = input) => {
    const text = value.trim();
    if (!text) {
      toast.show(searchOn ? t('search.tooShort') : t('search.addByLink.invalid'), { tone: 'warning' });
      inputRef.current?.focus();
      return;
    }
    setOpen(false);
    useUi.getState().show('search');
    // Hide the on-screen keyboard so the results are visible.
    inputRef.current?.blur();
    const { search, lookupLink } = useSearch.getState();
    if (linkOn && (looksLikeYouTubeLink(text) || !searchOn)) void lookupLink(text, country);
    else void search(text, country);
  };

  const choose = (suggestion: string) => {
    useSearch.getState().setInput(suggestion);
    submit(suggestion);
  };

  return (
    <form
      role="search"
      className="flex items-start gap-2"
      data-testid="search-form"
      onSubmit={(event) => {
        event.preventDefault();
        const picked = shown && activeIndex >= 0 ? suggestions[activeIndex] : undefined;
        if (picked) choose(picked);
        else submit();
      }}
    >
      <div className="relative min-w-0 flex-1">
        <div className="relative">
          <Icon name="search" className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            ref={inputRef}
            id={SEARCH_INPUT_ID}
            type="search"
            role="combobox"
            aria-expanded={shown}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={shown && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
            enterKeyHint="search"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={200}
            value={input}
            placeholder={placeholder}
            aria-label={placeholder}
            data-testid="search-input"
            onChange={(event) => {
              useSearch.getState().setInput(event.target.value);
              openList();
            }}
            onFocus={openList}
            // The list closes a moment later, so that a tap on a suggestion still arrives.
            onBlur={() => {
              if (closeTimer.current) clearTimeout(closeTimer.current);
              closeTimer.current = setTimeout(() => setOpen(false), 150);
            }}
            onKeyDown={(event) => {
              // While a Korean (or other composed) character is being typed, keys belong to the input method.
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape' && shown) {
                event.preventDefault();
                setOpen(false);
              } else if (event.key === 'ArrowDown' && suggestions.length > 0) {
                event.preventDefault();
                openList();
                setActiveIndex((index) => (index + 1) % suggestions.length);
              } else if (event.key === 'ArrowUp' && shown) {
                event.preventDefault();
                setActiveIndex((index) => (index <= 0 ? suggestions.length - 1 : index - 1));
              }
            }}
            className="gk-focusable gk-search-input min-h-11 w-full rounded-skin-pill border border-line bg-surface-alt pe-11 ps-11 text-fg placeholder:text-muted"
          />
          {input ? (
            <button
              type="button"
              aria-label={t('search.clear')}
              title={t('search.clear')}
              data-testid="search-clear"
              onClick={() => {
                useSearch.getState().clear();
                inputRef.current?.focus();
              }}
              className="gk-focusable absolute end-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-skin-pill text-muted hover:text-fg"
            >
              <Icon name="close" />
            </button>
          ) : null}
        </div>
        <ul
          id={listId}
          role="listbox"
          aria-label={t('search.suggest.label')}
          data-testid="search-suggestions"
          hidden={!shown}
          data-placement={videoBelow ? 'inline' : 'overlay'}
          className={cn(
            'mt-1 overflow-y-auto rounded-skin-md border border-line bg-surface py-1',
            // With the video of this screen under the header (phone, tablet and PC alike) the list takes
            // its own place in the page and moves the video down instead of opening over it: nothing is
            // ever drawn over the YouTube player, not even for a moment.
            videoBelow ? 'max-h-[40vh]' : 'absolute inset-x-0 top-full z-40 max-h-[60vh] shadow-skin-md',
          )}
        >
          {shown
            ? suggestions.map((suggestion, index) => (
                <li
                  key={suggestion}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  data-testid="search-suggestion"
                  dir="auto"
                  // Keep the focus in the box: the tap must not close the list before it is handled.
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => choose(suggestion)}
                  className={cn('flex min-h-11 cursor-pointer items-center gap-2 px-4 text-fg', index === activeIndex ? 'bg-surface-alt' : 'hover:bg-surface-alt')}
                >
                  <Icon name="search" size="1em" className="shrink-0 text-muted" />
                  <span className="min-w-0 truncate">{suggestion}</span>
                </li>
              ))
            : null}
        </ul>
      </div>
      <Button type="submit" variant="primary" icon="search" aria-label={t('search.button')} data-testid="search-submit" className="max-sm:min-w-11 max-sm:px-0">
        <span className="max-sm:sr-only">{t('search.button')}</span>
      </Button>
    </form>
  );
}
