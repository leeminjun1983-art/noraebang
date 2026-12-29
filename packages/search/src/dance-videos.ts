import type { PlaybackStatus } from '@gk/shared-types';
import { namedIn, nameVariants, type NameAliases } from './song-match';
import { tokenize } from './text';
import type { RawVideo } from './types';

/**
 * Choreography videos for the dance coach (M12, D-095): the song's dance practice video shown
 * beside the karaoke video. Pure helpers; the server makes the one provider search.
 */

/** Most candidates kept for one song (the next one is tried when the player refuses one). */
export const DANCE_VIDEO_CANDIDATES = 3;

/** Words that mark a dance video in a title, in the languages the app serves. */
const DANCE_MARKERS = /안무|댄스|dance|choreo|ダンス|振り付け|振付|舞蹈|编舞|編舞|跳舞/i;

/** Videos that show the dance poorly for practice or follow another arrangement of the song. */
const UNSUITED =
  /tutorial|강좌|배우기|튜토리얼|reaction|리액션|medley|메들리|mashup|remix|리믹스|kpop\s*in\s*public|random\s*play|랜덤\s*플레이|shorts|#short|slow|느리게|0\.\d+x|teaser|티저/i;
/** Covers: kept out of the official practice videos, wanted in the search for one dancer (D-107). */
const COVER = /cover\s*dance|dance\s*cover|커버\s*댄스|댄스\s*커버|안무\s*커버|커버/i;
/** D-141: only a piece of the dance, or filmed so that it cannot be followed (another angle, upright, the face, cut together). */
const PARTIAL =
  /쇼츠|숏츠|숏폼|\bshorts?\b(?!\s*hair)|틱톡|tik\s*tok|릴스|\breels\b|챌린지|challenge|(?<!\d)1\s*절|(?:1st|first)\s*verse|후렴|\bchorus\b|하이라이트|highlight|\bangles?\b|앵글|세로\s*(?:캠|영상|ver)|vertical|페이스\s*캠|face\s*cam|교차\s*편집|stage\s*mix|파트\s*(?:별|스위치|체인지)|part\s*switch/gi;

/** D-145: another arrangement of the song ("7080 버전", sped up, acoustic...): a dance to it does not fit the song's moves. A music video of it is fine (the operator), as long as it runs with the song. */
const ARRANGED =
  /(?:\d0){1,2}\s*(?:년대|s|'s)?\s*(?:버전|ver(?:sion)?\b|스타일|감성)|레트로\s*(?:버전|ver)|(?:retro|acoustic|piano|band|rock|jazz|orchestra(?:l)?|city\s*pop|disco|ballad|trot)\s*ver|(?:어쿠스틱|피아노|밴드|락|록|재즈|오케스트라|시티팝|디스코|발라드|트로트|국악|동요)\s*(?:버전|ver)|sped\s*up|speed\s*up|slowed|nightcore|배속|편곡|리믹스|\bremix\b|mash\s*up|매쉬업|(?<![a-z])ai\s*(?:커버|버전|cover|ver)/gi;
const ARRANGED_ONCE = new RegExp(ARRANGED.source, 'i');

/** D-141: the title tells a piece or an angle only. A word that is in the song's own name does not count. */
export function partialTitle(title: string, song = '', kind: 'dance' | 'mv' = 'dance'): boolean {
  const flat = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const own = flat(song);
  const text = title.normalize('NFKC');
  return [...(text.match(PARTIAL) ?? []), ...(kind === 'dance' ? (text.match(ARRANGED) ?? []) : [])].some((word) => !own.includes(flat(word)));
}

/** D-142: the title says that one person dances ("1인 안무", "solo ver."). The quick look still checks it. */
const SINGLE = /(?<!\d)1\s*인|한\s*명|혼자|솔로\s*(?:안무|댄스|ver)|\bsolo\b/i;
/** The title says that it is a dance. */
export const isDanceTitle = (title: string): boolean => DANCE_MARKERS.test(title.normalize('NFKC'));
/** The title says that somebody else dances the song. */
export const coverTitle = (title: string): boolean => COVER.test(title.normalize('NFKC'));
export function soloTitle(title: string): boolean {
  const text = title.normalize('NFKC');
  return SINGLE.test(text) && !GROUP.test(text);
}

/** D-167: a dance of its own set to the song (line dance, zumba), not the song's choreography. A word of the song's own name does not count. */
const OWN_STEPS = /라인\s*댄스|\bline\s*dance|줌바|zumba/i;
export function ownSteps(title: string, song = ''): boolean {
  return OWN_STEPS.test(title.normalize('NFKC')) && !OWN_STEPS.test(song.normalize('NFKC'));
}

/** How far apart the lengths of two uploads of one video may be: a title card cut, the last second gone. */
const SAME_SEC = 2;
const PRACTICE = /practice|연습/i;
const FRAMING = /fix(?:ed)?\s*(?:cam|ver)|고정|moving|무빙|full\s*(?:cam|body)|close/i;

/**
 * D-142 — the same dance video uploaded twice (often by another channel): as long, mirrored alike,
 * and either the same title apart from marks like "[4K]", or both the singer's practice video
 * filmed the same way. Covers are only told by their title: other dancers dance as long.
 */
export function sameUpload(a: { title: string; durationSec: number | null }, b: { title: string; durationSec: number | null }): boolean {
  if (a.durationSec === null || b.durationSec === null || Math.abs(a.durationSec - b.durationSec) > SAME_SEC) return false;
  const [x, y] = [a.title.normalize('NFKC'), b.title.normalize('NFKC')];
  if (MIRRORED.test(x) !== MIRRORED.test(y)) return false;
  const key = (title: string) => [...new Set(tokenize(title.replace(/\b(?:4k|8k|hd|fhd|uhd|60\s*fps|1080p|2160p)\b/gi, ' ')))].sort().join(' ');
  if (key(x) !== '' && key(x) === key(y)) return true;
  const framing = (title: string) => (FRAMING.exec(title)?.[0] ?? '').toLowerCase().replace(/\s+/g, '');
  const own = (title: string) => PRACTICE.test(title) && !COVER.test(title) && !SINGLE.test(title);
  return own(x) && own(y) && framing(x) === framing(y);
}

/**
 * D-109 — how the camera films the dance. A fixed camera (practice videos, "fix cam") shows the
 * whole body from one place all through, which is what can be learned; music videos, stage
 * performances and "moving" versions cut between angles and close-ups. These come last.
 */
const FIXED_CAMERA = /practice|연습|fix(?:ed)?\s*(?:cam|ver)|고정\s*캠|full\s*body|풀\s*캠|choreography\s*video|안무\s*영상/i;
const MOVING_CAMERA =
  /m\/v|\bmv\b|music\s*video|뮤직\s*비디오|뮤비|moving\s*ver|무빙|stage|무대|live|라이브|inkigayo|인기가요|music\s*bank|뮤직뱅크|m\s*countdown|엠카|show\s*champion|쇼챔|show!\s*music\s*core|음악중심|the\s*show|더쇼|comeback\s*show|컴백\s*쇼|performance\s*video|교차\s*편집|stage\s*mix/i;

/** D-109: 0 a fixed camera, 1 not said, 2 a camera that moves (see FIXED_CAMERA). */
export function cameraRank(title: string): 0 | 1 | 2 {
  const text = title.normalize('NFKC');
  if (MOVING_CAMERA.test(text)) return 2;
  return FIXED_CAMERA.test(text) ? 0 : 1;
}

/** Mirrored: left and right swapped (D-107). D-129: learned and turned back when pasted or from a channel. */
const MIRRORED = /mirror|거울|左右反転|镜面|鏡面/i;

/** D-129: the title says the video is mirrored ("거울모드", "Mirrored"). */
export function mirroredTitle(title: string): boolean {
  return MIRRORED.test(title.normalize('NFKC'));
}

/**
 * D-117 — more than one person dancing: a team, crew or group cover, "N명/N인" with N of 2 or more.
 * One person is learned far more surely (D-107), so these are left out before anything is played.
 */
const GROUP = /\b(?:team|crew|group|members?|duo|trio)\b|단체|팀\s*커버|크루|멤버\s*전원|듀오|트리오|(?:^|[^\d])(?:[2-9]|1\d)\s*(?:인|명|people|persons?)(?![가-힣a-z])/i;

/** D-117: true when a title tells more than one person dances. */
export function groupTitle(title: string): boolean {
  return GROUP.test(title.normalize('NFKC'));
}

/** D-205 — a dance made for two: "2인 안무", "듀오", "two people". A bigger group that names a duo as well is not one. */
const DUET = /\b(?:duo|duet|two[- ]person)\b|듀오|듀엣|(?:^|[^\d~-])2\s*(?:인|명|people|persons?)(?![가-힣a-z])/i;
const BIGGER = /(?:^|[^\d])(?:[3-9]|1\d)\s*(?:인|명|people|persons?)(?![가-힣a-z])|\b(?:team|crew|group|trio)\b|단체|크루|트리오/i;

/** D-205: true when a title tells that exactly two people dance. */
export function duetTitle(title: string): boolean {
  const text = title.normalize('NFKC');
  return DUET.test(text) && !BIGGER.test(text);
}

export interface DanceSong {
  songTitle: string;
  artist: string;
  /** Length of the karaoke video in seconds, when known. */
  durationSec: number | null;
}

/** The provider query for a song's dance practice video, or null when the song has no usable name. */
export function danceVideoQuery(song: Pick<DanceSong, 'songTitle' | 'artist'>): string | null {
  const title = song.songTitle.trim();
  if (tokenize(title).join('').length < 2) return null;
  return [song.artist.trim(), title, 'dance practice 안무'].filter(Boolean).join(' ').slice(0, 200);
}

/**
 * D-107 — the provider query for one person dancing the song (covers, fancams), searched in
 * addition to the practice video: one dancer is learned more surely than a group.
 */
export function danceSoloQuery(song: Pick<DanceSong, 'songTitle' | 'artist'>): string | null {
  const title = song.songTitle.trim();
  if (tokenize(title).join('').length < 2) return null;
  return [song.artist.trim(), title, '1인안무 dance cover'].filter(Boolean).join(' ').slice(0, 200);
}

/** D-168 — the same in other words, for a song whose first two searches brought nothing that fits. */
export function danceOtherQuery(song: Pick<DanceSong, 'songTitle' | 'artist'>): string | null {
  const title = song.songTitle.trim();
  if (tokenize(title).join('').length < 2) return null;
  return [title, song.artist.trim(), '커버댄스 솔로 full cover dance'].filter(Boolean).join(' ').slice(0, 200);
}

/** D-139 — the provider query for a song's own music video, or null when the song has no usable name. */
export function musicVideoQuery(song: Pick<DanceSong, 'songTitle' | 'artist'>): string | null {
  const title = song.songTitle.trim();
  if (tokenize(title).join('').length < 2) return null;
  return [song.artist.trim(), title, 'official MV'].filter(Boolean).join(' ').slice(0, 200);
}

const MUSIC_VIDEO = /m\/v|\bmv\b|music\s*video|official\s*video|뮤직\s*비디오|뮤비|ミュージックビデオ|官方/i;
/** Named like a music video, but not the video of the whole song as released. */
const NOT_MUSIC_VIDEO = /karaoke|노래방|instrumental|\binst\b|\bmr\b|lyrics?|가사|behind|비하인드|making|메이킹|sketch|fan\s*made|\bai\b|안무|dance|댄스|choreo|live\s*clip/i;
/** Labels and distributors whose uploads are the video as released. */
const LABEL = /1\s*the\s*k|원더케이|smtown|jyp|yg\s*entertainment|hybe|starship|stone\s*music|cj\s*enm|genie\s*music|지니뮤직|cube|pledis|dsp\s*media|wm\s*entertainment|kakao\s*ent|vevo|\bofficial\b/i;
/** The same video made sharper or smoother and uploaded again by somebody. */
const UPLOADED_AGAIN = /\b(?:4k|8k|uhd)\b|\d{2,3}\s*fps|upscal|remaster/i;
const MUSIC_VIDEOS = 3;

const FANS = /\bfans?\b|팬|lyrics?|가사|cover|커버|reaction|sub(?:s|bed|titles?)\b|자막|archive/i;
/** D-231 — the channel is the singer's or a label's own, not somebody's who uploads their videos again. */
export const officialUpload = (channelTitle: string, artist: string, aliases: NameAliases = []): boolean =>
  !FANS.test(channelTitle.normalize('NFKC')) && (LABEL.test(channelTitle) || (artist !== '' && namedIn(channelTitle, artist, aliases)));

/**
 * D-139 — the provider's answers that are the song's own music video, can be played here and are
 * about as long as the karaoke video. The singer's (or label's) own upload names the singer.
 */
export function pickMusicVideos(videos: readonly RawVideo[], song: DanceSong, context: { karaokeVideoId: string; excluded: (video: RawVideo) => boolean; /** The names in other scripts ("제니", "JENNIE"). */ aliases?: NameAliases }): RawVideo[] {
  const { aliases = [] } = context;
  if (tokenize(song.songTitle).length === 0 || tokenize(song.artist).length === 0) return [];
  const seen = new Set<string>();
  // D-199: the singer's or label's own upload first: it is the one that stays, and is as long as released.
  const own = (video: RawVideo) => (namedIn(video.channelTitle, song.artist, aliases) || LABEL.test(video.channelTitle) ? 0 : UPLOADED_AGAIN.test(video.title) ? 2 : 1);
  return videos
    .filter((video) => {
      if (video.videoId === context.karaokeVideoId || seen.has(video.videoId)) return false;
      const title = video.title.normalize('NFKC');
      if (!MUSIC_VIDEO.test(title) || NOT_MUSIC_VIDEO.test(title) || UNSUITED.test(title) || COVER.test(title)) return false;
      if (!namedIn(title, song.songTitle, aliases)) return false;
      if (!namedIn(title, song.artist, aliases) && !namedIn(video.channelTitle, song.artist, aliases)) return false;
      if (video.live || video.embeddable === false || context.excluded(video) || !lengthFits(video.durationSec, song.durationSec)) return false;
      seen.add(video.videoId);
      return true;
    })
    // The song as released first, another arrangement of it after that.
    .sort((a, b) => Number(ARRANGED_ONCE.test(a.title.normalize('NFKC'))) - Number(ARRANGED_ONCE.test(b.title.normalize('NFKC'))) || own(a) - own(b))
    .slice(0, MUSIC_VIDEOS);
}

/** D-165: this many videos naming song and singer are enough to do without the others. */
export const NAMED_ENOUGH = 3;

/**
 * D-165 — both the song and the singer are named, by the title or (one of them) by the channel. Which
 * of the two is which does not matter: "RED VELVET | PSYCHO【…】" is read the wrong way round, and
 * then every other dance of the singer would pass for the song.
 */
export function namesSongAndSinger(video: Pick<RawVideo, 'title' | 'channelTitle'>, song: Pick<DanceSong, 'songTitle' | 'artist'>): boolean {
  const title = ` ${tokenize(video.title.normalize('NFKC')).join(' ')} `;
  const channel = ` ${tokenize(video.channelTitle).join(' ')} `;
  const inside = (text: string, name: string) => nameVariants(name).some((variant) => text.includes(` ${variant.join(' ')} `));
  const inTitle = [inside(title, song.songTitle), inside(title, song.artist)] as const;
  return (inTitle[0] && inTitle[1]) || (inTitle[0] && inside(channel, song.artist)) || (inTitle[1] && inside(channel, song.songTitle));
}

/**
 * The provider's answers that are a dance video of this song and can be played here: filmed by a
 * fixed camera first, by a moving one last (D-109), otherwise the closest in length first (D-169). `excluded` tells a video this app may not show (region, embedding, live);
 * `playback` is what visitors' players reported about a video.
 */
export function pickDanceVideos(
  videos: readonly RawVideo[],
  song: DanceSong,
  context: {
    karaokeVideoId: string;
    excluded: (video: RawVideo) => boolean;
    playback?: (video: RawVideo) => PlaybackStatus | null;
    /** How many to keep (more than are shown, when some may be blocked where a visitor is). */
    max?: number;
    /** D-107: one dancer wanted: covers are kept and mirrored videos left out. */
    solo?: boolean;
  },
): RawVideo[] {
  const max = context.max ?? DANCE_VIDEO_CANDIDATES;
  const songName = tokenize(song.songTitle).join('');
  const songWords = ` ${tokenize(song.songTitle).join(' ')} `;
  const artistWords = ` ${tokenize(song.artist).join(' ')} `;
  // A short name ("ON", "Go") is found in too many titles: the artist must be named too.
  const needsArtist = songName.length < 4;
  // Without a singer a short name cannot be told apart from other songs.
  if (needsArtist && artistWords.trim().length === 0) return [];
  const picked: RawVideo[] = [];
  const seen = new Set<string>();
  for (const video of videos) {
    if (video.videoId === context.karaokeVideoId || seen.has(video.videoId)) continue;
    const title = video.title.normalize('NFKC');
    if (!DANCE_MARKERS.test(title) || UNSUITED.test(title) || partialTitle(title, song.songTitle)) continue;
    if (context.solo ? MIRRORED.test(title) : COVER.test(title)) continue;
    // D-127: a group, a stage or a moving camera is no longer left out by its title (the operator
    // asked): the short look tells who dances alone. Fixed cameras still come first (below).
    // The song's name must be in the title: a dance video of another song does not help.
    // Whole words in order, so that "On" is not found inside "Another Song".
    const words = ` ${tokenize(title).join(' ')} `;
    if (!songName) continue;
    // D-206: a song written in two ways ("LALALILALA (라라리라라)") is named by one of them, when its singer is named too.
    if (!words.includes(songWords) && !namesSongAndSinger(video, song)) continue;
    const channelWords = ` ${tokenize(video.channelTitle).join(' ')} `;
    if (needsArtist && !namesSongAndSinger(video, song) && !words.includes(artistWords) && !channelWords.includes(artistWords)) continue;
    if (video.live || video.embeddable === false || context.excluded(video)) continue;
    if (context.playback?.(video) === 'blocked') continue;
    if (!lengthFits(video.durationSec, song.durationSec)) continue;
    seen.add(video.videoId);
    picked.push(video);
  }
  // D-165: another song of the singer, or another singer's song of that name, is no use once enough name both.
  const named = picked.filter((video) => namesSongAndSinger(video, song));
  // D-109: fixed-camera videos first, moving cameras last; within each the closest in length (D-169), then the provider's order.
  return (named.length >= NAMED_ENOUGH ? named : picked)
    // D-142: in the search for one dancer, those whose title says so come before all others.
    .map((video, index) => ({ video, index, rank: context.solo && soloTitle(video.title) ? -1 : cameraRank(video.title), gap: lengthGap(video.durationSec, song.durationSec) }))
    .sort((a, b) => a.rank - b.rank || a.gap - b.gap || a.index - b.index)
    .slice(0, max)
    .map(({ video }) => video);
}

/**
 * D-138 — how much shorter or longer than the karaoke video a dance video may be to be played beside
 * it to the end: a karaoke video has a few seconds more before and after the song, a dance video a
 * title card or an ending. First values, to be tuned from what the operator decides.
 */
export const DANCE_LENGTH = { shortest: 0.85, extraSec: 60 } as const;

export type DanceLengthFit = 'fits' | 'short' | 'long' | 'unknown';

/** Shorts and videos of the first verse only are 'short', medleys and long talks 'long'. */
export function danceLengthFit(dance: number | null, karaoke: number | null): DanceLengthFit {
  if (dance === null) return 'unknown';
  if (dance < 60) return 'short';
  if (karaoke === null || karaoke <= 0) return dance > 15 * 60 ? 'long' : 'unknown';
  if (dance < karaoke * DANCE_LENGTH.shortest) return 'short';
  return dance > karaoke + DANCE_LENGTH.extraSec ? 'long' : 'fits';
}

/** D-169: a dance video this close to the karaoke video's length is as good as equally long. */
export const SAME_LENGTH_SEC = 5;
/** D-169 — how far a dance video's length is from the karaoke video's, for taking the closest first: 0 within five seconds; not known: after all others. */
export function lengthGap(dance: number | null, karaoke: number | null): number {
  if (dance === null || karaoke === null || karaoke <= 0) return Number.MAX_SAFE_INTEGER;
  const gap = Math.abs(dance - karaoke);
  return gap <= SAME_LENGTH_SEC ? 0 : gap;
}

const lengthFits = (dance: number | null, karaoke: number | null): boolean => ['fits', 'unknown'].includes(danceLengthFit(dance, karaoke));

/** D-113 — why a pasted or channel dance video is not learned (null: it may be). */
export type DanceInboxSkip = 'unsuited' | 'mirrored' | 'too_short' | 'too_long' | 'live' | 'not_embeddable' | 'group' | 'moving_camera' | 'not_dance';

/**
 * D-113 — a dance video the operator pasted or a registered dance channel uploaded: only what
 * cannot be played in a player here is left out (D-134).
 */
export function danceInboxSkip(video: Pick<RawVideo, 'title' | 'durationSec' | 'live' | 'embeddable'>): DanceInboxSkip | null {
  if (video.live) return 'live';
  if (video.embeddable === false) return 'not_embeddable';
  // D-134 (fixed rule, the operator's words): the operator chose these videos with their own eyes,
  // so nothing is left out by its title, its length or the look before learning — only what cannot
  // be played here at all. (D-127 and D-129 had already let groups, stages and mirrored ones in.)
  return null;
}

/** D-117: the title says it is a dance video (a dance word or a cover). */
export function danceTitle(title: string): boolean {
  const text = title.normalize('NFKC');
  return DANCE_MARKERS.test(text) || COVER.test(text);
}
