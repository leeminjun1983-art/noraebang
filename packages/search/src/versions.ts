import { normalizeText, SONG_VERSIONS, type PlaybackStatus, type SongVersion, type Video, type VideoVersion } from '@gk/shared-types';
import { tokenize } from './text';

/**
 * Karaoke channels publish one song several times: ordinary, without the guide melody, with
 * chorus, in a male or female key ("[멜로디제거] 밤 편지 - 아이유", "[女性キー+4カラオケガイドなし] …").
 * The version is named in a bracketed remark; "멜로디 제거" or "멜로디 미포함" is read anywhere, as no song is called that.
 */
const VERSION_PATTERNS: Array<[Exclude<SongVersion, 'standard'>, RegExp]> = [
  ['no_melody', /멜로디\s*(?:제거|없|미\s*포함|불\s*포함|삭제|뺀)|(?:무|노)\s*멜로디|no[\s-]*melody|melody[\s-]*(removed|off|less)|without[\s-]*melody|ガイド(メロディ)?\s*なし|ガイド無し|无旋律|無旋律|去旋律/i],
  ['male_key', /남자\s*키|남성\s*키|male[\s-]*key|男性\s*キー|男调|男調|男key/i],
  ['female_key', /여자\s*키|여성\s*키|female[\s-]*key|女性\s*キー|女调|女調|女key/i],
  ['chorus', /코러스|chorus|コーラス|和声/i],
];

const BRACKETED = /[[(【［（〈《<{]([^\])】］）〉》>}]{1,60})[\])】］）〉》>}]/g;

/** The version a bracketed remark names, or null when it names none. */
export function versionOfRemark(remark: string): Exclude<SongVersion, 'standard'> | null {
  for (const [version, pattern] of VERSION_PATTERNS) if (pattern.test(remark)) return version;
  return null;
}

const MELODY_REMOVED = /멜로디\s*(?:제거|미\s*포함|불\s*포함|삭제|뺀)|노\s*멜로디|ガイド(?:メロディ)?\s*(?:なし|無し)/;

/** The version a video title names ("standard" when it names none). */
export function songVersion(title: string): SongVersion {
  const text = title.normalize('NFKC');
  for (const match of text.matchAll(BRACKETED)) {
    const version = versionOfRemark(match[1] ?? '');
    if (version) return version;
  }
  return MELODY_REMOVED.test(text) ? 'no_melody' : 'standard';
}

/** "#2키내림", "(-1키)", "(원키+2/B)", "[Key -2]", "남자키": sung in another key. "(원키/C)" is the song's own. */
const KEY_CHANGED = /[-+#♯♭]\s*\d{1,2}\s*(?:키|key\b)|\d\s*키\s*(?:내|올|낮|높|down|up)|(?:내린|올린|낮춘|높인)\s*키|(?:키|key)\s*[-+#♯♭]\s*\d|[남여](?:자|성)?\s*키(?!스)/i;

/** The singer's own recording with its words, by a karaoke channel: "(원곡 + 가사) | 원곡노래방 AR Karaoke Lyrics". Nothing to sing to. */
const WITH_VOICE = /원곡\s*\+\s*가사|(?<![\p{L}\p{N}])AR\s+Karaoke/u;

/**
 * D-244: by a karaoke maker, but not the song to sing from beginning to end on a wide screen: made for
 * the phone held upright, a piece for the shorts feed, one song over and over, sheet music; and
 * "(Instrumental) (Karaoke Version)", which the maker posts beside "(Melody) (Karaoke Version)": no guide melody.
 */
const NOT_THE_TRACK = /세로\s*(?:mr|ver|버전|영상)|#\s*(?:shorts?|쇼츠|숏츠)(?![\p{L}\p{N}])|\d+\s*시간\s*(?:연속|반복)|연속\s*부르기|(?:드럼|피아노|기타)\s*악보|[([]\s*instrumental\s*[)\]]\s*[([]\s*karaoke/iu;

/**
 * D-194 — the ordinary backing track, by its title: no version with something left out or added
 * (the singer's voice neither), and in the song's own key. Whatever is chosen without a person asking for it is one of these.
 */
export function isOrdinaryTrack(title: string): boolean {
  const text = title.normalize('NFKC');
  return songVersion(title) === 'standard' && !KEY_CHANGED.test(text) && !WITH_VOICE.test(text) && !NOT_THE_TRACK.test(text);
}

/**
 * Something is left out of or added to the backing track, or it is in another key, and the search
 * did not ask for that ("밤편지 멜로디제거", "밤편지 여자키", "밤편지 -2키").
 */
export function isChangedTrack(title: string, query = ''): boolean {
  if (isOrdinaryTrack(title)) return false;
  const version = songVersion(title);
  if (version !== 'standard') return versionOfRemark(query.normalize('NFKC')) !== version;
  return !KEY_CHANGED.test(query.normalize('NFKC')) && !tokenize(query).some((token) => token === '키' || token === 'key');
}

/**
 * A karaoke catalogue number in the title — "(KY.49492)", "(TJ 12345)", "[No.98765]". Channels
 * that number their songs mark everything else (announcements, challenges) by its absence.
 */
export function catalogNumber(title: string): string | null {
  const match = /[[(（［]\s*([A-Za-z]{1,4})[.\s-]?(\d{3,6})\s*[\])）］]/.exec(title.normalize('NFKC'));
  return match ? `${match[1]!.toUpperCase()}.${match[2]}` : null;
}

/** The order versions are offered in: the ordinary backing track first. */
export const VERSION_ORDER: readonly SongVersion[] = SONG_VERSIONS;
export const versionRank = (version: SongVersion | undefined): number => VERSION_ORDER.indexOf(version ?? 'standard');

/** Videos of one song from one channel share this key (empty: the song could not be told). */
export function songKey(video: Pick<Video, 'channelId' | 'songTitle' | 'artist'>): string {
  const title = normalizeText(video.songTitle).replace(/\s+/g, '');
  if (!title || !video.channelId) return '';
  return `${video.channelId}|${title}|${normalizeText(video.artist).replace(/\s+/g, '')}`;
}

const playable = (status: PlaybackStatus | undefined) => status !== 'blocked' && status !== 'suspect';

/**
 * One card per song: the versions of a song from the same channel are put together at the place
 * of the best ranked one. The card shows the ordinary version when it is not known to be refused
 * here, otherwise the first version that is; the others are offered on the card.
 */
export function groupVersions(videos: readonly Video[]): Video[] {
  const groups = new Map<string, Video[]>();
  const order: Array<string | Video> = [];
  for (const video of videos) {
    const key = video.kind === 'karaoke' ? songKey(video) : '';
    const members = key ? groups.get(key) : undefined;
    if (!key) {
      order.push(video);
    } else if (!members) {
      groups.set(key, [video]);
      order.push(key);
    } else if (members.some((member) => (member.version ?? 'standard') === (video.version ?? 'standard'))) {
      order.push(video); // the same version twice (re-uploads): both stay
    } else {
      members.push(video);
    }
  }
  return order.map((entry) => {
    if (typeof entry !== 'string') return entry;
    const members = groups.get(entry)!;
    if (members.length === 1) return members[0]!;
    const sorted = [...members].sort((a, b) => versionRank(a.version) - versionRank(b.version));
    const main = sorted.find((member) => playable(member.playback)) ?? sorted[0]!;
    const versions: VideoVersion[] = sorted.map((member) => ({
      videoId: member.videoId,
      version: member.version ?? 'standard',
      title: member.title,
      durationSec: member.durationSec,
      ...(member.playback ? { playback: member.playback } : {}),
    }));
    return { ...main, versions };
  });
}

/** The card's video switched to another of its versions (title, length and playback follow). */
export function pickVersion(video: Video, videoId: string): Video {
  const chosen = video.versions?.find((entry) => entry.videoId === videoId);
  if (!chosen || chosen.videoId === video.videoId) return video;
  const { playback: _drop, ...rest } = video;
  return { ...rest, videoId: chosen.videoId, title: chosen.title, durationSec: chosen.durationSec, version: chosen.version, ...(chosen.playback ? { playback: chosen.playback } : {}) };
}

/**
 * The card as this user wants to see it: the version they chose in their settings first among the
 * offered ones, and shown on the card when the channel published it and it is not known to be
 * refused (or possibly refused) here. Otherwise the card stays as it was — the ordinary version,
 * or the first one that plays.
 */
export function preferVersion(video: Video, preferred: SongVersion): Video {
  const versions = video.versions;
  if (!versions || versions.length < 2 || preferred === 'standard') return video;
  const index = versions.findIndex((entry) => entry.version === preferred);
  if (index < 0) return video;
  const wanted = versions[index]!;
  const ordered = [wanted, ...versions.slice(0, index), ...versions.slice(index + 1)];
  const shown = playable(wanted.playback) ? pickVersion(video, wanted.videoId) : video;
  return { ...shown, versions: ordered };
}
