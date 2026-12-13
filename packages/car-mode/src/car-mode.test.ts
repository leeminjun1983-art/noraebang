import { describe, expect, it } from 'vitest';
import { CAR_MIN_TARGET_PX, acknowledge, canOperate, carNotices, createWakeLock, lockedGate, type WakeLockEnvironment, type WakeLockSentinelLike, type WakeLockStatus } from './index';

/** A browser stand-in: counts requests, can refuse, and can hide / show the page. */
function fakeBrowser(options: { supported?: boolean; refuse?: boolean } = {}) {
  const state = { visible: true, requests: 0, released: 0, refuse: options.refuse ?? false };
  const listeners = new Set<() => void>();
  let live: Array<{ fire: () => void }> = [];
  const environment: WakeLockEnvironment = {
    wakeLock:
      options.supported === false
        ? undefined
        : {
            request: async () => {
              state.requests += 1;
              if (state.refuse || !state.visible) throw new Error('NotAllowedError');
              const releaseListeners: Array<() => void> = [];
              let done = false;
              const fire = () => {
                if (done) return;
                done = true;
                state.released += 1;
                releaseListeners.forEach((listener) => listener());
              };
              live.push({ fire });
              const sentinel: WakeLockSentinelLike = { release: async () => fire(), addEventListener: (_type, listener) => void releaseListeners.push(listener) };
              return sentinel;
            },
          },
    isVisible: () => state.visible,
    onVisibilityChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const setVisible = (visible: boolean) => {
    state.visible = visible;
    if (!visible) {
      // The browser releases every lock of a hidden page.
      live.forEach((lock) => lock.fire());
      live = [];
    }
    listeners.forEach((listener) => listener());
  };
  return { environment, state, setVisible, listeners };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('M10 car mode', () => {
  it('nothing can be operated until the safety notice is acknowledged, and never while the feature is off [F-M10-02]', () => {
    expect(canOperate(lockedGate(), true)).toBe(false);
    expect(canOperate(acknowledge(), true)).toBe(true);
    expect(canOperate(acknowledge(), false)).toBe(false);
    // A new visit is locked again: the acknowledgement is not something that is kept.
    expect(lockedGate().acknowledged).toBe(false);
    expect(CAR_MIN_TARGET_PX).toBeGreaterThanOrEqual(48);
  });

  it('the limits are always stated: Bluetooth is not controlled, background playback stops, no microphone mix [F-M10-03]', () => {
    for (const status of ['on', 'off', 'failed', 'unsupported'] as WakeLockStatus[]) {
      const notices = carNotices(status);
      expect(notices.map((notice) => notice.id)).toEqual(['bluetooth', 'background', 'wakeLock', 'microphone']);
      expect(notices[0]?.messageKey).toBe('car.bluetooth');
      expect(notices[1]?.messageKey).toBe('car.background');
      expect(notices[3]?.messageKey).toBe('car.micNote');
    }
    expect(carNotices('on')[2]).toEqual({ id: 'wakeLock', messageKey: 'car.wakeLock.on', tone: 'success' });
    expect(carNotices('unsupported')[2]?.messageKey).toBe('car.wakeLock.unsupported');
    // Refused or not active: never reported as "the screen stays on".
    expect(carNotices('failed')[2]?.messageKey).toBe('car.wakeLock.failed');
    expect(carNotices('off')[2]?.messageKey).toBe('car.wakeLock.failed');
  });

  it('keeps the screen on, asks again after the page was hidden, and gives the lock back [F-M10-04]', async () => {
    const browser = fakeBrowser();
    const seen: WakeLockStatus[] = [];
    const lock = createWakeLock(browser.environment, (status) => seen.push(status));
    expect(lock.status()).toBe('off');
    expect(await lock.enable()).toBe('on');
    expect(browser.state.requests).toBe(1);
    // Asking twice does not take a second lock.
    expect(await lock.enable()).toBe('on');
    expect(browser.state.requests).toBe(1);

    browser.setVisible(false);
    expect(lock.status()).toBe('off');
    browser.setVisible(true);
    await settle();
    expect(lock.status()).toBe('on');
    expect(browser.state.requests).toBe(2);

    await lock.disable();
    expect(lock.status()).toBe('off');
    expect(browser.state.released).toBe(2);
    expect(browser.listeners.size).toBe(0);
    // Switched off: coming back to the page does not take the lock again.
    browser.setVisible(false);
    browser.setVisible(true);
    await settle();
    expect(browser.state.requests).toBe(2);
    expect(seen).toEqual(['on', 'off', 'on', 'off']);
  });

  it('a browser without the API, or one that refuses, is reported as such and never throws [F-M10-04]', async () => {
    const none = createWakeLock(fakeBrowser({ supported: false }).environment);
    expect(none.status()).toBe('unsupported');
    expect(await none.enable()).toBe('unsupported');
    await none.disable();
    expect(none.status()).toBe('unsupported');

    const refusing = fakeBrowser({ refuse: true });
    const lock = createWakeLock(refusing.environment);
    expect(await lock.enable()).toBe('failed');
    // Allowed later (battery saver off): the next time the page becomes visible it works.
    refusing.state.refuse = false;
    refusing.setVisible(true);
    await settle();
    expect(lock.status()).toBe('on');
    await lock.disable();
  });
});
