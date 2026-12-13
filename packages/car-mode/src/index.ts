/**
 * M10 — car mode (work order §12).
 *
 * What a web page can and cannot do in a car, as plain logic without dependencies:
 *  - the safety notice has to be acknowledged before anything can be operated (every visit);
 *  - the screen is kept awake where the browser offers the Screen Wake Lock API;
 *  - the limits are stated, never hidden: a page cannot control Bluetooth, cannot play while the
 *    screen is locked or the browser is in the background, and does not mix a microphone into
 *    the car speakers.
 */

/** Smallest side of anything that can be pressed on the car screen, in CSS pixels. */
export const CAR_MIN_TARGET_PX = 64;

/** Search results shown at once: a short list that needs little scrolling. */
export const CAR_RESULT_LIMIT = 8;

// ---- Safety notice -------------------------------------------------------------------------------

export interface CarGate {
  acknowledged: boolean;
}

/** Every visit starts locked: the acknowledgement is never saved. */
export const lockedGate = (): CarGate => ({ acknowledged: false });
export const acknowledge = (): CarGate => ({ acknowledged: true });
/** Search, reservations and playback are available only behind the acknowledged notice — and only while the feature is on. */
export const canOperate = (gate: CarGate, featureOn: boolean): boolean => featureOn && gate.acknowledged;

// ---- What is stated on the screen ----------------------------------------------------------------

export type WakeLockStatus =
  /** The browser has no Screen Wake Lock API. */
  | 'unsupported'
  /** Not asked for (yet), or given back. */
  | 'off'
  | 'on'
  /** Asked for and refused (battery saver, page not visible, permission policy). */
  | 'failed';

export type CarNoticeId = 'bluetooth' | 'background' | 'wakeLock' | 'microphone';
export interface CarNotice {
  id: CarNoticeId;
  /** Message key of the text. */
  messageKey: 'car.bluetooth' | 'car.background' | 'car.wakeLock.on' | 'car.wakeLock.unsupported' | 'car.wakeLock.failed' | 'car.micNote';
  tone: 'info' | 'warning' | 'success';
}

/** The limits that are always shown in car mode, with the state of the screen lock. */
export function carNotices(wakeLock: WakeLockStatus): CarNotice[] {
  const wake: CarNotice =
    wakeLock === 'on'
      ? { id: 'wakeLock', messageKey: 'car.wakeLock.on', tone: 'success' }
      : wakeLock === 'unsupported'
        ? { id: 'wakeLock', messageKey: 'car.wakeLock.unsupported', tone: 'warning' }
        : { id: 'wakeLock', messageKey: 'car.wakeLock.failed', tone: 'warning' };
  return [
    { id: 'bluetooth', messageKey: 'car.bluetooth', tone: 'info' },
    { id: 'background', messageKey: 'car.background', tone: 'warning' },
    wake,
    { id: 'microphone', messageKey: 'car.micNote', tone: 'info' },
  ];
}

// ---- Screen wake lock ----------------------------------------------------------------------------

/** The parts of the browser the wake lock needs (so that it can be tested without a browser). */
export interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}
export interface WakeLockEnvironment {
  /** `navigator.wakeLock`, or undefined where the browser has none. */
  wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
  /** `document.visibilityState === 'visible'` */
  isVisible(): boolean;
  /** Subscribe to `visibilitychange`; returns how to unsubscribe. */
  onVisibilityChange(listener: () => void): () => void;
}

export interface WakeLockController {
  status(): WakeLockStatus;
  /** Ask the browser to keep the screen on. Never throws. */
  enable(): Promise<WakeLockStatus>;
  /** Give the lock back and stop asking again. */
  disable(): Promise<void>;
}

/**
 * Keeps the screen on while car mode is open. The browser takes the lock away whenever the page
 * is hidden; it is asked for again as soon as the page is visible.
 */
export function createWakeLock(environment: WakeLockEnvironment, onChange: (status: WakeLockStatus) => void = () => {}): WakeLockController {
  let status: WakeLockStatus = environment.wakeLock ? 'off' : 'unsupported';
  let wanted = false;
  let sentinel: WakeLockSentinelLike | null = null;
  let pending: Promise<WakeLockStatus> | null = null;
  let stopWatching: (() => void) | null = null;

  const set = (next: WakeLockStatus) => {
    if (next === status) return;
    status = next;
    onChange(next);
  };

  const request = (): Promise<WakeLockStatus> => {
    const api = environment.wakeLock;
    if (!api) return Promise.resolve(status);
    if (sentinel) return Promise.resolve(status);
    if (pending) return pending;
    pending = (async () => {
      try {
        const lock = await api.request('screen');
        if (!wanted) {
          // Switched off while the browser was answering.
          await lock.release().catch(() => {});
          set('off');
          return status;
        }
        sentinel = lock;
        lock.addEventListener('release', () => {
          if (sentinel !== lock) return;
          sentinel = null;
          // Taken away by the browser (page hidden): "off" until it is visible again.
          set(wanted ? 'off' : status === 'on' ? 'off' : status);
        });
        set('on');
      } catch {
        set('failed');
      } finally {
        pending = null;
      }
      return status;
    })();
    return pending;
  };

  return {
    status: () => status,
    async enable() {
      if (!environment.wakeLock) return status;
      wanted = true;
      stopWatching ??= environment.onVisibilityChange(() => {
        if (wanted && environment.isVisible() && !sentinel) void request();
      });
      return request();
    },
    async disable() {
      wanted = false;
      stopWatching?.();
      stopWatching = null;
      if (pending) await pending.catch(() => {});
      const lock = sentinel;
      sentinel = null;
      if (lock) await lock.release().catch(() => {});
      if (environment.wakeLock) set('off');
    },
  };
}
