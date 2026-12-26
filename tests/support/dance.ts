import type { Page } from '@playwright/test';
import { LEARNED_FPS, STANCE, encodeLearned, landmarksFromRig, solvePose } from '@gk/dance-coach';
import { expect, test as base, type AdminClient } from './e2e';
import { presetFakeYouTube } from './fake-youtube';
import { playSong } from './stage';

/**
 * Test doubles of the dance coach's browser tests (work order §14–§16):
 *  - the camera is a canvas stream (no real device), and every request for it is counted;
 *  - the pose estimator module (/pose/vision_bundle.mjs) is replaced by one that "sees" a person
 *    standing in front of the camera — the real estimator needs a real camera picture
 *    (docs/DEVICE_TESTS.md, D-M12-01).
 */

export const DANCE_SONG = { query: 'amazing grace', title: 'Traditional - Amazing Grace (Karaoke Version)' };
export const OTHER_SONG = { query: 'amazing grace', title: 'Traditional - Amazing Grace (Lyrics)' };
export const SONG_SECONDS = 240;

export type CameraMode = 'allow' | 'deny' | 'missing';

/** Replace the camera of the page. Call before the page is opened. */
export async function installFakeCamera(page: Page, mode: CameraMode = 'allow'): Promise<void> {
  await page.addInitScript((cameraMode) => {
    const state = { calls: 0, mode: cameraMode, stopped: 0 };
    (window as unknown as { __gkCamera: typeof state }).__gkCamera = state;
    if (cameraMode === 'missing') {
      Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
      return;
    }
    navigator.mediaDevices.getUserMedia = async () => {
      state.calls += 1;
      if (state.mode === 'deny') throw new DOMException('Permission denied', 'NotAllowedError');
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const context = canvas.getContext('2d')!;
      let tick = 0;
      setInterval(() => {
        tick += 1;
        context.fillStyle = tick % 2 ? '#335577' : '#335578';
        context.fillRect(0, 0, 640, 480);
      }, 60);
      const stream = canvas.captureStream(15);
      for (const track of stream.getTracks()) {
        const stop = track.stop.bind(track);
        track.stop = () => {
          state.stopped += 1;
          stop();
        };
      }
      return stream;
    };
  }, mode);
}

export async function cameraState(page: Page): Promise<{ calls: number; stopped: number }> {
  return page.evaluate(() => {
    const state = (window as unknown as { __gkCamera: { calls: number; stopped: number } }).__gkCamera;
    return { calls: state.calls, stopped: state.stopped };
  });
}

/** Replace the pose estimator by one that reports a standing person (or fails to load). */
export async function installFakePoseEngine(page: Page, mode: 'person' | 'broken' | 'no-gpu' | 'slow' = 'person'): Promise<{ loads: () => number }> {
  let loads = 0;
  const landmarks = landmarksFromRig(solvePose(STANCE));
  await page.route('**/pose/vision_bundle.mjs', async (route) => {
    loads += 1;
    if (mode === 'broken') return route.fulfill({ status: 500, contentType: 'text/plain', body: 'unavailable' });
    return route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: `
        const LANDMARKS = ${JSON.stringify(landmarks)};
        export const FilesetResolver = { forVisionTasks: async (base) => ({ base }) };
        export const PoseLandmarker = {
          createFromOptions: async (fileset, options) => {
            window.__gkPoseAsked = [...(window.__gkPoseAsked || []), options.baseOptions.delegate];
            // A phone whose graphics chip cannot be used (D-136: the CPU takes over).
            if (${JSON.stringify(mode)} === 'no-gpu' && options.baseOptions.delegate === 'GPU') throw new Error('no GPU');
            window.__gkPose = { options, detections: 0, closed: false, kinds: {}, stamps: [] };
            return {
              detectForVideo: (picture, stamp) => {
                window.__gkPose.detections += 1;
                window.__gkPose.kinds[picture.tagName] = (window.__gkPose.kinds[picture.tagName] || 0) + 1;
                window.__gkPose.stamps.push(stamp);
                // A slow phone: every reading keeps the page busy for a while.
                if (${JSON.stringify(mode)} === 'slow') { const until = performance.now() + 200; while (performance.now() < until); }
                return { landmarks: [LANDMARKS] };
              },
              close: () => { window.__gkPose.closed = true; },
            };
          },
        };`,
    });
  });
  return { loads: () => loads };
}

export const dancePanel = (page: Page) => page.getByTestId('dance-panel');
export const danceStage = (page: Page) => page.getByTestId('dance-stage');

/** Play the test song (long enough to practise with) and switch Dance Coach on. */
export async function openDance(page: Page, options: { locale?: string; song?: { query: string; title: string } } = {}): Promise<void> {
  await presetFakeYouTube(page, { defaultDuration: SONG_SECONDS });
  await page.goto(`/${options.locale ?? 'en'}/`);
  const song = options.song ?? DANCE_SONG;
  await playSong(page, song.query, song.title);
  await page.getByTestId('dance-toggle').click();
  await danceReady(page);
}

export async function danceReady(page: Page): Promise<void> {
  // The character is loaded and drawn for the first time: long on a computer without a graphics chip.
  await expect(dancePanel(page)).toHaveAttribute('data-status', /ready|offline/, { timeout: 20_000 });
}

export async function panelNumber(page: Page, attribute: string): Promise<number> {
  return Number(await dancePanel(page).getAttribute(attribute));
}

/** A choreography document made of library moves: `parts` parts of four bars each, back to back. */
export function choreography(options: { bpm?: number; durationSec?: number; parts?: number } = {}) {
  const parts = options.parts ?? 2;
  return {
    bpm: options.bpm ?? 120,
    firstBeatSec: 0,
    durationSec: options.durationSec ?? 16,
    sections: Array.from({ length: parts }, (_, index) => ({
      name: index % 2 === 0 ? `Verse ${index / 2 + 1}` : `Chorus ${(index + 1) / 2}`,
      startBeat: index * 16,
      moves: {
        easy: ['side-point', 'side-point', 'heart-sway', 'heart-sway'],
        medium: ['diagonal-point', 'diagonal-point', 'hip-pop', 'hip-pop'],
        hard: ['spin-point', 'diagonal-point', 'run-pose', 'hip-pop'],
      },
    })),
    customMoves: [],
  };
}

export interface DanceAdmin {
  /** Register choreography as the operator; removed again after the test. */
  register: (input: { title: string; videoIds: string[]; document: unknown }) => Promise<{ id: string }>;
  block: (videoId: string) => Promise<void>;
}

/** Remove everything tests stored about dance on the worker's server. */
export async function cleanDanceData(admin: AdminClient): Promise<void> {
  const overview = await admin.get<{ choreographies: Array<{ id: string }>; blocked: Array<{ videoId: string }> }>('/dance');
  for (const entry of overview.choreographies) await admin.delete(`/dance/choreographies/${entry.id}`);
  for (const entry of overview.blocked) await admin.delete(`/dance/blocked/${entry.videoId}`);
  const learned = await admin.get<{ learned: Array<{ danceVideoId: string }> }>('/dance/learned');
  for (const entry of learned.learned) await admin.delete(`/dance/learned/${entry.danceVideoId}`);
  const attempts = await admin.get<{ attempts: Array<{ danceVideoId: string }> }>('/dance/learn-attempts');
  for (const entry of attempts.attempts) await admin.delete(`/dance/learn-attempts/${entry.danceVideoId}`);
  // D-113: pasted dance videos and registered dance channels.
  const inbox = await admin.get<{ items: Array<{ danceVideoId: string }>; channels: Array<{ channelId: string }> }>('/dance/inbox');
  for (const entry of inbox.channels) await admin.delete(`/dance/channels/${entry.channelId}`);
  for (const entry of inbox.items) await admin.delete(`/dance/inbox/${entry.danceVideoId}`).catch(() => undefined);
}

/** D-113: links a noraebang video to what was learned and checks its start, so visitors see it. */
export async function publishLearned(admin: AdminClient, danceVideoId: string, songVideoId: string): Promise<void> {
  await admin.post(`/dance/learned/${danceVideoId}/songs`, { songVideoId });
  await admin.put(`/dance/learned/${danceVideoId}/songs/${songVideoId}`, { timingConfirmed: true });
}

/**
 * D-104: the coach dances only songs whose choreography was learned. Tests of the coach as it
 * was before (practice routine, registered choreography) switch that off for themselves; the
 * admin fixture puts the setting back afterwards.
 */
export async function useLegacyDance(admin: AdminClient): Promise<void> {
  await admin.setSetting('dance.config', { learnedOnly: false });
}

/**
 * Choreography "learned" from a dance video for the tests: the left arm goes up and down every
 * two seconds, the right arm stays down, from `startSec` for `seconds`. `jumps` (D-173): a jump of
 * half a second begins every two seconds too. `knees` (D-174): bent legs whose knees open and close.
 */
export function learnedDocument(sourceVideoId: string, options: { startSec?: number; seconds?: number; jumps?: boolean; knees?: boolean } = {}) {
  const seconds = options.seconds ?? 60;
  const frames = Array.from({ length: seconds * LEARNED_FPS }, (_, i) => {
    const phase = (i % (2 * LEARNED_FPS)) / (2 * LEARNED_FPS);
    const air = Math.min(1, phase * 4);
    const open = Math.round(40 * Math.sin(2 * Math.PI * phase));
    const legs = { legLiftL: 35, legSpreadL: 15, legTwistL: open, kneeL: 70, legLiftR: 35, legSpreadR: 15, legTwistR: open, kneeR: 70 };
    return { ...STANCE, ...(options.knees ? legs : {}), ...(options.jumps ? { rootY: Math.round(4 * 180 * air * (1 - air)) / 1000 } : {}), armRaiseL: Math.round(20 + 140 * (phase < 0.5 ? phase * 2 : 2 - phase * 2)) };
  });
  // D-115: a clean scan (score 100), so it may be published.
  const quality = { jitter: 2, switchesPerMin: 0, unclear: 0, dropped: 0, grouped: 0, cutsPerMin: 0 };
  return encodeLearned({ version: 1, fps: LEARNED_FPS, startSec: options.startSec ?? 0, frames, sourceVideoId, quality });
}

/** The shared fixtures plus `danceAdmin`: tests that store dance data leave none behind. */
export const test = base.extend<{ danceAdmin: DanceAdmin }>({
  danceAdmin: async ({ admin }, use) => {
    // D-181: these tests look at what was scanned before it is finished.
    await admin.setSetting('dance.learn', { autoFinish: false });
    await use({
      register: (input) => admin.post<{ id: string }>('/dance/choreographies', { ...input, artist: '', rightsNote: 'Made for the automated tests', rightsConfirmed: true }),
      block: async (videoId) => {
        await admin.put(`/dance/blocked/${videoId}`, { note: 'test' });
      },
    });
    await cleanDanceData(admin);
  },
});

export { expect };
