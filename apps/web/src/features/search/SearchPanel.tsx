'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SEARCH_ERRORS } from '@gk/search/api';
import { pickVersion, preferVersion } from '@gk/search/versions';
import { COMMON_ERRORS, parseYouTubeVideoId, youtubeWatchUrl, type Video } from '@gk/shared-types';
import { Button, EmptyState, Icon, Notice, SelectField, Spinner, TextField, cn, toast } from '@gk/ui';
import { useLocale, useT } from '@/i18n/I18nProvider';
import { useMounted } from '@/lib/use-mounted';
import { AUTO_COUNTRY, useCountryOptions } from '@/shell/country-options';
import { useConfig, useFeature, useSearchCountry } from '@/state/config';
import { useLibrary } from '@/state/library';
import { usePrefs } from '@/state/prefs';
import { LINK_INVALID, useSearch } from '@/state/search';
import { useLayout } from '@/shell/layout';
import { LINK_INPUT_ID, SEARCH_INPUT_ID, focusField } from '@/state/ui';
import { BookList } from '@/components/BookList';
import { AdSlot } from '@/components/AdSlot';
import { ChartList, ChartNote } from '@/components/ChartList';
import { PlayReserveButtons, SongCard, songTitle, useSongActions } from '@/components/SongCard';

function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="min-w-0 font-display text-lg font-bold [overflow-wrap:anywhere]">{children}</h2>
      {action}
    </div>
  );
}

function Chip({ children, onClick, testId }: { children: ReactNode; onClick: () => void; testId?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId} className="gk-focusable inline-flex min-h-11 max-w-full items-center rounded-skin-pill border border-line bg-surface-alt px-4 py-1.5 text-start font-medium [overflow-wrap:anywhere] hover:border-primary-text">
      {children}
    </button>
  );
}

/** Honest status of the search provider (work order §1, §4.2): what works right now and what does not. */
function ProviderNotice() {
  const t = useT();
  const searchOn = useFeature('search');
  const linkOn = useFeature('addByLink');
  // The songbook answers also on a day without searches left.
  const byBook = useSearch((state) => state.book !== null && state.errorCode === null);
  const heard = useSearch((state) => state.provider);
  const configured = useConfig((state) => state.config.search);
  const provider = heard ?? configured;
  const byLink = linkOn ? (
    <Button icon="link" data-testid="open-add-by-link" onClick={() => focusField(LINK_INPUT_ID)}>
      {t('search.addByLink.open')}
    </Button>
  ) : undefined;

  if (!searchOn) {
    return (
      <Notice tone="info" testId="search-off" action={byLink} actionPlacement="end">
        {t('search.off')}
      </Notice>
    );
  }
  if (byBook) return null;
  if (provider.state === 'not_configured') {
    return (
      <Notice tone="warning" title={t('search.providerMissing.title')} testId="search-not-configured" action={byLink}>
        {linkOn ? t('search.providerMissing.body') : null}
      </Notice>
    );
  }
  if (provider.state === 'quota_exceeded') {
    return (
      <Notice tone="warning" testId="search-quota" action={byLink} actionPlacement="end">
        {t('search.quotaExceeded')}
      </Notice>
    );
  }
  if (provider.sample) {
    return (
      <Notice tone="info" testId="search-sample" quiet>
        {t('search.sampleNotice')}
      </Notice>
    );
  }
  return null;
}

/** Result of "add by link": the video found behind a pasted YouTube address (work order §4.2). */
function LinkResult() {
  const t = useT();
  const link = useSearch((state) => state.link);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (link.status !== 'idle') ref.current?.scrollIntoView({ block: 'nearest' });
  }, [link.status]);

  if (link.status === 'idle') return null;
  const lookup = link.lookup;
  const errorText =
    link.errorCode === SEARCH_ERRORS.SEARCH_VIDEO_NOT_FOUND ? t('search.addByLink.notFound') : link.errorCode === COMMON_ERRORS.FEATURE_DISABLED ? t('error.featureDisabled') : t('search.addByLink.invalid');

  return (
    <section ref={ref} className="flex flex-col gap-2" data-testid="link-result" data-status={link.status}>
      <SectionTitle action={<Button variant="ghost" icon="close" iconOnly aria-label={t('common.close')} title={t('common.close')} onClick={() => useSearch.getState().clearLink()} />}>{t('search.linkResult')}</SectionTitle>
      {link.status === 'loading' ? <Spinner label={t('search.addByLink.checking')} className="py-4" /> : null}
      {link.status === 'error' ? (
        <Notice tone="warning" testId="link-error">
          <span data-code={link.errorCode ?? LINK_INVALID}>{errorText}</span>
        </Notice>
      ) : null}
      {link.status === 'done' && lookup ? (
        lookup.playable ? (
          <ul className="flex flex-col gap-2">
            <SongCard
              song={lookup.video}
              testId="link-video"
              note={
                lookup.known ? null : (
                  <p className="text-sm text-muted" data-testid="link-unverified">
                    {t('search.addByLink.unverified')}
                  </p>
                )
              }
            />
          </ul>
        ) : (
          <Notice
            tone="warning"
            title={songTitle(lookup.video, t)}
            testId="link-unplayable"
            action={
              <a
                href={youtubeWatchUrl(lookup.video.videoId)}
                target="_blank"
                rel="noopener noreferrer"
                className="gk-focusable inline-flex min-h-11 items-center gap-2 rounded-skin-pill border border-line bg-surface px-4 font-semibold text-fg hover:border-primary-text"
              >
                <Icon name="external" />
                {t('player.error.openOnYouTube')}
              </a>
            }
          >
            <span data-reason={lookup.reason ?? 'other'}>{t.raw(`search.addByLink.notPlayable.${lookup.reason ?? 'other'}`, undefined, t('search.addByLink.notPlayable.other'))}</span>
          </Notice>
        )
      ) : null}
    </section>
  );
}

/** Paste a YouTube link or video id — works without the search provider (work order §4.2). */
function AddByLink() {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);

  return (
    <section className="flex flex-col gap-2 rounded-skin-md border border-line bg-surface-alt/50 p-3" data-testid="add-by-link">
      <h2 className="flex min-w-0 items-center gap-2 font-display text-base font-bold [overflow-wrap:anywhere]">
        <Icon name="link" className="shrink-0" />
        {t('search.addByLink.title')}
      </h2>
      <form
        className="flex items-start gap-2"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!parseYouTubeVideoId(text)) {
            setInvalid(true);
            return;
          }
          setInvalid(false);
          void useSearch.getState().lookupLink(text, country);
          setText('');
        }}
      >
        <div className="min-w-0 flex-1">
          <TextField
            id={LINK_INPUT_ID}
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={300}
            value={text}
            placeholder={t('search.addByLink.placeholder')}
            aria-label={t('search.addByLink.placeholder')}
            error={invalid ? t('search.addByLink.invalid') : null}
            hint={t('search.addByLink.hint')}
            data-testid="link-input"
            onChange={(event) => {
              setText(event.target.value);
              if (invalid) setInvalid(false);
            }}
          />
        </div>
        <Button type="submit" data-testid="link-submit">
          {t('search.addByLink.button')}
        </Button>
      </form>
    </section>
  );
}

/** Chart songs shown at first, and added by each "more". */
const CHART_STEP = 20;

/** Start content: quick searches, the user's recent searches and popular songs (work order §3.1 "추천 영역"). */
function HomeContent({ onSearch, shortcuts }: { onSearch: (query: string, online?: boolean) => void; shortcuts?: ReactNode }) {
  const t = useT();
  const searchOn = useFeature('search');
  const libraryOn = useFeature('favorites');
  const home = useSearch((state) => state.home);
  const searches = useLibrary((state) => state.searches);
  const actions = useSongActions();
  const [chartShown, setChartShown] = useState(CHART_STEP);
  const karaokeQuery = (video: Video) => [video.songTitle, video.artist].filter(Boolean).join(' ') || video.title;

  return (
    <>
      {shortcuts}

      {searchOn && home.quickSearches.length > 0 ? (
        <section className="flex flex-col gap-2" data-testid="quick-searches">
          <SectionTitle>{t('search.recommend.categories')}</SectionTitle>
          <div className="flex flex-wrap gap-2">
            {home.quickSearches.map((query) => (
              <Chip key={query} testId="quick-search" onClick={() => onSearch(query, true)}>
                {query}
              </Chip>
            ))}
          </div>
        </section>
      ) : null}

      {searchOn && libraryOn && searches.length > 0 ? (
        <section className="flex flex-col gap-2" data-testid="recent-searches">
          <SectionTitle
            action={
              <Button
                variant="ghost"
                icon="trash"
                data-testid="recent-searches-clear"
                onClick={(event) => {
                  const before = useLibrary.getState().searches;
                  // The section goes away: from the keyboard, the focus goes to the search box instead of being lost.
                  if (event.detail === 0) document.getElementById(SEARCH_INPUT_ID)?.focus({ preventScroll: true });
                  useLibrary.getState().clear('searches');
                  toast.show(t('library.cleared'), { action: { label: t('common.undo'), onClick: () => useLibrary.getState().restoreSearches(before) } });
                }}
              >
                {t('search.recent.clear')}
              </Button>
            }
          >
            {t('history.searches')}
          </SectionTitle>
          <div className="flex flex-wrap gap-2">
            {searches.map((query) => (
              <Chip key={query} testId="recent-search" onClick={() => onSearch(query)}>
                <Icon name="history" className="me-2 shrink-0 text-muted" />
                <span className="truncate">{query}</span>
              </Chip>
            ))}
          </div>
        </section>
      ) : null}

      {searchOn && home.chart ? (
        <section className="flex flex-col gap-2" data-testid="chart">
          <SectionTitle>{t('chart.title')}</SectionTitle>
          <ChartNote source={home.chart.source} />
          <ChartList songs={home.chart.songs.slice(0, chartShown)} onFind={onSearch} />
          {home.chart.songs.length > chartShown ? (
            <Button data-testid="chart-more" onClick={() => setChartShown((shown) => shown + CHART_STEP)}>
              {t('home.more')}
            </Button>
          ) : null}
        </section>
      ) : null}

      {searchOn && !home.chart && home.popular.length > 0 ? (
        <section className="flex flex-col gap-2" data-testid="popular">
          <SectionTitle>{t('search.recommend.popular')}</SectionTitle>
          <p className="text-sm text-muted">{t('search.popularHint')}</p>
          <ul className="flex flex-col gap-2">
            {home.popular.map((video) => (
              <SongCard key={video.videoId} song={video} testId="popular-song">
                <Button variant="primary" icon="mic" data-testid="find-karaoke" onClick={() => onSearch(karaokeQuery(video))}>
                  {t('search.findKaraoke')}
                </Button>
                <Button icon="plus" data-testid="reserve" onClick={() => actions.reserve(video)}>
                  {t('search.reserve')}
                </Button>
              </SongCard>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function Results({ onSearch }: { onSearch: (query: string, online?: boolean) => void }) {
  const t = useT();
  const status = useSearch((state) => state.status);
  const query = useSearch((state) => state.query);
  const results = useSearch((state) => state.results);
  const partial = useSearch((state) => state.partial);
  const errorCode = useSearch((state) => state.errorCode);
  const book = useSearch((state) => state.book);
  const song = useSearch((state) => state.song);
  const name = song ? `${song.title} ${song.artist}` : query;
  const back = book && song ? (
    <Button variant="ghost" icon="queue" data-testid="book-back" onClick={() => useSearch.getState().closeSong()}>
      {t('search.book.back')}
    </Button>
  ) : (
    <Button variant="ghost" icon="close" data-testid="search-back" onClick={() => useSearch.getState().clear()}>
      {t('search.back')}
    </Button>
  );

  if (status === 'loading') {
    return (
      <div className="flex justify-center py-8" data-testid="search-loading">
        <Spinner label={t('search.searching')} />
      </div>
    );
  }

  if (status === 'error') {
    // "Not connected" and "limit reached" are explained by the provider notice above.
    if (errorCode === SEARCH_ERRORS.SEARCH_PROVIDER_NOT_CONFIGURED || errorCode === SEARCH_ERRORS.SEARCH_QUOTA_EXCEEDED) return <div data-testid="search-error" data-code={errorCode} />;
    const off = errorCode === COMMON_ERRORS.FEATURE_DISABLED;
    const text = off ? t('error.featureDisabled') : errorCode === COMMON_ERRORS.RATE_LIMITED ? t('error.rateLimited') : errorCode === COMMON_ERRORS.NETWORK_ERROR ? t('error.serverUnreachable') : t('search.failed');
    return (
      <div data-testid="search-error" data-code={errorCode ?? ''}>
        <Notice
          tone="danger"
          action={
            off ? undefined : (
              <Button variant="primary" icon="restart" data-testid="search-retry" onClick={() => onSearch(name, song !== null)}>
                {t('common.retry')}
              </Button>
            )
          }
        >
          {text}
        </Notice>
      </div>
    );
  }

  const online = (
    <Button icon="search" data-testid="search-online" className="self-start" onClick={() => onSearch(name, true)}>
      {t('search.book.online')}
    </Button>
  );
  if (book && !song) {
    return (
      <section className="flex flex-col gap-3" data-testid="book" data-query={query}>
        <SectionTitle action={back}>{t('search.resultsFor', { query })}</SectionTitle>
        <BookList key={query} book={book} onSearch={onSearch} />
        {online}
        <p className="text-sm text-muted">{t('search.book.note')}</p>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-2" data-testid="search-results" data-query={query} data-count={results.length}>
      <SectionTitle action={back}>{song ? <span translate="no">{`${song.title} - ${song.artist}`}</span> : t('search.resultsFor', { query })}</SectionTitle>
      {results.length === 0 ? (
        <EmptyState icon="search" title={t('search.noResults')} testId="search-empty" />
      ) : (
        <>
          <p className="text-sm text-muted" data-testid="search-count">
            {t('search.count', { count: results.length })}
          </p>
          {partial ? (
            <Notice tone="info" testId="search-partial">
              {t('search.partial')}
            </Notice>
          ) : null}
          <ul className="flex flex-col gap-2" data-testid="search-list">
            {results.map((video) => (
              <SearchResult key={video.videoId} video={video} />
            ))}
          </ul>
          {song ? online : null}
        </>
      )}
    </section>
  );
}

/** The search country only orders results; it can be changed right where the results are (work order §3.1). */
function SearchCountry() {
  const t = useT();
  const mounted = useMounted();
  const chosen = usePrefs((state) => state.prefs.country);
  const update = usePrefs((state) => state.update);
  const options = useCountryOptions();
  // Country names come from the browser's own language data, so the list is built in the browser.
  if (!mounted) return null;
  return (
    <SelectField
      label={t('search.country')}
      hint={t('search.countryHint')}
      value={chosen ?? AUTO_COUNTRY}
      data-testid="search-country"
      options={options}
      onChange={(event) => update({ country: event.target.value === AUTO_COUNTRY ? null : event.target.value })}
    />
  );
}

/**
 * M02 search panel: provider status, results (or the start content), "add by link", the search
 * country and the notices of work order §4.3 / §5.2.
 */
/** `homeShortcuts`: what the screen puts on the home view below the welcome (other features' entry points). */
export function SearchPanel({ homeShortcuts }: { homeShortcuts?: ReactNode } = {}) {
  const t = useT();
  const locale = useLocale();
  const { country } = useSearchCountry(locale);
  const searchOn = useFeature('search');
  const linkOn = useFeature('addByLink');
  const status = useSearch((state) => state.status);
  // Phones show the start screen's promotion on their home screen (D-099).
  const phone = useLayout('phone');
  const onSearch = (query: string, online = false) => void useSearch.getState().search(query, country, { online });

  // A different search country re-orders (and may change) the results: search again.
  const lastCountry = useRef(country);
  useEffect(() => {
    if (lastCountry.current === country) return;
    lastCountry.current = country;
    const { query, status: current, search } = useSearch.getState();
    if (query && current !== 'idle') void search(query, country);
  }, [country]);

  return (
    <div className="flex flex-col gap-4 p-3" data-testid="search-panel" data-status={status}>
      <ProviderNotice />
      <LinkResult />
      {status === 'idle' ? <HomeContent onSearch={onSearch} shortcuts={homeShortcuts} /> : <Results onSearch={onSearch} />}
      {/* M15: a space of its own below the songs — never between a song and its buttons. */}
      {status === 'idle' ? phone ? null : <AdSlot slot="home" /> : status === 'done' ? <AdSlot slot="search" /> : null}
      {linkOn ? <AddByLink /> : null}
      {searchOn ? <SearchCountry /> : null}
      <div className="flex flex-col gap-1 text-xs text-muted">
        {searchOn ? <p data-testid="keywords-notice">{t('search.keywordsNotice')}</p> : null}
        <p>{t('player.poweredBy')}</p>
      </div>
    </div>
  );
}

/**
 * One search result. When the channel published the song in several versions (ordinary, without
 * the guide melody, with chorus, in another key), the card offers them; the ordinary one is shown
 * first — or the version the user prefers in the settings, when the song has it. A version the
 * official player refuses here (or may refuse) is marked; choosing it shows why on the card and
 * offers to sing it on YouTube itself.
 */
function SearchResult({ video: found }: { video: Video }) {
  const t = useT();
  // The version the user prefers (settings) is offered first and shown when the song has it.
  const preferred = usePrefs((state) => state.prefs.preferredVersion);
  const video = useMemo(() => preferVersion(found, preferred), [found, preferred]);
  const [chosen, setChosen] = useState<string | null>(null);
  const song = pickVersion(video, chosen ?? video.videoId);
  const versions = video.versions ?? [];
  const picker =
    versions.length > 1 ? (
      <div className="flex flex-col gap-1" data-testid="song-versions">
        <span className="text-xs text-muted" id={`${video.videoId}-versions`}>
          {t('search.version.label')}
        </span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby={`${video.videoId}-versions`}>
          {versions.map((entry) => {
            const refused = entry.playback === 'blocked';
            const suspect = entry.playback === 'suspect';
            const active = entry.videoId === song.videoId;
            const name = t.raw(`search.version.${entry.version}`);
            // A version refused here can still be chosen: the card then says so and offers YouTube itself.
            const state = refused ? t('search.blockedHere') : suspect ? t('search.maybeBlocked') : null;
            return (
              <button
                key={entry.videoId}
                type="button"
                aria-pressed={active}
                aria-label={state ? `${name} — ${state}` : undefined}
                data-testid="song-version"
                data-version={entry.version}
                data-video-id={entry.videoId}
                data-playback={entry.playback ?? 'unknown'}
                onClick={() => setChosen(entry.videoId)}
                className={cn(
                  'gk-focusable inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-skin-pill border px-3 py-1.5 text-start text-sm font-semibold [overflow-wrap:anywhere]',
                  active ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface-alt text-fg hover:border-primary-text',
                )}
              >
                {state ? <Icon name={refused ? 'lock' : 'alert'} size="1em" className={cn('shrink-0', active ? '' : refused ? 'text-warning' : 'text-muted')} /> : null}
                {name}
              </button>
            );
          })}
        </div>
      </div>
    ) : null;
  return (
    <SongCard song={song} testId="search-result" note={picker} versionPicker={picker !== null}>
      <PlayReserveButtons song={song} />
    </SongCard>
  );
}
