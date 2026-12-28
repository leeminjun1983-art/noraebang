import { isChangedTrack, songVersion } from './versions';
import type { PlaybackStatus, Video, VideoKind } from '@gk/shared-types';
import { classifyVideo, KARAOKE_MARKERS, matchTrustedChannel, isSomebodySinging, parseSongInfo, songFit } from './classify';
import { containsKeyword, queryMatch, scriptsOf, tokenMatch, tokenize } from './text';
import type { KeywordProfile, RawVideo, SearchRules } from './types';

export interface RankContext {
  /** The user's query (already sanitized). */
  query: string;
  /** The user's search country, or null when unknown. */
  country: string | null;
  /** Keyword profile of that country. */
  profile: KeywordProfile;
  rules: SearchRules;
  /** What real playback has shown so far (see `PlaybackLookup`). */
  playback?: PlaybackLookup | undefined;
}

/**
 * What the players of real visitors reported for a video or its channel in a country:
 * 'ok' = it played inside this site, 'blocked' = the official player refused this video,
 * 'suspect' = other videos of its channel were refused, null = unknown.
 */
export type PlaybackLookup = (video: Pick<RawVideo, 'videoId' | 'channelId'>, country: string | null) => PlaybackStatus | null;

/**
 * Can the video be played inside this site, as far as is known? Reports from real players come
 * first (a video that just played is playable whatever list its channel is on); otherwise the
 * operator's list of channels that block playback on other websites makes it a suspect — only a
 * suspect, because embedding is allowed or refused per video, not per channel.
 */
export function playbackStatus(video: RawVideo, context: Pick<RankContext, 'country' | 'rules' | 'playback'>): PlaybackStatus | null {
  const country = context.country?.toUpperCase() ?? null;
  const reported = context.playback?.(video, country) ?? null;
  if (reported) return reported;
  const listed = matchTrustedChannel(video, context.rules.blockedChannels ?? []);
  if (listed && (listed.countries.length === 0 || (country !== null && listed.countries.includes(country)))) return 'suspect';
  return null;
}

export type ExclusionReason = 'keyword' | 'channel' | 'duration' | 'not_embeddable' | 'region_blocked' | 'live';

const squash = (text: string) => tokenize(text).join('');

/**
 * Why a video must not be listed, or null when it may be. Applied before ranking:
 * operator exclusion rules, videos that cannot be played in an embedded player, videos blocked in
 * the user's country (they are hidden, never unblocked), live broadcasts and implausible lengths.
 */
export function exclusionReason(video: RawVideo, context: Pick<RankContext, 'country' | 'rules'> & { query?: string }): ExclusionReason | null {
  const { rules } = context;
  if (video.live) return 'live';
  if (video.embeddable === false) return 'not_embeddable';
  const country = context.country?.toUpperCase();
  if (country) {
    if (video.blockedIn?.includes(country)) return 'region_blocked';
    if (video.allowedIn && !video.allowedIn.includes(country)) return 'region_blocked';
  }
  if (video.durationSec !== null && (video.durationSec < rules.minDurationSec || video.durationSec > rules.maxDurationSec)) return 'duration';
  const titleTokens = tokenize(video.title);
  const titleSquashed = titleTokens.join('');
  // A word the user typed is never held against a result: "chain reaction" may contain "reaction".
  const queryTokens = tokenize(context.query ?? '');
  const querySquashed = queryTokens.join('');
  const applies = (keyword: string) => containsKeyword(titleTokens, titleSquashed, keyword) && !containsKeyword(queryTokens, querySquashed, keyword);
  if (rules.excludeKeywords.some(applies)) return 'keyword';
  const channelName = squash(video.channelTitle);
  for (const entry of rules.excludeChannels) {
    const value = entry.trim();
    if (!value) continue;
    if (video.channelId === value) return 'channel';
    const name = squash(value);
    if (name && channelName.includes(name)) return 'channel';
  }
  return null;
}

/** Query words used for matching: karaoke words the user typed ("노래방") say nothing about the song. */
export function contentTokens(query: string, profile: KeywordProfile): string[] {
  const tokens = tokenize(query);
  const markers = new Set<string>();
  for (const marker of [...KARAOKE_MARKERS, ...profile.karaoke]) {
    const parts = tokenize(marker);
    if (parts.length === 1) markers.add(parts[0]!);
  }
  const content = tokens.filter((token) => !markers.has(token));
  return content.length > 0 ? content : tokens;
}

const CHANNEL_NOISE = new Set(['official', 'channel', 'vevo', 'topic', 'music', 'tv', '공식', 'オフィシャル', '公式']);

/**
 * Is the performer of a video named in the query? Returns the match (0 – 1) and the query words
 * that belong to the performer's name. The performer is the name parsed from the title; for
 * official videos the channel name counts as well ("Aurora Lane Official").
 */
function artistMatch(queryTokens: readonly string[], artist: string, channelTitle: string, kind: VideoKind): { score: number; nameTokens: string[] } {
  const names = [tokenize(artist)];
  if (kind === 'official_mv') names.push(tokenize(channelTitle).filter((token) => !CHANNEL_NOISE.has(token)));
  const queryText = queryTokens.join(' ');
  let best = { score: 0, nameTokens: [] as string[] };
  for (const nameTokens of names) {
    if (nameTokens.length === 0) continue;
    const score = queryMatch(nameTokens, queryText);
    if (score > best.score) best = { score, nameTokens };
  }
  return best;
}

/**
 * How well a video fits the user's country (0 – 1): a trusted source listed for that country or a
 * local karaoke brand keyword in the title counts fully, the country's own karaoke word partly.
 */
function regionFit(video: RawVideo, context: RankContext): number {
  const country = context.country?.toUpperCase() ?? null;
  const trusted = matchTrustedChannel(video, context.rules.trustedChannels);
  if (trusted && country && trusted.countries.includes(country)) return 1;
  const tokens = tokenize(`${video.title} ${video.channelTitle}`);
  const squashed = tokens.join('');
  if (context.profile.brands.some((brand) => containsKeyword(tokens, squashed, brand))) return 1;
  const local = context.profile.karaoke[0];
  if (local && containsKeyword(tokens, squashed, local)) return 0.6;
  return 0;
}

/** A provider result in the shape the rest of the app uses: classified, with parsed song info. */
export function toVideo(raw: RawVideo, profile: KeywordProfile | undefined, rules: Pick<SearchRules, 'trustedChannels'>, playback: PlaybackStatus | null = null): Video {
  const info = parseSongInfo(raw.title, raw.channelTitle);
  const version = songVersion(raw.title);
  return {
    videoId: raw.videoId,
    title: raw.title,
    channelId: raw.channelId,
    channelTitle: raw.channelTitle,
    durationSec: raw.durationSec,
    kind: classifyVideo(raw, profile),
    // A source whose video cannot be played here is not a source to recommend.
    trusted: playback !== 'blocked' && playback !== 'suspect' && matchTrustedChannel(raw, rules.trustedChannels) !== null,
    ...(playback ? { playback } : {}),
    songTitle: info.songTitle,
    artist: info.artist,
    ...(version !== 'standard' ? { version } : {}),
  };
}

export interface ScoredVideo {
  video: Video;
  score: number;
  /** The parts of the score, for the operator's preview and for tests. */
  parts: { tier: number; title: number; artist: number; region: number; verified: number };
}

/** The two names of a title, song and singer, whichever comes first, without remarks in brackets. */
const namesOf = ({ songTitle, artist }: Pick<Video, 'songTitle' | 'artist'>): string[] =>
  [songTitle, artist].map((name) => squash(name.replace(/[(（\[【][^)）\]】]*[)）\]】]/g, ' ')) || squash(name)).filter((name) => name !== '');

/**
 * D-213: do two titles name the same song? One name is the same, and the other one is too, is missing,
 * or is written in another script, where it cannot be compared ("팀 - 사랑한 만큼" and "사랑한만큼 - Tim").
 */
export function mayBeSameSong(a: Pick<Video, 'songTitle' | 'artist'>, b: Pick<Video, 'songTitle' | 'artist'>): boolean {
  const [first, second] = [namesOf(a), namesOf(b)];
  return first.some((name, i) =>
    second.some((other, j) => {
      if (name !== other) return false;
      const [rest, otherRest] = [first[1 - i], second[1 - j]];
      if (!rest || !otherRest || rest.includes(otherRest) || otherRest.includes(rest)) return true;
      const scripts = scriptsOf(otherRest);
      return !scriptsOf(rest).some((script) => scripts.includes(script));
    }),
  );
}

/** The base score of a video type; trusted karaoke sources are lifted (work order §4.3 order). */
export function tierScore(kind: VideoKind, trusted: boolean, rules: SearchRules): number {
  const base = rules.kindWeights[kind] ?? 0;
  if (!trusted) return base;
  return kind === 'karaoke' ? base + rules.trustedBonus : Math.max(base, rules.trustedTierWeight);
}

/**
 * Classify, filter and order provider results:
 *   score = type tier + title match + artist match + regional fit + "played here before" bonus
 * with the provider's own order as the tie-breaker. Tracks without the melody or in another key get
 * no bonus, so the ordinary track leads. Covers and live recordings, then videos about
 * a song that are not the song, come after the songs (`songFit`). Videos known not to play inside this site are
 * kept — the user sees why the song they expected is not offered — but always come last. Results that share no word with the query are
 * kept (the provider matched them in another language or script); they simply rank by type.
 */
export function scoreVideos(videos: readonly RawVideo[], context: RankContext): ScoredVideo[] {
  const { rules } = context;
  const queryTokens = contentTokens(context.query, context.profile);
  const seen = new Set<string>();
  const scored: Array<ScoredVideo & { order: number; changed: boolean }> = [];
  videos.forEach((raw, order) => {
    if (seen.has(raw.videoId)) return;
    seen.add(raw.videoId);
    if (exclusionReason(raw, context) !== null) return;
    const video = toVideo(raw, context.profile, rules, playbackStatus(raw, context));
    const { kind, trusted } = video;
    const artist = artistMatch(queryTokens, video.artist, raw.channelTitle, kind);
    // The words that name the performer are not counted a second time as a title match.
    const nameSquashed = artist.nameTokens.join('');
    const songTokens = artist.score > 0 ? queryTokens.filter((token) => tokenMatch(token, artist.nameTokens, nameSquashed) < 1) : queryTokens;
    // When the whole query is one name, it cannot be told apart from a song title (titles are
    // written both as "artist - song" and "song - artist"): it counts as a title match only.
    const namesPerformer = artist.score > 0 && songTokens.length > 0;
    // D-207: a track without its melody or in another key gets nothing for its channel or for having
    // played here, so it comes after the ordinary track of the song and before lyrics videos.
    const changed = kind === 'karaoke' && isChangedTrack(raw.title, context.query);
    const parts = {
      tier: changed ? tierScore(kind, false, rules) - 1 : tierScore(kind, trusted, rules),
      title: queryMatch(namesPerformer ? songTokens : queryTokens, raw.title) * rules.titleMatchWeight,
      artist: namesPerformer ? artist.score * rules.artistMatchWeight : 0,
      region: changed ? 0 : regionFit(raw, context) * rules.regionFitWeight,
      verified: video.playback === 'ok' && !changed ? (rules.verifiedBonus ?? 0) : 0,
    };
    scored.push({
      order,
      changed,
      parts,
      score: parts.tier + parts.title + parts.artist + parts.region + parts.verified,
      video,
    });
  });
  // Refused videos last; before them the suspects (their channel is known for refusing).
  const blocked = (entry: ScoredVideo) => (entry.video.playback === 'blocked' ? 2 : entry.video.playback === 'suspect' ? 1 : 0);
  // This is a karaoke app: covers and live recordings come after the songs, videos about a song
  // (teasers, interviews, dance practice) after those — unless the search asked for them.
  // A karaoke video is the song, whatever else its title says — but for a person singing in a noraebang.
  const fitOf = ({ video }: ScoredVideo) => (video.kind !== 'karaoke' ? songFit(video.title, context.query) : !video.trusted && isSomebodySinging(video.title, context.query) ? 1 : 0);
  const fit = new Map(scored.map((entry) => [entry, fitOf(entry)]));
  // D-213: the ordinary track may name the singer otherwise than the search ("팀" for "Tim") and so match
  // it less than a track in another key: that one still comes after it.
  const ordinary = scored.filter((entry) => entry.video.kind === 'karaoke' && !entry.changed && fit.get(entry) === 0);
  for (const entry of scored) {
    if (!entry.changed) continue;
    const least = Math.min(...ordinary.filter((other) => blocked(other) === blocked(entry) && mayBeSameSong(other.video, entry.video)).map((other) => other.score));
    if (entry.score < least) continue;
    entry.parts.tier -= entry.score - least + 1;
    entry.score = least - 1;
  }
  scored.sort((a, b) => blocked(a) - blocked(b) || fit.get(a)! - fit.get(b)! || b.score - a.score || a.order - b.order);
  return scored.map(({ video, score, parts }) => ({ video, score, parts }));
}

export function rankVideos(videos: readonly RawVideo[], context: RankContext): Video[] {
  return scoreVideos(videos, context).map((entry) => entry.video);
}
