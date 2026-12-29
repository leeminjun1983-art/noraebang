/**
 * D-222 — several computers work at once, each at another song. A window says which song it takes;
 * as long as it is heard from, no other window gets that song. One song a window: the next one it
 * takes lets go of the last. In memory only: after a restart each window says again what it is at.
 *
 * '' is every window opened before this rule: they do not say who they are, so they count as one,
 * and only while such a window is heard from.
 */
/** As long as a window may be silent (RunningWorkService): a background window speaks once a minute. */
const SILENT_MS = 75_000;

export class SongClaims {
  private readonly held = new Map<string, { songs: string[]; at: number }>();

  /** When a window of before this rule was heard from last. */
  private unnamedAt = -Infinity;

  constructor(private readonly now: () => number) {}

  private live(window: string): { songs: string[]; at: number } | undefined {
    const own = this.held.get(window);
    if (own && this.now() - own.at > SILENT_MS) {
      this.held.delete(window);
      return undefined;
    }
    return own;
  }

  /** What the other windows are at. */
  elsewhere(window: string): string[] {
    return [...this.held.keys()].filter((other) => other !== window).flatMap((other) => this.live(other)?.songs ?? []);
  }

  /** Takes the song (`names`: all it is known by) for the window; false: another window is at it. None: lets go of what it had. */
  take(window: string, ...names: string[]): boolean {
    const songs = [...new Set(names.filter(Boolean))];
    const others = this.elsewhere(window);
    if (songs.some((song) => others.includes(song))) return false;
    if (window === '' && this.now() - this.unnamedAt > SILENT_MS) return true;
    if (songs.length === 0) this.held.delete(window);
    else this.held.set(window, { songs, at: this.now() });
    return true;
  }

  /** The window still works. `song`: what it is at, by its own word, should the server have forgotten. */
  heard(window: string, song = ''): void {
    if (window === '') this.unnamedAt = this.now();
    const own = this.live(window);
    if (own) own.at = this.now();
    else if (song) this.take(window, song);
  }
}
