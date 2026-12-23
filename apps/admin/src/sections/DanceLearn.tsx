'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DIFFICULTIES, PUBLISH_SCORE, learnedScore, scoreOf, encodeLearned, learnedCoverage, learnedPose, rescanStretches, type Difficulty, type LearnedDance } from '@gk/dance-coach';
import { isAppError, parseYouTubeVideoId } from '@gk/shared-types';
import { Badge, Button, Notice, cn } from '@gk/ui';
import { TextInput } from '@/components/fields';
import { adminApi } from '@/lib/api';
import { findTiming, timingText, type TimingOutcome } from '@/lib/learn/align';
import { runAutoLearning, type AutoStatus, type LearnFocus } from '@/lib/learn/auto';
import { drawPose } from '@/lib/learn/draw';
import { LearnSession } from '@/lib/learn/session';
import type { Candidate, DanceChannel, InboxIntake, InboxItem, LearnAttempt, LearnedSummary, LearnedUpgradeView, LearnProgress, LearnQueue, ListingCheck, SongLinkView, SongMatch } from '@/lib/learn/types';
import { useAdminLang, useTx } from '@/lib/tx';
import { AttemptStep } from './dance/AttemptStep';
import { ChannelList } from './dance/ChannelList';
import { ChecksTable } from './dance/ChecksTable';
import { LearnedStep, isPublished } from './dance/LearnedStep';
import { PasteBar } from './dance/PasteBar';
import { ReadyStep } from './dance/ReadyStep';
import { SongStep } from './dance/SongStep';
import { qualityText, scoreText, upgradeText } from './dance/texts';
import { isMirroredVideo } from '@/lib/learn/mirrored';

/**
 * D-122 — the steps of the dance coach screen (design A): split over two menus — 안무영상검수 (`videos`:
 * which videos, which song) and 댄스모션검수 (`motion`: the review steps, what is shown to
 * visitors, what is learned next, learning one video by hand, and the settings).
 */
export type DanceTab = 'timing' | 'song' | 'ready' | 'review' | 'filtered' | 'done' | 'queue' | 'manual' | 'settings' | 'channels';
export type DancePart = 'videos' | 'motion';

type Phase = 'idle' | 'learning' | 'learned' | 'saved';
/** D-122: one video scanned now from a review step: its song, and the stretches to play slower. */
interface ScanPlan {
  songVideoId: string | null;
  slow?: Array<{ fromSec: number; toSec: number }>;
}
/**
 * D-100 (trial) — the coach learns a song's choreography from its dance video on this screen:
 * the video plays in the official player, this tab is shared with the operator's permission and
 * the dancer in the centre of the formation is followed. The result is stored for the noraebang
 * video, so every visitor's coach can dance it later.
 */
export function DanceLearn({ part, settings }: { part: DancePart; settings?: ReactNode }) {
  // Each menu keeps its own open step; the scan, the player and the shared tab are one for both.
  const [tabs, setTabs] = useState<Record<DancePart, DanceTab>>({ videos: 'song', motion: 'timing' });
  const tab = tabs[part];
  const setTab = (next: DanceTab) => setTabs((now) => ({ ...now, [part]: next }));
  const tx = useTx();
  const { lang } = useAdminLang();
  const [songInput, setSongInput] = useState('');
  const [danceInput, setDanceInput] = useState('');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [songMatch, setSongMatch] = useState<{ danceVideoId: string; state: 'loading' | 'done' | 'failed'; title: string; songs: SongMatch[] } | null>(null);
  const [chosenSong, setChosenSong] = useState<SongMatch | null>(null);
  const [message, setMessage] = useState<{ tone: 'info' | 'warning' | 'danger' | 'success'; text: string } | null>(null);
  const messageRef = useRef(message);
  messageRef.current = message;
  const [shared, setShared] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState<LearnProgress>({ seconds: 0, frames: 0, people: 0, rate: 1, hidden: false });
  const [result, setResult] = useState<LearnedDance | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('hard');
  const [list, setList] = useState<LearnedSummary[] | null>(null);
  const [listing, setListing] = useState<Record<string, ListingCheck[]> | null>(null);
  const [links, setLinks] = useState<Record<string, SongLinkView[]>>({});
  const [queue, setQueue] = useState<LearnQueue | null>(null);
  const [attempts, setAttempts] = useState<LearnAttempt[] | null>(null);
  // D-113: pasted dance videos and registered dance channels.
  const [inbox, setInbox] = useState<{ items: InboxItem[]; channels: DanceChannel[] } | null>(null);
  // D-114: the scan fills the screen while it runs, and goes on with the song's other dance videos.
  const [wide, setWide] = useState(false);
  const [followChannel, setFollowChannel] = useState(true);
  const operatorStopped = useRef(false);
  const [auto, setAuto] = useState<AutoStatus>({ running: false, kept: 0, review: 0, current: '', note: '', dancers: null });
  const autoOn = useRef(false);

  const playerBox = useRef<HTMLDivElement | null>(null);
  const preview = useRef<HTMLCanvasElement | null>(null);
  // The player, the shared tab and the pose estimator (lib/learn/session.ts).
  const session = useRef<LearnSession | null>(null);
  session.current ??= new LearnSession({
    box: () => playerBox.current,
    locale: lang,
    onShareEnded: () => {
      setShared(false);
      autoOn.current = false;
    },
  });
  const learning = session.current;
  const difficultyRef = useRef(difficulty);
  difficultyRef.current = difficulty;
  // D-113: while a noraebang video plays to check the start, the moves are shifted by this much.
  const shiftRef = useRef(0);

  const songVideoId = parseYouTubeVideoId(songInput.trim());
  const danceId = parseYouTubeVideoId(danceInput.trim());

  const reloadList = async () => {
    try {
      setList((await adminApi<{ learned: LearnedSummary[] }>('/dance/learned')).learned);
    } catch {
      setList([]);
    }
    try {
      setListing((await adminApi<{ listing: Record<string, ListingCheck[]> }>('/dance/learned-listing')).listing);
    } catch {
      setListing(null);
    }
    try {
      setLinks((await adminApi<{ links: Record<string, SongLinkView[]> }>('/dance/learned-links')).links);
    } catch {
      setLinks({});
    }
  };

  useEffect(() => {
    void reloadList();
    void reloadAuto();
    return () => {
      autoOn.current = false;
      session.current?.dispose();
    };
  }, []);

  const ensurePlayer = () => learning.player();

  // D-110: the dance video names its song: its title is read and matched with the noraebang catalogue.
  useEffect(() => {
    setChosenSong(null);
    if (!danceId) {
      setSongMatch(null);
      return;
    }
    let live = true;
    setSongMatch({ danceVideoId: danceId, state: 'loading', title: '', songs: [] });
    adminApi<{ title: string; songs: SongMatch[] }>(`/dance/song-match?danceVideoId=${encodeURIComponent(danceId)}`)
      .then((answer) => {
        if (!live) return;
        setSongMatch({ danceVideoId: danceId, state: 'done', title: answer.title, songs: answer.songs });
        // D-114: a sure match (the only one, or the singer named in the title) is chosen at once.
        const sure = answer.songs.length === 1 || answer.songs[0]?.artistFound ? answer.songs[0] : undefined;
        if (sure) chooseSong(sure, false);
      })
      .catch(() => {
        if (live) setSongMatch({ danceVideoId: danceId, state: 'failed', title: '', songs: [] });
      });
    return () => {
      live = false;
    };
  }, [danceId]);

  /** `replace`: the noraebang video entered is replaced (false: only filled in when empty). */
  const chooseSong = (song: SongMatch, replace = true) => {
    setChosenSong(song);
    const first = song.videos[0]?.videoId;
    if (first) setSongInput((current) => (replace || !parseYouTubeVideoId(current.trim()) ? first : current));
  };

  // D-114: the song's noraebang video, or the one of the song chosen for the dance video entered.
  const songForSearch = songVideoId ?? chosenSong?.videos[0]?.videoId ?? null;

  const findDanceVideo = async (): Promise<Candidate[]> => {
    if (!songForSearch) {
      setMessage({ tone: 'warning', text: tx('먼저 노래방 영상 링크를 넣거나, 안무 영상을 넣고 곡을 골라 주세요.', 'First enter a noraebang video link, or enter a dance video and pick its song.') });
      return [];
    }
    setMessage(null);
    try {
      // D-114: the practice videos and those of one person dancing the song (solo first).
      const answer = await adminApi<{ candidates: Candidate[]; busy: boolean }>(`/dance/song-videos?videoId=${encodeURIComponent(songForSearch)}`);
      const found = answer.candidates;
      setCandidates(found);
      // A dance video the operator entered is kept: what was found is offered in the list below it.
      if (found[0] && !danceId) setDanceInput(found[0].videoId);
      else if (found[0]) setMessage({ tone: 'info', text: tx('넣어 둔 안무 영상은 그대로 두었습니다. 찾은 영상으로 바꾸려면 아래 목록에서 고르세요.', 'The dance video you entered is kept. Pick one from the list below to use a found one instead.') });
      else if (answer.busy) setMessage({ tone: 'warning', text: tx('오늘 안무 영상 찾기 한도를 다 썼습니다. 안무 영상 ID를 직접 넣을 수 있습니다.', "Today's dance video searches are used up. You can enter a dance video id yourself.") });
      else setMessage({ tone: 'warning', text: tx('이 노래의 안무 영상을 찾지 못했습니다. 안무 영상 ID를 직접 넣을 수 있습니다.', 'No dance video was found for this song. You can enter a dance video id yourself.') });
      return found;
    } catch (error) {
      setMessage({ tone: 'danger', text: `${tx('안무 영상 찾기에 실패했습니다', 'Looking for the dance video failed')}: ${isAppError(error) ? error.message : String(error)}` });
      return [];
    }
  };

  const share = async () => {
    setMessage(null);
    if (await learning.share()) setShared(true);
    else setMessage({ tone: 'warning', text: tx('화면 공유가 허락되지 않았습니다. 공유 창에서 "이 탭"을 골라 주세요.', 'Screen sharing was not allowed. Pick "this tab" in the sharing window.') });
  };

  const loadEngine = async (): Promise<boolean> => {
    if (await learning.loadEngine()) return true;
    setMessage({ tone: 'danger', text: tx('동작 분석 프로그램을 불러오지 못했습니다.', 'The motion analysis could not be loaded.') });
    return false;
  };

  const report = { progress: setProgress, pose: (pose: Parameters<typeof drawPose>[1], feet?: Parameters<typeof drawPose>[2]) => drawPose(preview.current, pose, feet) };

  // D-114: what was scanned is saved at once. Then, when asked, the channel of that video is read
  // (a channel of one person dancing has many more song choreographies) and the automatic learning
  // goes on with its dance videos, one after another.
  const startLearning = async (id: string | null = danceId, plan?: ScanPlan) => {
    if (!id || !learning.shared || scanning.current) return;
    scanning.current = true;
    try {
      await scanOne(id, plan);
    } finally {
      scanning.current = false;
    }
  };
  const scanning = useRef(false);

  const scanOne = async (id: string, plan?: ScanPlan) => {
    runRef.current = plan ? { song: null, songVideoId: plan.songVideoId } : { song: songMatch?.danceVideoId === id ? chosenSong : null, songVideoId };
    operatorStopped.current = false;
    setMessage(null);
    setResult(null);
    if (!(await loadEngine()) || operatorStopped.current || !learning.shared) return;
    setPhase('learning');
    setWide(true);
    const mirrored = await isMirroredVideo(id);
    const outcome = await learning.learnVideo(id, report, plan?.slow ? { slow: plan.slow, mirrored } : { mirrored });
    if (outcome.kind === 'done' && outcome.dance) {
      setResult(outcome.dance);
      setPhase('learned');
      if (!(await save(outcome.dance))) return;
    } else {
      setPhase('idle');
      if (outcome.kind === 'done') setMessage({ tone: 'warning', text: tx('댄서를 한 번도 찾지 못했습니다. 플레이어가 화면에 다 보이는지 확인해 주세요.', 'No dancer was found. Check that the whole player is on screen.') });
      if (outcome.kind === 'unplayable') setMessage({ tone: 'warning', text: tx('이 안무 영상이 재생되지 않았습니다.', 'This dance video did not play.') });
      if (outcome.kind === 'too_long') setMessage({ tone: 'warning', text: tx('15분보다 긴 영상은 익히지 않습니다.', 'Videos longer than 15 minutes are not learned.') });
    }
    // The operator stopped (or stopped sharing): nothing more is scanned.
    if (outcome.kind === 'stopped' || operatorStopped.current || !learning.shared) return;
    if (followChannelRef.current && !plan) await scanChannelOf(id);
  };

  const followChannelRef = useRef(followChannel);
  followChannelRef.current = followChannel;
  const candidatesRef = useRef(candidates);
  candidatesRef.current = candidates;
  const listRef = useRef(list);
  listRef.current = list;
  const songMatchRef = useRef(songMatch);
  songMatchRef.current = songMatch;
  /** The song being scanned: what the operator chose when the scan began. */
  const runRef = useRef<{ song: SongMatch | null; songVideoId: string | null }>({ song: null, songVideoId: null });

  /** D-114: registers the channel of a dance video (all its videos are read and matched to songs) and scans them. */
  const scanChannelOf = async (danceVideoId: string) => {
    const before = messageRef.current?.text ?? '';
    let followFocus: LearnFocus | null = null;
    try {
      const added = await adminApi<{ channel: DanceChannel; intake: InboxIntake }>('/dance/channels', { method: 'POST', body: { channel: `https://www.youtube.com/watch?v=${danceVideoId}` } });
      followFocus = { videos: [], channels: [added.channel.channelId] };
      const name = added.channel.title || added.channel.channelId;
      setMessage({
        tone: 'success',
        text: `${before ? `${before} ` : ''}${tx(
          `채널 '${name}'의 영상을 조회했습니다: 새로 넣음 ${added.intake.added}개, 곡 찾음 ${added.intake.ready}개, 곡 확인 필요 ${added.intake.noSong}개, 제외 ${added.intake.skipped}개. 곡을 찾은 안무 영상을 이어서 스캔합니다.`,
          `Read the videos of the channel '${name}': ${added.intake.added} added, song found ${added.intake.ready}, song to pick ${added.intake.noSong}, left out ${added.intake.skipped}. The dance videos with their song found are scanned next.`,
        )}`,
      });
    } catch (error) {
      setMessage({
        tone: 'warning',
        text: `${before ? `${before} ` : ''}${tx('이 영상의 채널을 조회하지 못했습니다', 'The channel of this video could not be read')}: ${isAppError(error) ? error.message : String(error)}`,
      });
      return;
    }
    if (operatorStopped.current || !followChannelRef.current || !learning.shared) return;
    await reloadAuto();
    if (operatorStopped.current || !followChannelRef.current || !learning.shared) return;
    // D-118: that channel's videos only, not the rest of what waits.
    await runAuto(true, followFocus ?? undefined);
  };

  // ---- Automatic learning (D-102) ----------------------------------------------------------

  const reloadAuto = async () => {
    try {
      const [nextUp, tried, inboxNow] = await Promise.all([
        adminApi<LearnQueue>('/dance/learn-queue?limit=10'),
        adminApi<{ attempts: LearnAttempt[] }>('/dance/learn-attempts'),
        adminApi<{ items: InboxItem[]; channels: DanceChannel[] }>('/dance/inbox'),
      ]);
      setQueue(nextUp);
      setAttempts(tried.attempts);
      setInbox(inboxNow);
    } catch {
      setQueue({ items: [], notLookedUp: [] });
      setAttempts([]);
      setInbox({ items: [], channels: [] });
    }
  };

  /** `keepMessage`: what was said before (a channel just read) stays on screen. */
  /** `focus` (D-118): only what the operator just put in, then the other videos of its channels. */
  const runAuto = async (keepMessage = false, focus?: LearnFocus) => {
    if (autoOn.current) return;
    if (!keepMessage) setMessage(null);
    if (!learning.shared) await share();
    if (!learning.shared || !(await loadEngine()) || !learning.shared || autoOn.current) return;
    autoOn.current = true;
    setWide(true);
    try {
      await runAutoLearning(learning, {
      isOn: () => autoOn.current,
      status: setAuto,
      learning: (current) => {
        setSongInput(current.songVideoId);
        setDanceInput(current.danceVideoId);
        setCandidates([]);
        setResult(null);
        setPhase('learning');
      },
      learned: () => setPhase('idle'),
      ...report,
      reload: async (all) => {
        await Promise.all(all ? [reloadList(), reloadAuto()] : [reloadAuto()]);
      },
      tx,
    }, focus);
    } finally {
      autoOn.current = false;
      setWide(false);
    }
  };

  // D-114: pasting links or registering a channel starts the scan: the tab is shared on the press
  // (the browser asks only then), and once the videos are in, the automatic learning runs.
  const sharing = useRef<Promise<void> | null>(null);
  const prepareScan = () => {
    if (learning.shared || autoOn.current) return;
    sharing.current = share();
  };
  // D-118: what was put in is learned at once, then the other videos of its channels; nothing else.
  const scanAdded = (focus: LearnFocus) => {
    const waiting = sharing.current;
    sharing.current = null;
    if (autoOn.current || phase === 'learning') return;
    if (focus.videos.length === 0 && focus.channels.length === 0) return;
    void (waiting ?? Promise.resolve()).then(() => {
      if (learning.shared && !autoOn.current) void runAuto(true, focus);
    });
  };

  // D-120: the start of learned dances found from the sound of the two videos (the timing list).
  const autoTiming = async (targets: Array<{ item: LearnedSummary; songVideoId: string }>) => {
    if (autoOn.current || targets.length === 0) return;
    setMessage(null);
    if (!learning.shared) await share();
    if (!learning.shared || autoOn.current) return;
    autoOn.current = true;
    let timed = 0;
    let found = 0;
    let last: TimingOutcome | null = null;
    try {
      for (const [index, target] of targets.entries()) {
        if (!autoOn.current) break;
        const title = target.item.title || target.item.danceVideoId;
        setAuto({ running: true, kept: 0, review: 0, filtered: 0, timed, current: tx(`소리로 시간 맞추는 중 (${index + 1}/${targets.length}): ${title}`, `Timing from the sound (${index + 1}/${targets.length}): ${title}`), note: '', dancers: null });
        const score = scoreOf(target.item.coverage, target.item.quality)?.score ?? null;
        last = await findTiming(learning, { danceVideoId: target.item.danceVideoId, songVideoId: target.songVideoId, danceSeconds: target.item.seconds, score }, () => undefined).catch((): TimingOutcome => ({ kind: 'unclear' }));
        if (last.kind === 'found') found += 1;
        if (last.kind === 'found' && last.published) timed += 1;
        if (last.kind === 'no_sound' || last.kind === 'stopped') break;
      }
    } finally {
      autoOn.current = false;
      setAuto({ running: false, kept: 0, review: 0, filtered: 0, timed, current: '', note: '', dancers: null });
      await reloadList();
    }
    if (!last) return;
    const tone = last.kind === 'found' ? 'success' : 'warning';
    if (targets.length === 1 || last.kind === 'no_sound') setMessage({ tone, text: timingText(tx, last) });
    else setMessage({ tone: timed > 0 ? 'success' : 'info', text: tx(`${targets.length}곡 중 ${timed}곡은 소리로 시간을 맞춰 바로 공개했고, ${found - timed}곡은 찾은 시간을 넣어 두었습니다. 나머지는 직접 맞춰 주세요.`, `Of ${targets.length} songs, ${timed} were timed from the sound and shown to visitors, ${found - timed} have the start filled in to check; set the rest by hand.`) });
  };

  const stopAuto = () => {
    autoOn.current = false;
    learning.stop(false);
  };

  const stopLearning = (keep: boolean) => {
    operatorStopped.current = true;
    learning.stop(keep);
  };

  // Watching the result: the stick figure dances the learned moves with the video.
  useEffect(() => {
    if (phase !== 'learned' && phase !== 'saved') return;
    const dance = result;
    if (!dance) return;
    const id = setInterval(() => {
      const time = (session.current?.player()?.getCurrentTime() ?? 0) + shiftRef.current;
      drawPose(preview.current, learnedPose(dance, time, difficultyRef.current));
    }, 50);
    return () => clearInterval(id);
  }, [phase, result]);

  /** Saves what was scanned (D-114: at once when the scan ends); true when it was saved. */
  const save = async (dance: LearnedDance | null = result): Promise<boolean> => {
    if (!dance) return false;
    const result = dance;
    // Read from refs: the scan took minutes, and the next video of a song is saved for the same song.
    const run = runRef.current;
    const updated = (listRef.current ?? []).some((item) => item.danceVideoId === result.sourceVideoId);
    const matchedTitle = songMatchRef.current?.danceVideoId === result.sourceVideoId ? songMatchRef.current.title : '';
    const title = candidatesRef.current.find((candidate) => candidate.videoId === result.sourceVideoId)?.title || matchedTitle;
    // D-110: the song the operator confirmed (one video per channel) and the noraebang video entered.
    const songVideoIds = [...new Set([...(run.song ? run.song.videos.map((video) => video.videoId) : []), ...(run.songVideoId && run.songVideoId !== result.sourceVideoId ? [run.songVideoId] : [])])].slice(0, 10);
    try {
      const answer = await adminApi<{ upgrade?: LearnedUpgradeView }>(`/dance/learned/${result.sourceVideoId}`, { method: 'PUT', body: { document: encodeLearned(result), title, songVideoIds } });
      setPhase('saved');
      const upgrade = answer?.upgrade ? upgradeText(tx, answer.upgrade) : '';
      const song = run.song ? `${run.song.songTitle} - ${run.song.artist}` : '';
      const head = updated
        ? tx(`자동 저장: '${title || result.sourceVideoId}'의 이전 스캔을 새 스캔으로 업데이트했습니다. `, `Saved automatically: the earlier scan of '${title || result.sourceVideoId}' was updated with the new one. `)
        : tx(`자동 저장: '${title || result.sourceVideoId}'을(를) 새로 저장했습니다. `, `Saved automatically: '${title || result.sourceVideoId}' was saved as new. `);
      setMessage({
        tone: 'success',
        text:
          head +
          upgrade +
          (answer?.upgrade?.status === 'merged'
            ? ''
            : songVideoIds.length > 0
            ? tx(
                `${song ? `'${song}' ` : ''}노래방 영상 ${songVideoIds.length}개(같은 곡의 다른 버전 포함)와 연결했습니다. 댄스모션검수의 "① 시간 맞춤"에서 시작 시간을 확인하면 손님에게 공개됩니다.`,
                `Linked to ${songVideoIds.length} noraebang video(s)${song ? ` of '${song}'` : ''} (other versions of the song too). Check its start under "Start to check" in Pending review and it is shown to visitors.`,
              )
            : tx(
                '연결한 노래방 곡이 없어 아직 손님에게 보이지 않습니다. 댄스모션검수의 "① 시간 맞춤"에서 노래방 영상 링크를 넣어 연결하고 시작 시간을 확인하세요.',
                'No noraebang song is linked, so visitors do not see it yet. Link a noraebang video and check its start under "Start to check" in Pending review.',
              )),
      });
      await Promise.all([reloadList(), reloadAuto()]);
      return true;
    } catch (error) {
      setMessage({ tone: 'danger', text: `${tx('자동 저장하지 못했습니다. "다시 저장"을 눌러 주세요', 'Could not save automatically. Press "Save again"')}: ${isAppError(error) ? error.message : String(error)}` });
      return false;
    }
  };

  // D-122: a video from a review step learned now, on its own (not its channel after it): the
  // tab is shared on this press when it is not yet, and the scan fills the screen.
  const scanNow = async (danceVideoId: string, plan: ScanPlan) => {
    if (autoOn.current || phase === 'learning') return;
    setFollowChannel(false);
    setDanceInput(danceVideoId);
    setSongInput(plan.songVideoId ?? '');
    setCandidates([]);
    setResult(null);
    setPhase('idle');
    if (!learning.shared) await share();
    if (!learning.shared) return;
    await startLearning(danceVideoId, plan).finally(() => setWide(false));
  };
  const learnNow = (attempt: LearnAttempt) => void scanNow(attempt.danceVideoId, { songVideoId: attempt.songVideoId || null });
  // D-122: scanned again, the stretches where the dancer was seen too little played slower.
  const rescan = (item: LearnedSummary, dance: LearnedDance | null) =>
    void scanNow(item.danceVideoId, { songVideoId: links[item.danceVideoId]?.[0]?.songVideoId ?? null, slow: dance ? rescanStretches(dance) : [] });

  const coverage = result ? Math.round(learnedCoverage(result) * 100) : 0;
  // D-114: the dance video entered was scanned before (scanning it again updates it).
  const known = danceId ? (list ?? []).find((item) => item.danceVideoId === danceId) : undefined;

  // The priority singers may have changed in the settings tab: the lists are asked again.
  useEffect(() => {
    if (tab !== 'settings' && tab !== 'manual') void reloadAuto();
  }, [tab]);

  const reviewItems = (attempts ?? []).filter((item) => item.status === 'review');
  // D-117: left out automatically (by title or after a short look); the operator's own skips and
  // what was taken off for good (D-122) are not listed.
  const byOperator = (reason: string) => reason === 'operator' || reason === 'excluded';
  const filteredAttempts = (attempts ?? []).filter((item) => item.status === 'skipped' && !byOperator(item.reason));
  const inboxSkipped = (inbox?.items ?? []).filter((item) => item.status === 'skipped' && !byOperator(item.reason));
  const inboxNoSong = (inbox?.items ?? []).filter((item) => item.status === 'no_song');
  const inboxReady = (inbox?.items ?? []).filter((item) => item.status === 'ready');
  // D-116: a video merged into another learned dance is not listed on its own.
  const listed = (list ?? []).filter((item) => !item.mergedInto);
  const published = listed.filter((item) => isPublished(links[item.danceVideoId]));
  const timingCount = listed.length - published.length;
  const pendingCount = part === 'videos' ? inboxNoSong.length : timingCount + reviewItems.length;
  // The scanning player must stay on screen while it is read (D-103), whatever step is open.
  const showPlayer = tab === 'manual' || auto.running || phase === 'learning';
  const busy = auto.running || phase === 'learning';

  const steps: Array<{ id: DanceTab; label: string; count?: number }> = [
    ...(part === 'videos'
      ? [
          { id: 'song' as const, label: tx('① 곡 확인', '① Song'), count: inboxNoSong.length },
          { id: 'ready' as const, label: tx('② 곡 찾은 영상', '② Song found'), count: inboxReady.length },
          { id: 'filtered' as const, label: tx('③ 자동으로 거른 영상', '③ Left out'), count: filteredAttempts.length + inboxSkipped.length },
        ]
      : [
          { id: 'timing' as const, label: tx('① 시간 맞춤', '① Start'), count: timingCount },
          { id: 'review' as const, label: tx('② 다시 볼 영상', '② Look again'), count: reviewItems.length },
        ]),
  ];
  const others: Array<{ id: DanceTab; label: string; count?: number }> =
    part === 'videos'
      ? [{ id: 'channels', label: tx('등록한 채널', 'Channels'), count: inbox?.channels.length ?? 0 }]
      : [
          { id: 'done', label: tx('검수 완료', 'Done'), count: published.length },
          { id: 'queue', label: tx('익힐 차례', 'Next to learn'), count: queue?.items.length ?? 0 },
          { id: 'manual', label: tx('직접 익히기', 'Learn by hand') },
          { id: 'settings', label: tx('설정', 'Settings') },
        ];
  const chip = (item: { id: DanceTab; label: string; count?: number }) => {
    const selected = tab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        role="tab"
        id={`dance-tab-${item.id}`}
        aria-selected={selected}
        aria-controls="dance-tab-panel"
        onClick={() => setTab(item.id)}
        className={cn(
          'gk-focusable flex min-h-11 items-center gap-2 rounded-skin-pill border px-3 text-sm font-semibold',
          selected ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-fg hover:bg-surface-alt',
        )}
        data-testid={`dance-tab-${item.id}`}
      >
        {item.label}
        {item.count !== undefined ? <span className={selected ? '' : 'text-muted'} data-testid={`dance-tab-${item.id}-count`}>{item.count}</span> : null}
      </button>
    );
  };

  const autoButton = auto.running ? (
    <Button variant="secondary" onClick={stopAuto} data-testid="learn-auto-stop">
      {tx('■ 멈추기', '■ Stop')}
    </Button>
  ) : (
    <Button variant="secondary" disabled={phase === 'learning'} onClick={() => void runAuto()} data-testid="learn-auto-start">
      {tx('자동 익히기 시작', 'Start automatic learning')}
    </Button>
  );
  const scanStatus = (
    <span className="flex min-h-11 min-w-0 items-center gap-2 rounded-skin-pill border border-line bg-surface-alt px-4 text-sm" role="status" data-testid="scan-status" data-running={busy}>
      <span className={cn('size-2.5 shrink-0 rounded-full', busy ? 'bg-success' : 'bg-line')} aria-hidden="true" />
      <span className="truncate">
        {busy ? (
          <>
            <span className="font-bold">{tx('스캔 중', 'Scanning')}</span>
            {auto.current ? ` · ${auto.current}` : danceId ? ` · ${danceId}` : ''}
          </>
        ) : (
          tx(`쉬는 중 · 익힐 차례 ${queue?.items.length ?? 0}개`, `Idle · ${queue?.items.length ?? 0} next to learn`)
        )}
      </span>
    </span>
  );

  return (
    <div className="flex flex-col gap-4" data-testid="dance-learn">
      {/* D-122: the box for links is there whatever step is open, and above the scan while it runs. */}
      <div className={cn(wide && showPlayer ? 'fixed inset-x-0 top-0 z-50 border-b border-line bg-surface p-3' : '')} data-testid="dance-top">
        {part === 'videos' ? (
          // Only put on the list: the scan is started in 댄스모션검수, once the video was checked.
          <PasteBar onChanged={reloadAuto} status={busy ? scanStatus : undefined} controls={auto.running ? autoButton : undefined} />
        ) : (
          <PasteBar onChanged={reloadAuto} beforeAdd={prepareScan} onAdded={scanAdded} status={scanStatus} controls={autoButton} />
        )}
      </div>

      <div role="tablist" aria-label={part === 'videos' ? tx('안무영상검수', 'Dance video review') : tx('댄스모션검수', 'Dance motion review')} className="flex flex-wrap items-center gap-2" data-testid="dance-tabs">
        <span className="text-sm font-bold text-muted" data-testid="dance-pending-count" data-count={pendingCount}>
          {tx(`검수 대기 ${pendingCount}`, `To review ${pendingCount}`)}
        </span>
        {steps.map(chip)}
        <span className="mx-1 h-7 w-px bg-line" aria-hidden="true" />
        {others.map(chip)}
      </div>

      <div id="dance-tab-panel" role="tabpanel" aria-labelledby={`dance-tab-${tab}`} className="flex flex-col gap-4" data-tab={tab}>
        {message ? <Notice tone={message.tone} testId="learn-message">{message.text}</Notice> : null}

        {tab === 'timing' || tab === 'done' ? (
          <LearnedStep
            key={tab}
            mode={tab}
            list={list}
            links={links}
            listing={listing}
            busy={busy}
            onChanged={reloadList}
            onAutoTiming={(targets) => void autoTiming(targets)}
            onRescan={rescan}
          />
        ) : null}
        {tab === 'song' ? <SongStep items={inboxNoSong} onChanged={reloadAuto} /> : null}
        {tab === 'ready' ? <ReadyStep items={inboxReady} onChanged={reloadAuto} /> : null}
        {tab === 'review' ? <AttemptStep mode="review" attempts={reviewItems} busy={busy} onLearnNow={learnNow} onChanged={reloadAuto} /> : null}
        {tab === 'filtered' ? <AttemptStep mode="filtered" attempts={filteredAttempts} inbox={inboxSkipped} busy={busy} onLearnNow={learnNow} onChanged={reloadAuto} /> : null}

        {tab === 'queue' ? (
          <section className="flex flex-col gap-2 rounded-skin-md border border-line bg-surface p-4" data-testid="learn-auto" aria-labelledby="learn-auto-title">
            <h3 id="learn-auto-title" className="font-display text-lg font-bold">{tx('자동 익히기', 'Automatic learning')}</h3>
            <p className="text-sm text-muted">
              {tx(
                `붙여 넣은 영상과 등록한 채널의 영상을 차례로 익힙니다. 먼저 몇 군데를 미리 보고 1인 영상만 스캔합니다. ${PUBLISH_SCORE}점 이상이면 저장해 "① 시간 맞춤"으로, 곡을 모르면 안무영상검수의 "① 곡 확인"으로, 다시 스캔해도 모자라면 "② 다시 볼 영상"으로 보냅니다. 노트북을 다시 켰다면 위의 "자동 익히기 시작"을 누르면 이어서 합니다.`,
                `Learns the pasted videos and those of the registered channels one after another; only one person dancing is scanned. ${PUBLISH_SCORE} or more goes to "① Start", an unknown song to "① Song" in Dance video review, still short after a rescan to "② Look again". After restarting the laptop press "Start automatic learning" above to carry on.`,
              )}
            </p>
            {queue ? (
              <div className="flex flex-col gap-1" data-testid="learn-queue">
                <h4 className="text-sm font-bold">{tx('다음에 익힐 영상', 'Next to learn')}</h4>
                {queue.items.length === 0 ? (
                  <p className="text-sm text-muted">
                    {queue.notLookedUp.length > 0
                      ? tx(`안무 영상을 아직 찾지 않은 곡 ${queue.notLookedUp.length}곡이 있습니다. 자동 익히기가 설정의 하루 곡 수만큼 찾습니다.`, `${queue.notLookedUp.length} sung songs have no dance video looked up yet; automatic learning looks up as many a day as set in the settings.`)
                      : tx('지금은 없습니다. 위 칸에 안무 영상 링크나 채널 주소를 붙여 넣으세요.', 'None right now. Paste dance video links or a channel address above.')}
                  </p>
                ) : (
                  <ol className="flex list-decimal flex-col gap-0.5 ps-5 text-sm">
                    {queue.items.map((item) => (
                      <li key={item.danceVideoId} data-testid="learn-queue-item" data-video-id={item.danceVideoId} data-priority={item.priority} data-inbox={item.inbox === true}>
                        {item.priority ? <Badge tone="success">{tx('우선 가수', 'Singer first')}</Badge> : null} {item.title || item.danceVideoId}{' '}
                        <span className="text-muted">· {item.inbox ? tx('넣은 영상', 'added') : tx(`${item.plays}회 재생`, `${item.plays} plays`)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ) : null}
          </section>
        ) : null}

        {tab === 'manual' ? (
          <section className="flex flex-col gap-3 rounded-skin-md border border-line bg-surface p-4" data-testid="learn-add" aria-labelledby="learn-add-title">
            <h3 id="learn-add-title" className="font-display text-lg font-bold">{tx('한 영상 직접 익히기', 'Learn one video now')}</h3>
            <p className="text-sm text-muted">
              {tx(
                '안무 영상 링크를 넣으면 제목으로 노래방 곡을 찾습니다. 이 탭을 화면 공유하고 익히기를 시작하면 가운데 댄서의 동작을 읽어 저장합니다. 영상은 공식 플레이어로만 재생하고 내려받지 않습니다.',
                'Enter a dance video link and its song is found from the title. Share this tab and start learning: the moves of the dancer in the centre are read and stored. The video plays only in the official player and is not downloaded.',
              )}
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="flex flex-col gap-2">
                <TextInput label={tx('안무 영상 ID 또는 링크', 'Dance video id or link')} value={danceInput} onChange={setDanceInput} mono testId="learn-dance" />
                {danceId && known ? (
                  <span className="text-sm" data-testid="learn-known">
                    <Badge tone="primary">{tx('이미 스캔한 영상', 'Scanned before')}</Badge>{' '}
                    <span className="text-muted">
                      {tx(`댄서 보인 비율 ${Math.round(known.coverage * 100)}% · 다시 스캔하면 새 결과로 자동 업데이트됩니다.`, `dancer seen ${Math.round(known.coverage * 100)}% · scanning again updates it automatically.`)}
                    </span>
                  </span>
                ) : null}
                {songMatch ? (
                  <div className="flex flex-col gap-1 text-sm" data-testid="learn-song-match" data-state={songMatch.state}>
                    {songMatch.state === 'loading' ? (
                      <span className="text-muted" role="status">{tx('안무 영상 제목으로 곡을 찾는 중…', 'Finding the song from the dance video title…')}</span>
                    ) : songMatch.state === 'failed' ? (
                      <span className="text-muted">{tx('곡을 찾지 못했습니다. 노래방 영상 링크를 직접 넣어 주세요.', 'Could not find the song. Enter the noraebang video link yourself.')}</span>
                    ) : songMatch.songs.length === 0 ? (
                      <span className="text-muted">
                        {songMatch.title ? `${songMatch.title} — ` : ''}
                        {tx('노래방 목록에서 이 곡을 찾지 못했습니다. 노래방 영상 링크를 직접 넣어 주세요.', 'This song was not found in the noraebang catalogue. Enter the noraebang video link yourself.')}
                      </span>
                    ) : (
                      <>
                        <span>
                          <span className="text-muted">{songMatch.title}</span> — {tx('이 곡이 맞나요?', 'Is it this song?')}
                        </span>
                        <ul className="flex flex-col gap-1" role="radiogroup" aria-label={tx('이 안무의 곡', 'Song of this dance')}>
                          {songMatch.songs.map((song) => {
                            const chosen = chosenSong === song;
                            return (
                              <li key={`${song.songTitle}|${song.artist}`}>
                                <Button size="sm" variant={chosen ? 'primary' : 'ghost'} role="radio" aria-checked={chosen} onClick={() => chooseSong(song)} data-testid="learn-song-option">
                                  {song.songTitle} - {song.artist}
                                  <span className={chosen ? '' : 'text-muted'}> · {tx(`노래방 ${song.videos.length}곳`, `${song.videos.length} channel(s)`)}{song.artistFound ? '' : ` · ${tx('가수 이름은 제목에 없음', 'singer not in the title')}`}</span>
                                </Button>
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>
                ) : null}
                {candidates.length > 0 ? (
                  <ul className="flex flex-col gap-1 text-sm" data-testid="learn-candidates">
                    {candidates.map((candidate) => (
                      <li key={candidate.videoId}>
                        <button type="button" className="gk-focusable text-start underline" onClick={() => setDanceInput(candidate.videoId)}>
                          {candidate.title} <span className="text-muted">· {candidate.channelTitle}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <div className="flex flex-col gap-2">
                <TextInput label={tx('노래방 영상 ID 또는 링크', 'Noraebang video id or link')} value={songInput} onChange={setSongInput} mono testId="learn-song" />
                <Button variant="secondary" disabled={!songVideoId && !danceId} onClick={() => void findDanceVideo()} data-testid="learn-find">
                  {tx('안무 영상 자동 검색', 'Search for a dance video')}
                </Button>
              </div>
            </div>
          </section>
        ) : null}

        {/* Always in the page: the official player lives in it from its first use. */}
        {/* D-114: while scanning, the stage fills the window (more of the picture for the hands and feet). */}
        <div
          className={cn('flex flex-col gap-3', !showPlayer && 'hidden', wide && showPlayer && 'fixed inset-0 z-40 overflow-y-auto bg-canvas p-3 pt-28')}
          data-testid="learn-stage"
          data-wide={wide && showPlayer}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm" role="status" data-testid="learn-auto-status" data-running={auto.running} data-kept={auto.kept} data-review={auto.review} data-filtered={auto.filtered ?? 0} data-timed={auto.timed ?? 0} data-dancers={auto.dancers ?? ''}>
            {auto.running || auto.kept || auto.review || auto.filtered
              ? tx(`자동 익히기: 저장 ${auto.kept}곡 · 다시 봐야 할 영상 ${auto.review}곡 · 자동으로 거름 ${auto.filtered ?? 0}개 · 소리로 시간 맞춰 공개 ${auto.timed ?? 0}곡`, `Automatic learning: ${auto.kept} saved · ${auto.review} to check · ${auto.filtered ?? 0} left out · ${auto.timed ?? 0} timed from the sound and shown`)
              : null}
            {auto.current ? tx(` · 지금: ${auto.current}`, ` · now: ${auto.current}`) : null}
            {auto.dancers ? tx(` (${auto.dancers}명)`, ` (${auto.dancers} dancer${auto.dancers > 1 ? 's' : ''})`) : null}
            {auto.note ? ` · ${auto.note}` : null}
          </span>
            <Button size="sm" variant="ghost" aria-pressed={wide} onClick={() => setWide(!wide)} data-testid="learn-wide">
              {wide ? tx('작게 보기', 'Smaller') : tx('크게 보기', 'Larger')}
            </Button>
          </div>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start">
            {/* As wide as the window allows while the whole player stays on screen (it is only read when wholly visible). */}
            <div
              ref={playerBox}
              className="aspect-video min-w-[200px] shrink-0 overflow-hidden rounded-skin-md bg-black"
              style={{ width: wide ? 'min(100%, calc((100vh - 9rem) * 16 / 9))' : 'min(100%, calc((100vh - 12rem) * 16 / 9))' }}
              data-testid="learn-player"
            />
            <div className="flex flex-1 flex-col items-center gap-2">
              <canvas ref={preview} width={300} height={400} className="w-full max-w-[300px] rounded-skin-md border border-line bg-surface-alt text-primary-text" data-testid="learn-preview" aria-label={tx('코치가 익힌 동작', 'Moves the coach learned')} />
              {phase === 'learning' ? (
                <p className="text-center text-sm text-muted" data-testid="learn-feet-hint">
                  {tx('발의 큰 점: 채워진 점은 뒤꿈치·발끝이 읽힌 것, 빈 원은 못 읽은 것입니다.', 'Big dots on the feet: filled when the heel and toe are read, an empty ring when not.')}
                </p>
              ) : null}
              {/* D-135: what is seen of the video, item by item, while it is read (beside the player: scrolling stops the reading). */}
              {phase === 'learning' ? (
                // Its own width does not widen the column beside the player.
                <div className="w-full max-w-sm [contain:inline-size]">
                  <ChecksTable checks={progress.checks} live testId="learn-checks-live" />
                </div>
              ) : null}
              {phase === 'learned' || phase === 'saved' ? (
                <div className="flex flex-wrap justify-center gap-1" role="radiogroup" aria-label={tx('난이도', 'Difficulty')}>
                  {DIFFICULTIES.map((level) => (
                    <Button key={level} size="sm" variant={difficulty === level ? 'primary' : 'ghost'} aria-pressed={difficulty === level} onClick={() => setDifficulty(level)} data-testid={`learn-difficulty-${level}`}>
                      {level === 'easy' ? tx('쉬움', 'Easy') : level === 'medium' ? tx('중간', 'Medium') : tx('고난이도', 'Hard')}
                    </Button>
                  ))}
                  {result ? (
                    <Button size="sm" variant="secondary" onClick={() => ensurePlayer()?.load(result.sourceVideoId, { startSeconds: result.startSec })} data-testid="learn-replay">
                      {tx('다시 보기', 'Watch again')}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant={shared ? 'ghost' : 'primary'} disabled={shared} onClick={() => void share()} data-testid="learn-share">
              {shared ? tx('화면 공유 중', 'Sharing this tab') : tx('1. 이 탭 화면 공유', '1. Share this tab')}
            </Button>
            {tab === 'manual' ? (
              <>
                {phase === 'learning' && !auto.running ? (
                  <Button variant="secondary" onClick={() => stopLearning(true)} data-testid="learn-stop">
                    {tx('여기까지 익히기', 'Stop here')}
                  </Button>
                ) : (
                  <Button variant="primary" disabled={!shared || !danceId || auto.running} onClick={() => void startLearning().finally(() => setWide(false))} data-testid="learn-start">
                    {tx('2. 익히기 시작', '2. Start learning')}
                  </Button>
                )}
                {/* D-114: saved automatically when the scan ends; pressed only when that failed. */}
                {phase === 'learned' ? (
                  <Button variant="primary" onClick={() => void save()} data-testid="learn-save">
                    {tx('다시 저장', 'Save again')}
                  </Button>
                ) : null}
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-5" checked={followChannel} onChange={(event) => setFollowChannel(event.target.checked)} data-testid="learn-follow-channel" />
                  {tx('끝나면 이 영상 채널의 다른 안무 영상도 조회해 이어서 스캔', "Then read this video's channel and scan its other dance videos")}
                </label>
              </>
            ) : null}
            {phase === 'learning' ? (
              <span className="text-sm text-muted" role="status" data-testid="learn-progress" data-frames={progress.frames} data-rate={progress.rate}>
                {tx(`${progress.seconds}초 · 읽은 장면 ${progress.frames} · 지금 보이는 댄서 ${progress.people}명`, `${progress.seconds} s · ${progress.frames} frames read · ${progress.people} dancers in view`)}
                {progress.hidden ? tx(' · 플레이어가 화면에 다 보이지 않습니다. 창을 크게 하거나 화면을 움직이지 마세요', ' · the player is not fully on screen; make the window larger and do not scroll') : null}
                {progress.rate < 1 ? tx(` · 정확히 읽으려고 ${progress.rate}배 속도로 재생 중`, ` · playing at ${progress.rate}× to read every move`) : null}
                {learning.delegate === 'CPU'
                  ? tx(' · 그래픽카드를 쓰지 못해 처리장치(CPU)로 읽는 중(느림)', ' · reading on the processor, the graphics card could not be used (slow)')
                  : learning.delegate === 'GPU'
                    ? tx(' · 그래픽카드 사용', ' · on the graphics card')
                    : null}
                <span data-testid="learn-detail-on" data-on={learning.readsDetail}>
                  {learning.readsDetail ? tx(' · 손가락·표정도 읽는 중', ' · reading fingers and face too') : tx(' · 손가락·표정 모델을 불러오지 못해 몸만 읽는 중', ' · fingers and face models not loaded: reading the body only')}
                </span>
                <span data-testid="learn-second-on" data-on={learning.readsSecond}>
                  {learning.readsSecond
                    ? tx(' · 두 번째 판독(RTMW)으로 관절 확인 중', ' · checking joints with the second reading (RTMW)')
                    : learning.secondProblem
                      ? tx(` · 두 번째 판독을 쓰지 못함(${learning.secondProblem === 'no_model' ? '모델 파일 없음' : learning.secondProblem === 'no_webgpu' ? '그래픽카드(WebGPU) 없음' : '불러오기 실패'})`, ` · second reading not used (${learning.secondProblem})`)
                      : null}
                </span>
              </span>
            ) : null}
            {result ? (
              <span className="text-sm" data-testid="learn-result" data-coverage={coverage}>
                {tx(`${Math.round(result.frames.length / result.fps)}초 분량, 댄서가 보인 비율 ${coverage}%`, `${Math.round(result.frames.length / result.fps)} s, dancer seen ${coverage}% of the time`)}
                {result.quality ? ` · ${qualityText(tx, result.quality)}` : ''}
                {` · ${scoreText(tx, learnedScore(result)?.score ?? null)}`}
              </span>
            ) : null}
          </div>
        </div>

        {tab === 'channels' ? <ChannelList channels={inbox?.channels ?? null} onChanged={reloadAuto} /> : null}
        {tab === 'settings' ? settings : null}
      </div>
    </div>
  );
}
