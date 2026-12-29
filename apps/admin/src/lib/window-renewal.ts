import { API_BASE } from './api';
import type { RunEnd, SharedFor } from './learn/run-log';

/**
 * D-219 — the window the factory runs in takes up a new version of the program by itself.
 *
 * A page that is loaded anew loses the shared tab, and only a person's press shares it again. So the
 * page that was opened first stays, keeps the shared tab, and shows the newer program in a frame over
 * the whole window; only the frame is loaded anew. That page stays open for weeks: what it and the
 * newer programs say to each other (`Keeper`) may be added to, never changed.
 */
export interface KeptShare {
  stream: MediaStream;
  /** Which screen goes on with it. */
  to: SharedFor;
  /** What became of the songs so far. */
  ends: readonly RunEnd[];
}
export interface Keeper {
  /** The shared tab, until the program in the frame takes it. */
  share: KeptShare | null;
  /** The program in the frame has started. */
  here: () => void;
  /** Loads the newest program into the frame; it goes on with `share`. */
  renew: (share: KeptShare, change: string) => void;
  /** How often each change of version was made: one that does not help is not made for ever. */
  changes: Record<string, number>;
}
type KeeperWindow = Window & { __gkKeeper?: Keeper };

/** A frame that has not started by then is loaded once more (the server may be restarting). */
export const START_WITHIN_MS = 60_000;
/** While servers change over, the old one may answer once more; more often than this it is a fault. */
export const MAX_SAME_CHANGE = 2;

/** The page around this one that keeps the shared tab; null: this page is the window's own. */
export function keeperAround(): Keeper | null {
  if (typeof window === 'undefined' || window.parent === window) return null;
  try {
    return (window.parent as KeeperWindow).__gkKeeper ?? null;
  } catch {
    return null;
  }
}

/** Asks for the tab in the page that stays: what a frame asked for would end with the frame. */
export const sharingDevices = (): MediaDevices => (keeperAround() ? window.parent.navigator.mediaDevices : navigator.mediaDevices);

/** Told by the server each time this window says that it works (running.ts). */
let serverBuild = '';
export const heardBuild = (build: string | undefined): void => {
  serverBuild = build ?? '';
};
const OWN = process.env.NEXT_PUBLIC_BUILD ?? '';
export const changeBetween = (own: string, server: string): string | null => (own !== '' && server !== '' && own !== server ? `${own}>${server}` : null);

/** The change to be made now, between two songs; null: this is the newest, or the newest cannot be loaded yet. */
export async function changeDue(): Promise<string | null> {
  const change = changeBetween(OWN, serverBuild);
  if (!change || (keeperAround()?.changes[change] ?? 0) >= MAX_SAME_CHANGE) return null;
  try {
    const wait = { cache: 'no-store', signal: AbortSignal.timeout(15_000) } as const;
    const [version, page] = await Promise.all([fetch(`${API_BASE}/api/version`, wait), fetch(window.location.pathname, wait)]);
    if (!version.ok || !page.ok) return null;
    return ((await version.json()) as { fingerprint?: string }).fingerprint === serverBuild ? change : null;
  } catch {
    return null;
  }
}

/** Heard by the app of the page that stays: it makes room for the frame. */
let makeRoom: ((keeper: Keeper) => void) | null = null;
export const onMakeRoom = (listener: ((keeper: Keeper) => void) | null): void => {
  makeRoom = listener;
};

/** Goes on in the newest version. `share.stream` must no longer be held by a session here. */
export function renewWindow(share: KeptShare, change: string): void {
  const around = keeperAround();
  if (around) return around.renew(share, change);
  const keeper: Keeper = { share, here: () => undefined, renew: () => undefined, changes: { [change]: 1 } };
  (window as KeeperWindow).__gkKeeper = keeper;
  makeRoom?.(keeper);
}

/** The shared tab that was kept for the program in this frame; once. */
export function takeKept(): KeptShare | null {
  const keeper = keeperAround();
  if (!keeper) return null;
  keeper.here();
  const share = keeper.share;
  keeper.share = null;
  return share;
}
