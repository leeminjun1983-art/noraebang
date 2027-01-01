import { describe, expect, it } from 'vitest';
import {
  addRecentSearch,
  addToHistory,
  cleanNickname,
  clearLibrary,
  DEFAULT_PREFS,
  isFavorite,
  loadFavorites,
  loadHistory,
  loadLyricOffsets,
  loadPrefs,
  loadRecentSearches,
  MAX_HISTORY,
  memoryStore,
  resetPrefs,
  sanitizePrefs,
  saveFavorites,
  saveHistory,
  saveLyricOffset,
  savePrefs,
  saveRecentSearches,
  STORAGE_KEYS,
  toggleFavorite,
  toSavedSong,
  type SavedSong,
} from './index';

const song = (id: string, at = 1): SavedSong =>
  toSavedSong({ videoId: id, title: `Title ${id}`, channelTitle: 'Ch', durationSec: 200, kind: 'karaoke', songTitle: '', artist: '' }, at);

describe('M17 preferences [F-M17-01]', () => {
  it('returns defaults for missing or corrupt data', () => {
    expect(sanitizePrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(sanitizePrefs('garbage')).toEqual(DEFAULT_PREFS);
    const store = memoryStore({ [STORAGE_KEYS.prefs]: '{not json' });
    expect(loadPrefs(store)).toEqual(DEFAULT_PREFS);
  });

  it('clamps out-of-range values and drops unknown enums', () => {
    const prefs = sanitizePrefs({
      locale: 'ko', country: 'kr', skin: 'neon-club', nickname: '  민준\u0000\u202e  ', preferredVersion: 'karaoke',
      lyrics: { mode: 'karaoke!', fontScale: 99, lineHeight: 0, bgOpacity: 2, highlightColor: 'red', pronScale: -1, target: 'klingon' },
      dance: { difficulty: 'impossible', characterId: 'robot', mirror: 'yes', speed: 10 },
    });
    expect(prefs.locale).toBe('ko');
    expect(prefs.country).toBeNull(); // lower-case code is not a valid country
    expect(prefs.nickname).toBe('민준');
    expect(prefs.preferredVersion).toBe('standard'); // unknown version → the ordinary one
    expect(prefs.lyrics).toEqual({ mode: 'both', fontScale: 2, lineHeight: 1.1, bgOpacity: 1, highlightColor: null, pronScale: 0.5, target: null });
    expect(prefs.dance).toEqual({ characterId: 'robot', mirror: true, speed: 1.25, video: false, crew: null, stage: 'classic' });
  });

  it('[F-M13-09] keeps a stage it knows and takes the plain one for any other', () => {
    expect(sanitizePrefs({ dance: { stage: 'street' } }).dance.stage).toBe('street');
    expect(sanitizePrefs({ dance: { stage: 'moon' } }).dance.stage).toBe('classic');
    expect(sanitizePrefs({}).dance.stage).toBe('classic');
  });

  it('[F-M09-06] keeps the microphone sound of this phone and takes the plain one for anything unknown', () => {
    const store = memoryStore();
    savePrefs(store, { ...DEFAULT_PREFS, mic: { hold: 'near', echo: 'strong', tone: 'robot' } });
    expect(loadPrefs(store).mic).toEqual({ hold: 'near', echo: 'strong', tone: 'robot' });
    expect(sanitizePrefs({ mic: { echo: 'hall', tone: 'original' } }).mic.echo).toBe('hall');
    expect(sanitizePrefs({ mic: { hold: 'far', echo: 'loud', tone: 7 } }).mic).toEqual({ hold: 'speaker', echo: 'off', tone: 'original' });
  });

  it('round-trips and mirrors skin/locale for the boot script', () => {
    const store = memoryStore();
    const prefs = { ...DEFAULT_PREFS, locale: 'ko', skin: 'neon-club', nickname: 'DJ', preferredVersion: 'no_melody' as const, lyrics: { ...DEFAULT_PREFS.lyrics, mode: 'pronunciation' as const, target: 'hangul' as const } };
    savePrefs(store, prefs);
    expect(loadPrefs(store)).toEqual(prefs);
    expect(store.getItem(STORAGE_KEYS.skinMirror)).toBe('neon-club');
    expect(store.getItem(STORAGE_KEYS.localeMirror)).toBe('ko');

    expect(resetPrefs(store)).toEqual(DEFAULT_PREFS);
    expect(store.getItem(STORAGE_KEYS.skinMirror)).toBeNull();
    expect(loadPrefs(store)).toEqual(DEFAULT_PREFS);
  });

  it('limits nickname length by characters, not bytes', () => {
    expect(cleanNickname('가'.repeat(50))).toHaveLength(20);
    expect(Array.from(cleanNickname('😀'.repeat(50)))).toHaveLength(20);
    expect(cleanNickname(42)).toBe('');
  });

  it('stores per-video lyric offsets, clamped and rounded', () => {
    const store = memoryStore();
    saveLyricOffset(store, 'TESTVIDEO01', 0.26);
    saveLyricOffset(store, 'TESTVIDEO02', -99);
    expect(loadLyricOffsets(store)).toEqual({ TESTVIDEO01: 0.3, TESTVIDEO02: -30 });
    saveLyricOffset(store, 'TESTVIDEO01', 0);
    expect(loadLyricOffsets(store)).toEqual({ TESTVIDEO02: -30 });
    store.setItem(STORAGE_KEYS.lyricOffsets, JSON.stringify({ 'bad id!': 1, TESTVIDEO03: 'x', TESTVIDEO04: 2 }));
    expect(loadLyricOffsets(store)).toEqual({ TESTVIDEO04: 2 });
  });
});

describe('M17 favorites and history [F-M17-02][F-M17-03]', () => {
  it('toggles favorites, newest first', () => {
    let list: SavedSong[] = [];
    list = toggleFavorite(list, song('AAAAAAAAAAA'));
    list = toggleFavorite(list, song('BBBBBBBBBBB'));
    expect(list.map((s) => s.videoId)).toEqual(['BBBBBBBBBBB', 'AAAAAAAAAAA']);
    expect(isFavorite(list, 'AAAAAAAAAAA')).toBe(true);
    list = toggleFavorite(list, song('AAAAAAAAAAA'));
    expect(list.map((s) => s.videoId)).toEqual(['BBBBBBBBBBB']);
  });

  it('moves replayed songs to the top of the history and caps its size', () => {
    let list: SavedSong[] = [];
    for (let i = 0; i < MAX_HISTORY + 20; i++) list = addToHistory(list, song(`VIDEO${String(i).padStart(6, '0')}`, i));
    expect(list).toHaveLength(MAX_HISTORY);
    const older = list[10]!;
    list = addToHistory(list, { ...older, at: 9999 });
    expect(list[0]!.videoId).toBe(older.videoId);
    expect(list.filter((s) => s.videoId === older.videoId)).toHaveLength(1);
  });

  it('persists and drops invalid or duplicate entries on load', () => {
    const store = memoryStore();
    saveFavorites(store, [song('AAAAAAAAAAA'), song('BBBBBBBBBBB')]);
    saveHistory(store, [song('CCCCCCCCCCC')]);
    expect(loadFavorites(store).map((s) => s.videoId)).toEqual(['AAAAAAAAAAA', 'BBBBBBBBBBB']);
    expect(loadHistory(store).map((s) => s.videoId)).toEqual(['CCCCCCCCCCC']);

    store.setItem(STORAGE_KEYS.favorites, JSON.stringify([song('AAAAAAAAAAA'), song('AAAAAAAAAAA'), { videoId: 'bad id' }, null, { videoId: 'DDDDDDDDDDD', title: '' }]));
    expect(loadFavorites(store).map((s) => s.videoId)).toEqual(['AAAAAAAAAAA']);
    store.setItem(STORAGE_KEYS.history, '"nope"');
    expect(loadHistory(store)).toEqual([]);
  });

  it('keeps recent searches unique (case-insensitive) and trimmed', () => {
    let list: string[] = [];
    list = addRecentSearch(list, '  아이유   좋은날 ');
    list = addRecentSearch(list, 'Lemon');
    list = addRecentSearch(list, 'lemon');
    list = addRecentSearch(list, '   ');
    expect(list).toEqual(['lemon', '아이유 좋은날']);
    const store = memoryStore();
    saveRecentSearches(store, list);
    expect(loadRecentSearches(store)).toEqual(list);
  });

  it('clears data on request', () => {
    const store = memoryStore();
    saveFavorites(store, [song('AAAAAAAAAAA')]);
    saveHistory(store, [song('BBBBBBBBBBB')]);
    saveRecentSearches(store, ['x']);
    clearLibrary(store, 'history');
    expect(loadHistory(store)).toEqual([]);
    expect(loadRecentSearches(store)).toEqual([]);
    expect(loadFavorites(store)).toHaveLength(1);
    clearLibrary(store, 'favorites');
    expect(loadFavorites(store)).toEqual([]);
  });
});
