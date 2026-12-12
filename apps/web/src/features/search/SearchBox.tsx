'use client';

import { useRef } from 'react';
import { Button, Icon, toast } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useFeature, useSearchCountry } from '@/state/config';
import { looksLikeYouTubeLink, useSearch } from '@/state/search';
import { SEARCH_INPUT_ID, useUi } from '@/state/ui';

/**
 * The search box of the header (work order §3.1). Song titles and artist names are searched;
 * a pasted YouTube address is looked up as a link instead.
 */
export function SearchBox() {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const searchOn = useFeature('search');
  const linkOn = useFeature('addByLink');
  const input = useSearch((state) => state.input);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!searchOn && !linkOn) return null;
  const placeholder = searchOn ? t('search.placeholder') : t('search.linkOnly');

  const submit = () => {
    const text = input.trim();
    if (!text) {
      toast.show(searchOn ? t('search.tooShort') : t('search.addByLink.invalid'), { tone: 'warning' });
      inputRef.current?.focus();
      return;
    }
    useUi.getState().show('search');
    // Hide the on-screen keyboard so the results are visible.
    inputRef.current?.blur();
    const { search, lookupLink } = useSearch.getState();
    if (linkOn && (looksLikeYouTubeLink(text) || !searchOn)) void lookupLink(text, country);
    else void search(text, country);
  };

  return (
    <form
      role="search"
      className="flex items-center gap-2"
      data-testid="search-form"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="relative min-w-0 flex-1">
        <Icon name="search" className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-muted" />
        <input
          ref={inputRef}
          id={SEARCH_INPUT_ID}
          type="search"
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
          onChange={(event) => useSearch.getState().setInput(event.target.value)}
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
            className="gk-focusable absolute end-0.5 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-skin-pill text-muted hover:text-fg"
          >
            <Icon name="close" />
          </button>
        ) : null}
      </div>
      <Button type="submit" variant="primary" icon="search" aria-label={t('search.button')} data-testid="search-submit" className="max-sm:min-w-11 max-sm:px-0">
        <span className="max-sm:sr-only">{t('search.button')}</span>
      </Button>
    </form>
  );
}
