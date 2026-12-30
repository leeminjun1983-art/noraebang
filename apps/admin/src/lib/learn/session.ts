'use client';

import { BoxWatch, CameraTilt, ChecksCollector, clearPerson, dancingIn, CutDetector, DanceRecorder, PersonFollower, mirrorLearned, LEARNED_FPS, nearestDancer, refineWithSecond, secondBox, faceBox, faceShapeOf, handBox, handShapeOf, LEARNED_LIMITS, PROBE_FPS, PROBE_WINDOWS, PROBE_WINDOW_SEC, dancerHeight, probeVerdict, severalSeen, type AskReason, type AudioSample, type CrowdPerson, type FeetSeen, type FollowAnswer, type FollowTrack, type Landmark, type Pose, type ProbeResult, type ProbeSample, type ScanChecks } from '@gk/dance-coach';
import { createPlayerController, judgePlayTest, type PlayTestOutcome, type PlayerController } from '@gk/youtube-player';
import { onScreen } from '../on-screen';
import { FACE_CROP_PX, HAND_CROP_PX, copyBox, cropTo, loadCrowdEngine, loadDetailEngine, loadMultiPoseEngine, shareThisTab, type CrowdEngine, type DetailEngine, type MultiPoseEngine } from '../learn-capture';
import { AudioFeatureReader, videoClock, type AudioReading } from './audio-features';
import { isClear, learnRate } from './choose';
import { CrowdReader } from './crowd-reader';
import { loadSecondEngine, secondReaderOn, type SecondEngine } from './second-engine';
import { CUT_PICTURE, TILT_PICTURE, greyPicture, pictureOf, smallPicture, tiltPicture } from './draw';
import type { LearnOutcome, LearnProgress } from '@gk/dance-board';

/** A dance video that does not start playing within this time is passed over. */
const START_TIMEOUT_MS = 20_000;
/** A video listened to that has not moved on for this long (loading, a pause) is given up. */
const STALL_TIMEOUT_MS = 90_000;
/** D-115: the look before a scan ends after this long whatever happens, and a seek that has not arrived after this is passed over. */
const PROBE_TIMEOUT_MS = 60_000;
const SEEK_TIMEOUT_MS = 5_000;
/** D-225: everybody in the picture is counted this often during the look (seconds of the video), and this many counts say how many dance. */
const HEADS_EVERY_SEC = 0.7;
const HEADS_MIN = 4;
/** D-122: the speed in the stretches where the dancer was seen too little the last time (WEAK_SEEN). */
export const SLOW_RATE = 0.5;

/** D-189: a reading stopped half way: the recorder and what goes with it, until the same video is read on. */
interface HalfRead {
  danceVideoId: string;
  maxRate: number;
  rec: DanceRecorder;
  checks: ChecksCollector;
  lastFollowed: readonly Landmark[] | null;
  seconds: number;
}
let halfRead: HalfRead | null = null;
/** Less than this is not worth going on with (seconds of the video). */
const HALF_READ_FROM_SEC = 5;

/** D-160: the picture just before the video resumes must not show the question any more (the shared tab comes a moment late). */
const RESUME_MS = 500;

/** D-160: a question put to the operator: whom to follow in this picture. `picture` stays on this screen and is dropped with the answer. */
export interface FollowQuestion {
  reason: AskReason;
  sec: number;
  picture: string;
  aspect: number;
  people: Array<{ index: number; suggested: boolean; left: number; top: number; width: number; height: number }>;
}
/** One person followed, as pressed: `track` goes from pass to pass. */
export interface FollowOptions {
  track: FollowTrack;
  ask: (question: FollowQuestion) => Promise<FollowAnswer>;
}

/** The people of a picture as boxes (shares of the picture), for the operator to press. */
export function questionOf(picture: HTMLCanvasElement, people: ReadonlyArray<readonly Landmark[]>, reason: AskReason, suggested: number, sec: number): FollowQuestion {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return {
    reason,
    sec,
    picture: picture.toDataURL('image/jpeg', 0.85),
    aspect: picture.width / picture.height,
    people: people.flatMap((points, index) => {
      if (!clearPerson(points)) return [];
      const seen = points.filter((point) => point.visibility >= 0.3);
      const xs = seen.map((point) => point.x);
      const ys = seen.map((point) => point.y);
      const left = clamp(Math.min(...xs) - 0.01);
      // The points end at the eyes: the rest of the head is above.
      const top = clamp(Math.min(...ys) - 0.05);
      return [{ index, suggested: index === suggested, left, top, width: clamp(Math.max(...xs) + 0.01) - left, height: clamp(Math.max(...ys) + 0.02) - top }];
    }),
  };
}

export interface LearnSessionOptions {
  /** The element the official player is put in; it must be wholly on screen to be read. */
  box: () => HTMLDivElement | null;
  locale: string;
  /** The operator stopped sharing this tab (from the browser's own bar). */
  onShareEnded: () => void;
}

/**
 * D-100 – D-109 — one operator's learning session on this screen: the official player, the shared
 * tab and the pose estimator. Plays dance videos and reads the centre dancer, or counts the
 * dancers in them. Holds no React state: the screen shows what the callbacks report.
 */
export class LearnSession {
  private controller: PlayerController | null = null;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private crop: HTMLCanvasElement | null = null;
  /** D-135: the check sheet of the last video scanned or looked at (null: nothing was read). */
  lastChecks: ScanChecks | null = null;
  private engine: MultiPoseEngine | null = null;
  /** D-123: the hand and face models (null until loaded, or when they could not be loaded: the body is still read). */
  private detail: DetailEngine | null = null;
  private detailTried = false;
  /** D-218: the models for a group (loaded with the first one), and whom of each video was followed. */
  private crowd: CrowdEngine | null = null;
  private readonly followed = new Map<string, CrowdPerson>();
  /** D-124: the second reading (null when off, not set up, or no graphics card can run it). */
  private second: SecondEngine | null = null;
  private secondTried = false;
  /** D-124: why the second reading is not used ('' when it is, or when it is switched off). */
  secondProblem = '';
  private readonly detailCanvas = { hand: null as HTMLCanvasElement | null, face: null as HTMLCanvasElement | null };
  private timer: ReturnType<typeof setInterval> | null = null;
  private finish: ((keep: boolean) => void) | null = null;

  /** D-120: the shared tab's sound, read on this computer only while a timing is looked for. */
  private audio: { context: AudioContext; node: AudioWorkletNode; listener: ((start: number, samples: Float32Array) => void) | null } | null = null;

  constructor(private readonly options: LearnSessionOptions) {}

  /** D-120: the shared tab's sound comes too (the operator left "share tab audio" ticked). */
  get hasSound(): boolean {
    return (this.stream?.getAudioTracks().length ?? 0) > 0;
  }

  /** This tab is being shared (learning can read the player). */
  get shared(): boolean {
    return this.video !== null;
  }

  /** D-123: the fingers and the facial expression are read too (their models loaded). */
  get readsDetail(): boolean {
    return this.detail !== null;
  }

  /** D-124: the second reading checks the dancer's joints (its model loaded). */
  get readsSecond(): boolean {
    return this.second !== null;
  }

  /** Where the pose estimator runs (once loaded). */
  get delegate(): 'GPU' | 'CPU' | undefined {
    return this.engine?.delegate;
  }

  /** The official player, made on first use (null before the screen has its box). */
  player(): PlayerController | null {
    if (this.controller) return this.controller;
    const box = this.options.box();
    if (!box) return null;
    this.controller = createPlayerController({ container: box, locale: this.options.locale, muted: true, autoplay: true });
    return this.controller;
  }

  /** D-190: where the video in the player is, and how long it is. */
  clock(): { at: number; length: number } {
    return { at: this.controller?.getCurrentTime() ?? 0, length: this.controller?.getDuration() ?? 0 };
  }

  /** Asks the browser to share this tab; false when the operator did not allow it. */
  async share(): Promise<boolean> {
    try {
      return await this.adopt(await shareThisTab());
    } catch {
      return false;
    }
  }

  /** D-188: the shared tab goes on to another screen's session; this one no longer ends it. */
  release(): MediaStream | null {
    const media = this.video ? this.stream : null;
    if (media) this.stream = null;
    return media;
  }

  /** Reads a tab that is shared already. */
  async adopt(media: MediaStream): Promise<boolean> {
    try {
      this.stream = media;
      const element = document.createElement('video');
      element.muted = true;
      element.playsInline = true;
      element.srcObject = media;
      await element.play();
      this.video = element;
      this.crop = document.createElement('canvas');
      // D-120: the sound graph is made now, on the operator's press (a sound context made later,
      // without a press, may be held silent by the browser).
      await this.soundGraph();
      media.getVideoTracks()[0]?.addEventListener('ended', () => {
        this.video = null;
        this.options.onShareEnded();
        this.finish?.(false);
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Loads the pose estimator once; false when it could not be loaded. */
  async loadEngine(): Promise<boolean> {
    try {
      this.engine ??= await loadMultiPoseEngine();
      if (!this.detailTried) {
        this.detailTried = true;
        this.detail = await loadDetailEngine().catch(() => null);
      }
      if (!this.secondTried && secondReaderOn()) {
        this.secondTried = true;
        this.second = await loadSecondEngine().catch((error: unknown) => {
          this.secondProblem = error instanceof Error ? error.message : 'failed';
          return null;
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Ends what is running: `keep` keeps what was read so far (learning only). */
  stop(keep: boolean): void {
    this.finish?.(keep);
  }

  dispose(): void {
    // D-189: a scan that ran is kept half way, also when the operator goes to another screen.
    this.finish?.(false);
    if (this.timer) clearInterval(this.timer);
    void this.audio?.context.close();
    this.audio = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.engine?.close();
    this.detail?.close();
    this.second?.close();
    this.crowd?.close();
    this.controller?.destroy();
  }

  /** D-120: the sound graph, made on first use (the worklet passes blocks of the tab's sound). */
  private async soundGraph(): Promise<NonNullable<LearnSession['audio']> | null> {
    if (this.audio) return this.audio;
    const track = this.stream?.getAudioTracks()[0];
    if (!track) return null;
    try {
      const context = new AudioContext();
      await context.audioWorklet.addModule(new URL('/admin/audio/capture-worklet.js', window.location.origin).href);
      const source = context.createMediaStreamSource(new MediaStream([track]));
      const node = new AudioWorkletNode(context, 'gk-capture', { numberOfOutputs: 0 });
      const graph: NonNullable<LearnSession['audio']> = { context, node, listener: null };
      node.port.onmessage = (event: MessageEvent<{ start: number; samples: Float32Array }>) => graph.listener?.(event.data.start, event.data.samples);
      source.connect(node);
      if (context.state === 'suspended') await context.resume();
      this.audio = graph;
      return graph;
    } catch {
      return null;
    }
  }

  /** D-191: plays a video for a moment, only while the player is on screen, and tells whether it plays here. */
  tryPlay(videoId: string): Promise<PlayTestOutcome | 'stopped'> {
    return new Promise((resolve) => {
      const controller = this.player();
      if (!controller) {
        resolve({ verdict: 'unknown', reason: 'player_setup', ytCode: null });
        return;
      }
      let playedMs = 0;
      let waitedMs = 0;
      let last = Date.now();
      let held = false;
      const end = (answer: PlayTestOutcome | 'stopped') => {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.finish = null;
        controller.pause();
        resolve(answer);
      };
      this.finish = () => end('stopped');
      this.options.box()?.scrollIntoView({ block: 'center' });
      controller.load(videoId);
      this.timer = setInterval(() => {
        const elapsed = Math.min(Date.now() - last, 1000); // a sleeping tab must not look like a long wait
        last = Date.now();
        const state = controller.getState();
        if (state.videoId !== videoId) return;
        if (!onScreen(this.options.box())) {
          if (state.status === 'playing') {
            controller.pause();
            held = true;
          }
          return;
        }
        if (held) {
          held = false;
          controller.play();
          return;
        }
        if (state.status === 'playing') playedMs += elapsed;
        waitedMs += elapsed;
        const verdict = judgePlayTest(state, playedMs, waitedMs);
        // It asks for a tap: nobody may be here, so there is no verdict.
        if (verdict === 'tap') end({ verdict: 'unknown', reason: 'timeout', ytCode: null });
        else if (verdict !== 'wait') end(verdict);
      }, 250);
    });
  }

  /** The player's code when the last video listened to was refused; null when it was not. */
  refusal: string | null = null;

  /**
   * D-120 — plays [fromSec, fromSec + seconds) of a video aloud at `rate` (the official player's
   * speed) and returns what was heard as features on the video's own time. The sound is turned
   * into features block by block and dropped; nothing of it is kept.
   */
  listen(videoId: string, fromSec: number, seconds: number, rate: number): Promise<AudioSample[] | 'no_sound' | 'unplayable' | 'stopped'> {
    return new Promise((resolve) => {
      void (async () => {
        const controller = this.player();
        const graph = await this.soundGraph();
        if (!controller) {
          resolve('unplayable');
          return;
        }
        if (!graph) {
          resolve('no_sound');
          return;
        }
        const reader = new AudioFeatureReader(graph.context.sampleRate);
        const readings: AudioReading[] = [];
        const pairs: Array<{ audioSec: number; videoSec: number }> = [];
        let playing = false;
        // Readings count only while the video plays at the speed asked (not while it loads more).
        let live = false;
        let rateSet = false;
        const startedAt = Date.now();
        let movedAt = startedAt;
        const end = (answer: AudioSample[] | 'no_sound' | 'unplayable' | 'stopped') => {
          if (this.timer) clearInterval(this.timer);
          this.timer = null;
          this.finish = null;
          graph.listener = null;
          controller.pause();
          controller.setSound?.(false);
          controller.setPlaybackRate(1);
          resolve(answer);
        };
        graph.listener = (start, samples) => {
          if (live) readings.push(...reader.push(samples, start));
        };
        this.finish = () => end('stopped');
        this.refusal = null;
        this.options.box()?.scrollIntoView({ block: 'center' });
        controller.load(videoId, { startSeconds: fromSec });
        controller.setSound?.(true);
        this.timer = setInterval(() => {
          const state = controller.getState();
          if (state.status === 'error' || (!playing && Date.now() - startedAt > START_TIMEOUT_MS) || Date.now() - movedAt > STALL_TIMEOUT_MS) {
            this.refusal = state.error?.code ?? null;
            end('unplayable');
            return;
          }
          if (state.videoId !== videoId) return;
          const time = controller.getCurrentTime();
          const done = () => {
            const clock = videoClock(pairs, rate);
            if (!clock) {
              end('unplayable');
              return;
            }
            const first = pairs[0]!.audioSec;
            end(readings.filter((r) => r.audioSec >= first).map((r) => ({ videoSec: clock(r.audioSec), chroma: r.chroma, onset: r.onset })));
          };
          if (state.status === 'ended' && playing) {
            done();
            return;
          }
          if (state.status === 'playing' && !rateSet) {
            controller.setPlaybackRate(rate);
            rateSet = true;
            return;
          }
          // Read only once it plays at the speed asked, near where it was asked to start.
          live = state.status === 'playing' && controller.getPlaybackRate() === rate && time >= fromSec - 1;
          if (!live) return;
          playing = true;
          movedAt = Date.now();
          pairs.push({ audioSec: graph.context.currentTime, videoSec: time });
          if (time >= fromSec + seconds) done();
        }, 100);
      })();
    });
  }

  /** D-123: reads the hands (on even frames) or the face (on odd ones) of the followed dancer into the recorder. */
  private readDetail(rec: DanceRecorder, slot: number, time: number, crop: HTMLCanvasElement, landmarks: readonly Landmark[]): void {
    const detail = this.detail;
    if (!detail) return;
    const now = performance.now();
    try {
      if (slot % 2 === 0) {
        const canvas = (this.detailCanvas.hand ??= document.createElement('canvas'));
        for (const side of ['L', 'R'] as const) {
          const box = handBox(landmarks, side, crop.width, crop.height);
          if (!box || !copyBox(crop, box, canvas, HAND_CROP_PX)) continue;
          const points = detail.hand(side, canvas, now);
          rec.addHand(time, side, points ? handShapeOf(points) : null);
        }
      } else {
        const canvas = (this.detailCanvas.face ??= document.createElement('canvas'));
        const box = faceBox(landmarks, crop.width, crop.height);
        if (box && copyBox(crop, box, canvas, FACE_CROP_PX)) {
          const shapes = detail.face(canvas, now);
          rec.addFace(time, shapes ? faceShapeOf(shapes) : null);
        }
      }
    } catch {
      // A model that fails on one picture: the body's reading goes on.
    }
  }

  /** The picture of the player in the shared tab, or null when it cannot be read now. */
  private readable(): { crop: HTMLCanvasElement; engine: MultiPoseEngine; box: HTMLDivElement; video: HTMLVideoElement } | null {
    const box = this.options.box();
    if (!this.video || !this.crop || !box || !this.engine) return null;
    return { crop: this.crop, engine: this.engine, box, video: this.video };
  }

  /**
   * Plays one dance video from the start and reads the centre dancer until it ends (or the
   * operator stops). Shared by learning one song and the automatic learning.
   */
  async learnVideo(
    danceVideoId: string,
    report: { progress: (progress: LearnProgress) => void; pose: (pose: Pose | null, feet?: FeetSeen | null) => void },
    /**
     * D-117: at most this speed (a scan again plays slower, so no moment is missed). D-122: `slow`
     * — stretches where the dancer was seen too little before: played at most at SLOW_RATE.
     */
    options: { maxRate?: number; slow?: ReadonlyArray<{ fromSec: number; toSec: number }>; mirrored?: boolean; /** D-160: one person of several, pressed by the operator, instead of the centre. */ follow?: FollowOptions; /** D-189: goes on where the reading of this video was stopped. */ from?: boolean; /** D-218: several people dance: one of them is followed. */ crowd?: boolean; /** D-240: one person dances, as the look before the scan saw. */ alone?: boolean } = {},
  ): Promise<LearnOutcome> {
    if (options.crowd) this.crowd ??= await loadCrowdEngine();
    const group = options.crowd && this.crowd ? new CrowdReader(this.crowd, this.followed.get(danceVideoId)) : null;
    const maxRate = options.maxRate ?? 1;
    const slow = options.slow ?? [];
    const capAt = (time: number) => (slow.some((stretch) => time >= stretch.fromSec - 1 && time < stretch.toSec) ? Math.min(maxRate, SLOW_RATE) : maxRate);
    return new Promise((resolve) => {
      const controller = this.player();
      if (!controller) {
        resolve({ kind: 'unplayable' });
        return;
      }
      // The shared picture is the visible part of this tab: the player has to be in it.
      this.options.box()?.scrollIntoView({ block: 'center' });
      const half = options.from && !options.follow && halfRead?.danceVideoId === danceVideoId && halfRead.maxRate === maxRate ? halfRead : null;
      halfRead = null;
      controller.load(danceVideoId, { startSeconds: half ? Math.max(0, Math.floor(half.seconds) - 1) : 0 });
      const rec = half?.rec ?? new DanceRecorder(options.alone === true);
      // D-109: camera cuts, told from a small copy of each picture read.
      const cuts = new CutDetector(CUT_PICTURE.width);
      const place = new BoxWatch();
      // D-173: a camera moving up or down is not a jump.
      const tilt = new CameraTilt(TILT_PICTURE.width, TILT_PICTURE.height);
      // D-135: the check sheet, from two pictures a second.
      const checks = half?.checks ?? new ChecksCollector();
      let lastCheckAt = Number.NEGATIVE_INFINITY;
      this.lastChecks = null;
      let reached = half?.seconds ?? 0;
      report.progress({ seconds: Math.floor(reached), frames: rec.frameCount, people: 0, rate: maxRate, hidden: false, checks: null });
      const startedAt = Date.now();
      let played = false;
      let lastSlot = -1;
      // The exact model can take longer than a frame (D-123: 1/30 s) per picture on a slow computer:
      // then the video plays slower (the official player's own speed setting), so no move is
      // missed. Only one picture per frame of the video is read.
      let rate = 1;
      // The speed the computer keeps up with (learnRate); the played speed is the lower of it and the cap.
      let fast = 1;
      let spent = 0;
      let measured = 0;
      let last: LearnProgress = { seconds: 0, frames: 0, people: 0, rate: maxRate, hidden: false };
      // D-124: the second reading answers later (graphics card): one picture at a time, the next waits.
      let busy = false;
      let ended = false;
      const end = (outcome: LearnOutcome) => {
        ended = true;
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.finish = null;
        controller.pause();
        controller.setPlaybackRate(1);
        if (group?.who) this.followed.set(danceVideoId, group.who);
        // D-135: the sheet goes with what was learned (and stays for the operator's lists).
        const sheet = checks.count > 0 ? checks.result() : null;
        this.lastChecks = sheet;
        let out = outcome;
        if (sheet && out.kind === 'done' && out.dance?.quality) out = { ...out, dance: { ...out.dance, quality: { ...out.dance.quality, checks: sheet } } };
        // D-129: learned from a mirrored video: turned back, so the dance is the original one.
        resolve(options.mirrored && out.kind === 'done' && out.dance ? { ...out, dance: mirrorLearned(out.dance) } : out);
      };
      let lastFollowed: readonly Landmark[] | null = half?.lastFollowed ?? null;
      this.finish = (keep) => {
        if (!keep && !options.follow && reached >= HALF_READ_FROM_SEC) halfRead = { danceVideoId, maxRate, rec, checks, lastFollowed, seconds: reached };
        end(keep ? { kind: 'done', dance: rec.finish(danceVideoId) } : { kind: 'stopped', seconds: halfRead?.seconds ?? 0 });
      };
      let follower: PersonFollower | null = null;
      const second = secondReaderOn() ? this.second : null;
      this.timer = setInterval(() => {
        if (busy || ended) return;
        busy = true;
        void (async () => {
        const state = controller.getState();
        if (state.videoId !== danceVideoId) return;
        if (state.status === 'ended' && played) {
          end({ kind: 'done', dance: rec.finish(danceVideoId) });
          return;
        }
        if (state.status === 'error' || (!played && Date.now() - startedAt > START_TIMEOUT_MS)) {
          end({ kind: 'unplayable' });
          return;
        }
        const read = this.readable();
        if (state.status !== 'playing' || !read) return;
        played = true;
        const time = controller.getCurrentTime();
        // The official player's own speed setting, once it plays: slower in the weak stretches (D-122).
        const wanted = Math.min(fast, capAt(time));
        if (wanted !== rate) {
          rate = wanted;
          controller.setPlaybackRate(rate);
        }
        if (time > LEARNED_LIMITS.maxSeconds) {
          end({ kind: 'too_long' });
          return;
        }
        // D-189: read before the stop.
        if (half && time <= half.seconds) return;
        const slot = Math.round(time * LEARNED_FPS);
        if (slot === lastSlot) return;
        lastSlot = slot;
        if (!cropTo(read.video, read.box, read.crop)) {
          read.box.scrollIntoView({ block: 'center' });
          last = { ...last, hidden: true };
          report.progress(last);
          // Unseen for a while: the next picture is not compared with an old one.
          cuts.reset();
          tilt.reset();
          return;
        }
        const began = performance.now();
        let people = group ? [] : read.engine.detect(read.crop, began);
        const aspect = read.crop.width / read.crop.height;
        // D-178: a page that scrolled is no camera cut.
        if (place.moved(read.box.getBoundingClientRect(), began)) {
          cuts.reset();
          tilt.reset();
        }
        const small = smallPicture(read.crop);
        const cut = small ? cuts.feed(small, time) : false;
        // D-179: perhaps another shot: told in 0.1 s; until then nobody is read, as the dancer may be elsewhere in it.
        if (cuts.pending) {
          checks.time(time, false);
          return;
        }
        // D-178: before the dancer was seen it is the video starting (a black screen, a title).
        const cutSeen = cut && lastFollowed !== null;
        if (group) {
          const one = group.read(read.crop, time, cut);
          people = one ? [one] : [];
          rec.noteCrowd(group.people, group.changes, group.doubts);
          if (group.tooMany) {
            end({ kind: 'crowded' });
            return;
          }
        }
        if (cut) tilt.reset();
        const rows = tiltPicture(read.crop);
        if (rows) rec.noteCamera(tilt.feed(rows, people));
        // D-160: whom to read, when the operator picks; where it cannot be told, the video waits for the answer.
        let person: number | undefined = group ? people.length - 1 : undefined;
        let waited = false;
        if (options.follow) {
          follower ??= new PersonFollower(options.follow.track, aspect);
          const step = follower.look(time, people, cut);
          person = step.person;
          if (step.ask) {
            waited = true;
            controller.pause();
            const answer = follower.answer(await options.follow.ask(questionOf(read.crop, people, step.ask, step.suggested, time)));
            if (ended) return;
            if (answer.dropFrom !== null) rec.dropFrom(answer.dropFrom);
            if (answer.person !== step.suggested) rec.restart();
            person = answer.person;
          }
          if (person >= 0) lastFollowed = people[person]!;
        }
        // D-124: every third frame, the followed dancer is read again by the second model and checked against it.
        if (second && slot % 3 === 0 && (person === undefined || person >= 0)) {
          const index = person ?? nearestDancer(people, lastFollowed);
          const box = index >= 0 ? secondBox(people[index]!, read.crop.width, read.crop.height) : null;
          if (box) {
            const points = await second.read(read.crop, box).catch(() => null);
            if (ended) return;
            if (points) {
              const refined = refineWithSecond(people[index]!, points, read.crop.width / read.crop.height);
              people = people.map((person, k) => (k === index ? refined.landmarks : person));
              rec.noteSecond(refined.checked, refined.agreed);
            }
          }
        }
        const pose = rec.add(time, people, aspect, cut, person);
        reached = time;
        checks.time(time, cutSeen);
        let sheetChanged = false;
        if (time - lastCheckAt >= 0.5 || time < lastCheckAt) {
          lastCheckAt = time;
          const clear = people.filter((points) => clearPerson(points));
          checks.add({ people: group ? Math.max(group.people, clear.length) : clear.length, dancer: rec.followed ?? clear[0] ?? null, aspect: read.crop.width / read.crop.height, picture: pictureOf(read.crop), pixelsW: read.crop.width, pixelsH: read.crop.height });
          sheetChanged = checks.count % 4 === 1;
        }
        // D-123: the followed dancer's hands (even frames) and face (odd frames), from crops of the picture at its own resolution.
        if (pose && rec.followed) this.readDetail(rec, slot, time, read.crop, rec.followed);
        lastFollowed = rec.followed ?? lastFollowed;
        report.pose(pose, rec.feet);
        if (waited) {
          // Not counted as slow reading; the question has to be off the screen before the next picture.
          await new Promise((done) => setTimeout(done, RESUME_MS));
          if (ended) return;
          this.options.box()?.scrollIntoView({ block: 'center' });
          controller.play();
        } else {
          spent += performance.now() - began;
          measured += 1;
        }
        if (measured === 10) {
          fast = learnRate(spent / measured);
          const next = Math.min(fast, capAt(time));
          if (next !== rate) {
            rate = next;
            controller.setPlaybackRate(rate);
          }
          spent = 0;
          measured = 0;
        }
        last = { seconds: Math.floor(time), frames: rec.frameCount, people: group ? group.people : people.length, rate, hidden: false, checks: sheetChanged ? checks.result() : (last.checks ?? null) };
        report.progress(last);
        })().finally(() => {
          busy = false;
        });
      }, Math.floor(1000 / LEARNED_FPS));
    });
  }

  /**
   * D-115: looks at six short stretches of a dance video (PROBE_WINDOWS) before the whole of it is
   * scanned: one person, the whole body, a good size, no camera cuts. Null when it does not play.
   * Stops early once the video cannot pass any more. D-225: everybody in the picture is counted close up.
   */
  async probeVideo(danceVideoId: string, onLook?: (soFar: ProbeResult, share: number) => void): Promise<ProbeResult | null | 'stopped'> {
    let left = false;
    this.finish = () => {
      left = true;
    };
    // Without it the look goes on, with what the pose reader sees.
    this.crowd ??= await loadCrowdEngine().catch(() => null);
    this.finish = null;
    return left ? 'stopped' : this.look(danceVideoId, onLook);
  }

  private look(danceVideoId: string, /** D-190: what was seen so far, and how much of the look is done. */ onLook?: (soFar: ProbeResult, share: number) => void): Promise<ProbeResult | null | 'stopped'> {
    return new Promise((resolve) => {
      const controller = this.player();
      if (!controller) {
        resolve(null);
        return;
      }
      this.options.box()?.scrollIntoView({ block: 'center' });
      controller.load(danceVideoId, { startSeconds: 0 });
      const samples: ProbeSample[] = [];
      const cuts = new CutDetector(CUT_PICTURE.width);
      const place = new BoxWatch();
      // D-178: when the dancer was first seen in this stretch; a change before that is the picture coming on, not a cut.
      let seenFrom = Number.POSITIVE_INFINITY;
      let lastLook = -1;
      const startedAt = Date.now();
      let duration = 0;
      let window = -1;
      let windowFrom = 0;
      let lastTime = -1;
      const total = PROBE_WINDOWS.length * PROBE_WINDOW_SEC * PROBE_FPS;
      // D-135: only what cannot change later ends the look early: several people in too many pictures.
      // D-187: seen in two stretches at least; and a cut ends it no more, as a scan can follow cuts.
      const hopeless = () => window > 0 && severalSeen(samples, total) && (!this.crowd || sheet.headsCounted >= HEADS_MIN);
      // D-240: how many dance, last counted in this stretch, and the picture before, to tell who moves.
      let countedAt = Number.NEGATIVE_INFINITY;
      let dancing: number | null = null;
      let before: Uint8Array | null = null;
      const verdict = (): ProbeResult => probeVerdict(samples);
      // D-135: the check sheet of what the look saw.
      const sheet = new ChecksCollector();
      this.lastChecks = null;
      const end = (found: ProbeResult | null | 'stopped') => {
        // Never counted close up: what the pose reader saw stands, so that it is not looked at for ever.
        if (sheet.headsCounted === 0 && samples.length > 0) {
          const seen = samples.map((sample) => sample.people).filter((people) => people > 0).sort((a, b) => a - b);
          sheet.countHeads(Math.max(severalSeen(samples) ? 2 : 0, seen[Math.floor(seen.length / 2)] ?? 0));
        }
        const answer = found && found !== 'stopped' && sheet.count > 0 ? { ...found, checks: sheet.result() } : found;
        this.lastChecks = sheet.count > 0 ? sheet.result() : null;
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.finish = null;
        controller.pause();
        resolve(answer);
      };
      // The player has reached the stretch (a seek takes a moment; until then the old time is read).
      let arrived = false;
      let seekAt = 0;
      const nextWindow = () => {
        window += 1;
        if (window >= PROBE_WINDOWS.length) return false;
        windowFrom = PROBE_WINDOWS[window]! * duration;
        lastTime = -1;
        arrived = false;
        seenFrom = Number.POSITIVE_INFINITY;
        lastLook = -1;
        dancing = null;
        before = null;
        seekAt = Date.now();
        // A jump in the video is no camera cut.
        cuts.reset();
        controller.seekTo(windowFrom);
        controller.play();
        return true;
      };
      this.finish = () => end('stopped');
      this.timer = setInterval(() => {
        try {
          probeStep();
        } catch {
          // A reading that failed (the estimator, the picture): the video is not passed.
          end(null);
        }
      }, 100);
      const probeStep = () => {
        const state = controller.getState();
        if (duration === 0 && Date.now() - startedAt > START_TIMEOUT_MS) {
          end(null);
          return;
        }
        // However the player behaves (stuck buffering), the look ends.
        if (Date.now() - startedAt > PROBE_TIMEOUT_MS) {
          end(samples.length > 0 ? verdict() : null);
          return;
        }
        if (state.videoId !== danceVideoId) return;
        if (state.status === 'error') {
          end(null);
          return;
        }
        if (duration === 0) {
          if (state.status !== 'playing') return;
          duration = controller.getDuration();
          if (!(duration > 0)) {
            duration = 0;
            return;
          }
          nextWindow();
          return;
        }
        const time = controller.getCurrentTime();
        if (!arrived) {
          arrived = state.status === 'playing' && time >= windowFrom - 0.5 && time < windowFrom + PROBE_WINDOW_SEC;
          // A seek that does not arrive (the end of a short video): the stretch is passed over.
          if (!arrived && Date.now() - seekAt < SEEK_TIMEOUT_MS) return;
        }
        const windowOver = !arrived || state.status === 'ended' || time >= windowFrom + PROBE_WINDOW_SEC;
        if (windowOver) {
          if (hopeless() || !nextWindow()) end(verdict());
          return;
        }
        const read = this.readable();
        if (state.status !== 'playing' || !read) return;
        // The first moment after a jump may still show the picture from before it.
        if (time < windowFrom - 0.5 || time - windowFrom < 0.2) return;
        if (time === lastLook) return;
        lastLook = time;
        if (!cropTo(read.video, read.box, read.crop)) {
          read.box.scrollIntoView({ block: 'center' });
          cuts.reset();
          return;
        }
        // D-179: cuts are looked for every tenth of a second; three a second are too few to tell one from a sway.
        if (place.moved(read.box.getBoundingClientRect(), performance.now())) cuts.reset();
        const small = smallPicture(read.crop);
        const last = samples[samples.length - 1];
        if (small && cuts.feed(small, time) && last && seenFrom < cuts.lastCutSec) {
          last.cut = true;
          sheet.time(time, true);
          return;
        }
        // A little under a third of a second: so three a second are read.
        if (lastTime >= 0 && time - lastTime < 0.9 / PROBE_FPS) return;
        lastTime = time;
        const people = read.engine.detect(read.crop, performance.now());
        const clear = people.filter((points) => isClear(points));
        if (clear.length > 0) seenFrom = Math.min(seenFrom, time);
        // The largest person clearly seen is the dancer.
        const largest = clear.reduce<{ points: readonly Landmark[]; height: number } | null>((best, points) => {
          const height = dancerHeight(points) ?? 0;
          return !best || height > best.height ? { points, height } : best;
        }, null);
        const picture = pictureOf(read.crop);
        const grey = greyPicture(read.crop);
        // D-240: the one count of who dances in it; dolls, posters and reflections do not. Without the engine that finds people: those the pose reader sees.
        if (this.crowd && grey && before && Math.abs(time - countedAt) >= HEADS_EVERY_SEC) {
          countedAt = time;
          dancing = dancingIn(this.crowd.find(read.crop), grey, before, read.crop.width, read.crop.height);
          sheet.countHeads(dancing);
        }
        before = grey;
        const seenNow = clear.length === 0 && (dancing ?? 0) < 2 ? 0 : this.crowd ? Math.max(1, dancing ?? 1) : clear.length;
        samples.push({ people: seenNow, landmarks: largest?.points ?? null, bars: picture?.bars, cut: false, stretch: window });
        sheet.time(time, false);
        sheet.add({ people: seenNow, dancer: largest?.points ?? null, aspect: read.crop.width / read.crop.height, picture, pixelsW: read.crop.width, pixelsH: read.crop.height });
        if (hopeless()) end(verdict());
        else onLook?.({ ...verdict(), checks: sheet.result() }, Math.min(1, samples.length / total));
      };
    });
  }
}
