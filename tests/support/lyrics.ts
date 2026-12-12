import { test as base, type AdminClient } from './e2e';

/** What a test registers as the operator (the words are written for the tests). */
export interface Registration {
  title: string;
  artist: string;
  language: string;
  lrc: string;
  videoIds: string[];
}

export interface LyricsAdmin {
  /** Register lyrics as the operator; they are removed again after the test. */
  register: (lyrics: Registration) => Promise<{ id: string }>;
}

/** LRC text with one line every three seconds: line n starts at 2 + 3n seconds. */
export const timed = (lines: readonly string[]): string => lines.map((text, index) => `[00:${String(2 + index * 3).padStart(2, '0')}.00]${text}`).join('\n');

/**
 * Remove everything tests stored about lyrics on the worker's server: registered lyrics, videos
 * bound to built-in songs, corrections and waiting suggestions. Decided suggestions stay (the
 * service keeps them for reference), so tests must not count them.
 */
export async function cleanLyricsData(admin: AdminClient): Promise<void> {
  const overview = await admin.get<{ status: { builtin: { songs: Array<{ videoIds: string[] }> } }; lyrics: Array<{ id: string }> }>('/lyrics');
  for (const entry of overview.lyrics) await admin.delete(`/lyrics/${entry.id}`);
  for (const song of overview.status.builtin.songs) for (const videoId of song.videoIds) await admin.delete(`/lyrics/bindings/${videoId}`);
  const { overrides } = await admin.get<{ overrides: Array<{ id: number }> }>('/pronunciation/overrides');
  for (const entry of overrides) await admin.delete(`/pronunciation/overrides/${entry.id}`);
  const { suggestions } = await admin.get<{ suggestions: Array<{ id: number }> }>('/pronunciation/suggestions?status=pending');
  for (const entry of suggestions) await admin.post(`/pronunciation/suggestions/${entry.id}/review`, { decision: 'reject' });
}

/** The shared test fixtures plus `lyricsAdmin`: tests that store lyrics data leave none behind. */
export const test = base.extend<{ lyricsAdmin: LyricsAdmin }>({
  lyricsAdmin: async ({ admin }, use) => {
    await use({
      register: (lyrics) => admin.post<{ id: string }>('/lyrics', { ...lyrics, rights: 'own-work', attribution: 'Words written for the automated tests', rightsConfirmed: true }),
    });
    await cleanLyricsData(admin);
  },
});
