import { clamp, SONG_VERSIONS, TARGET_SCRIPTS, type SongVersion, type TargetScript } from '@gk/shared-types';
import { readJson, STORAGE_KEYS, writeJson, type KeyValueStore } from './storage';

export const LYRICS_MODES = ['original', 'pronunciation', 'both', 'hidden'] as const;
export type LyricsMode = (typeof LYRICS_MODES)[number];

export interface LyricsPrefs {
  mode: LyricsMode;
  /** Multiplier of the base lyric size (0.7 – 2.0). */
  fontScale: number;
  /** CSS line-height (1.1 – 2.4). */
  lineHeight: number;
  /** Panel background opacity (0 – 1). */
  bgOpacity: number;
  /** Highlight color override (#rrggbb) or null to follow the skin. */
  highlightColor: string | null;
  /** Pronunciation line size relative to the original line (0.5 – 1.5). */
  pronScale: number;
  /** Script to read pronunciation in; null = choose from the UI language. */
  target: TargetScript | null;
}

export interface DancePrefs {
  /** Chosen character id; null = operator default. Kept across songs (work order §15). */
  characterId: string | null;
  mirror: boolean;
  /** Practice speed multiplier (0.5 – 1.25). */
  speed: number;
  /** Show the song's choreography video instead of the coach character (D-095). */
  video: boolean;
  /** D-108: characters dancing together (the coach and others beside it); null = the device's default. */
  crew: DanceCrew | null;
  /** D-215: what stands round the dancers; 'classic' is the plain stage. */
  stage: DanceStageChoice;
}

export const DANCE_STAGES = ['classic', 'street', 'concert'] as const;
export type DanceStageChoice = (typeof DANCE_STAGES)[number];

export const DANCE_CREWS = [1, 2, 3, 5] as const;
export type DanceCrew = (typeof DANCE_CREWS)[number];

/** D-249: how the phone microphone sounds. Each phone keeps its own. */
export const MIC_ECHOES = ['off', 'weak', 'medium', 'strong', 'hall', 'hallLoud'] as const;
export type MicEcho = (typeof MIC_ECHOES)[number];
export const MIC_TONES = ['original', 'high', 'low', 'child', 'giant', 'robot'] as const;
export type MicTone = (typeof MIC_TONES)[number];
/**
 * D-253: how the phone is held. "speaker": away from the mouth, with the processing for a speakerphone
 * call. "near": like an ordinary call, the lower microphone close to the mouth, without processing.
 */
export const MIC_HOLDS = ['near', 'speaker'] as const;
export type MicHold = (typeof MIC_HOLDS)[number];
export interface MicPrefs {
  hold: MicHold;
  echo: MicEcho;
  tone: MicTone;
}

export interface UserPrefs {
  /** Explicit UI language; null = follow the browser. */
  locale: string | null;
  /** Explicit search country; null = use the estimate. */
  country: string | null;
  /** Chosen skin; null = operator default. */
  skin: string | null;
  /** Name shown next to reserved songs. */
  nickname: string;
  /** The version of a song shown first when a channel published several (ordinary, without melody, …). */
  preferredVersion: SongVersion;
  lyrics: LyricsPrefs;
  dance: DancePrefs;
  mic: MicPrefs;
}

export const DEFAULT_PREFS: UserPrefs = Object.freeze({
  locale: null,
  country: null,
  skin: null,
  nickname: '',
  preferredVersion: 'standard',
  lyrics: Object.freeze({ mode: 'both', fontScale: 1, lineHeight: 1.5, bgOpacity: 0.85, highlightColor: null, pronScale: 0.8, target: null }),
  dance: Object.freeze({ characterId: null, mirror: true, speed: 1, video: false, crew: null, stage: 'classic' }),
  mic: Object.freeze({ hold: 'speaker', echo: 'off', tone: 'original' }),
}) as UserPrefs;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
const num = (v: unknown, min: number, max: number, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, min, max) : fallback);
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);

export const NICKNAME_MAX = 20;

// Control characters, zero-width characters and bidirectional overrides (written with escapes so
// the source file itself contains no invisible characters).
const INVISIBLE_CHARS = new RegExp('[\\u0000-\\u001f\\u007f\\u200b-\\u200f\\u2028-\\u202e]', 'g');

/** Trim, strip control characters and cap the length of a nickname. */
export function cleanNickname(value: unknown): string {
  if (typeof value !== 'string') return '';
  return Array.from(value.replace(INVISIBLE_CHARS, '').trim()).slice(0, NICKNAME_MAX).join('');
}

/** Turn anything read from storage into valid preferences (unknown / out-of-range values → defaults). */
export function sanitizePrefs(raw: unknown): UserPrefs {
  const r = isRecord(raw) ? raw : {};
  const lyrics = isRecord(r.lyrics) ? r.lyrics : {};
  const dance = isRecord(r.dance) ? r.dance : {};
  const mic = isRecord(r.mic) ? r.mic : {};
  const d = DEFAULT_PREFS;
  const highlight = str(lyrics.highlightColor, 7);
  return {
    locale: str(r.locale, 16),
    country: typeof r.country === 'string' && /^[A-Z]{2}$/.test(r.country) ? r.country : null,
    skin: str(r.skin, 40),
    nickname: cleanNickname(r.nickname),
    preferredVersion: oneOf(r.preferredVersion, SONG_VERSIONS, d.preferredVersion),
    lyrics: {
      mode: oneOf(lyrics.mode, LYRICS_MODES, d.lyrics.mode),
      fontScale: num(lyrics.fontScale, 0.7, 2, d.lyrics.fontScale),
      lineHeight: num(lyrics.lineHeight, 1.1, 2.4, d.lyrics.lineHeight),
      bgOpacity: num(lyrics.bgOpacity, 0, 1, d.lyrics.bgOpacity),
      highlightColor: highlight && /^#[0-9a-fA-F]{6}$/.test(highlight) ? highlight : null,
      pronScale: num(lyrics.pronScale, 0.5, 1.5, d.lyrics.pronScale),
      target: TARGET_SCRIPTS.includes(lyrics.target as TargetScript) ? (lyrics.target as TargetScript) : null,
    },
    dance: {
      characterId: str(dance.characterId, 40),
      mirror: typeof dance.mirror === 'boolean' ? dance.mirror : d.dance.mirror,
      speed: num(dance.speed, 0.5, 1.25, d.dance.speed),
      video: typeof dance.video === 'boolean' ? dance.video : d.dance.video,
      crew: (DANCE_CREWS as readonly unknown[]).includes(dance.crew) ? (dance.crew as DanceCrew) : null,
      stage: oneOf(dance.stage, DANCE_STAGES, d.dance.stage),
    },
    mic: {
      hold: oneOf(mic.hold, MIC_HOLDS, d.mic.hold),
      echo: oneOf(mic.echo, MIC_ECHOES, d.mic.echo),
      tone: oneOf(mic.tone, MIC_TONES, d.mic.tone),
    },
  };
}

export function loadPrefs(store: KeyValueStore): UserPrefs {
  return sanitizePrefs(readJson(store, STORAGE_KEYS.prefs));
}

export function savePrefs(store: KeyValueStore, prefs: UserPrefs): void {
  const clean = sanitizePrefs(prefs);
  writeJson(store, STORAGE_KEYS.prefs, clean);
  // Mirrors for the inline boot scripts (applied before first paint).
  if (clean.skin) store.setItem(STORAGE_KEYS.skinMirror, clean.skin);
  else store.removeItem(STORAGE_KEYS.skinMirror);
  if (clean.locale) store.setItem(STORAGE_KEYS.localeMirror, clean.locale);
  else store.removeItem(STORAGE_KEYS.localeMirror);
}

/** Reset everything to defaults (work order §15 "사용자 설정에서 초기화"). */
export function resetPrefs(store: KeyValueStore): UserPrefs {
  store.removeItem(STORAGE_KEYS.prefs);
  store.removeItem(STORAGE_KEYS.skinMirror);
  store.removeItem(STORAGE_KEYS.localeMirror);
  store.removeItem(STORAGE_KEYS.danceTempos);
  store.removeItem(STORAGE_KEYS.danceVideoOffsets);
  return sanitizePrefs(undefined);
}

// ---- Per-video lyric timing offsets (work order §7.2) ---------------------------------------

const MAX_OFFSETS = 300;
export const LYRIC_OFFSET_LIMIT_SEC = 30;

export function loadLyricOffsets(store: KeyValueStore): Record<string, number> {
  const raw = readJson(store, STORAGE_KEYS.lyricOffsets);
  const out: Record<string, number> = {};
  if (!isRecord(raw)) return out;
  for (const [videoId, value] of Object.entries(raw)) {
    if (/^[A-Za-z0-9_-]{6,32}$/.test(videoId) && typeof value === 'number' && Number.isFinite(value)) {
      out[videoId] = clamp(value, -LYRIC_OFFSET_LIMIT_SEC, LYRIC_OFFSET_LIMIT_SEC);
    }
  }
  return out;
}

export function saveLyricOffset(store: KeyValueStore, videoId: string, offsetSec: number): Record<string, number> {
  const all = loadLyricOffsets(store);
  delete all[videoId];
  const rounded = Math.round(clamp(offsetSec, -LYRIC_OFFSET_LIMIT_SEC, LYRIC_OFFSET_LIMIT_SEC) * 10) / 10;
  if (rounded !== 0) all[videoId] = rounded; // re-inserted last = most recent
  const entries = Object.entries(all).slice(-MAX_OFFSETS);
  const next = Object.fromEntries(entries);
  writeJson(store, STORAGE_KEYS.lyricOffsets, next);
  return next;
}

// ---- Per-video tempo of the dance coach (work order §14.3) ------------------------------------

const MAX_TEMPOS = 300;

/** Where the beats of a song are, as the dancer set them: beats per minute and the position of a first beat. */
export interface SavedTempo {
  bpm: number;
  firstBeatSec: number;
}

export function loadDanceTempos(store: KeyValueStore): Record<string, SavedTempo> {
  const raw = readJson(store, STORAGE_KEYS.danceTempos);
  const out: Record<string, SavedTempo> = {};
  if (!isRecord(raw)) return out;
  for (const [videoId, value] of Object.entries(raw)) {
    if (!/^[A-Za-z0-9_-]{6,32}$/.test(videoId) || !isRecord(value)) continue;
    const { bpm, firstBeatSec } = value;
    if (typeof bpm !== 'number' || !(bpm >= 40 && bpm <= 240) || typeof firstBeatSec !== 'number' || !(firstBeatSec >= 0 && firstBeatSec <= 3600)) continue;
    out[videoId] = { bpm, firstBeatSec };
  }
  return out;
}

const MAX_VIDEO_OFFSETS = 300;
const VIDEO_PAIR = /^[A-Za-z0-9_-]{6,32}>[A-Za-z0-9_-]{6,32}$/;
/** Largest shift between a karaoke video and its choreography video, in seconds. */
export const DANCE_VIDEO_OFFSET_MAX = 120;

/**
 * How far the choreography video is ahead of the karaoke video, per pair "karaoke>dance", in
 * seconds (this browser only, D-095).
 */
export function loadDanceVideoOffsets(store: KeyValueStore): Record<string, number> {
  const raw = readJson(store, STORAGE_KEYS.danceVideoOffsets);
  const out: Record<string, number> = {};
  if (!isRecord(raw)) return out;
  for (const [pair, value] of Object.entries(raw)) {
    if (!VIDEO_PAIR.test(pair) || typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > DANCE_VIDEO_OFFSET_MAX) continue;
    out[pair] = value;
  }
  return out;
}

/** Remember the shift of a pair (0 forgets it). The most recent pairs are kept. */
export function saveDanceVideoOffset(store: KeyValueStore, karaokeId: string, danceId: string, offsetSec: number): Record<string, number> {
  const all = loadDanceVideoOffsets(store);
  const pair = `${karaokeId}>${danceId}`;
  delete all[pair];
  const value = Math.round(Math.max(-DANCE_VIDEO_OFFSET_MAX, Math.min(DANCE_VIDEO_OFFSET_MAX, offsetSec)) * 100) / 100;
  if (value !== 0 && VIDEO_PAIR.test(pair)) all[pair] = value;
  const next = Object.fromEntries(Object.entries(all).slice(-MAX_VIDEO_OFFSETS));
  writeJson(store, STORAGE_KEYS.danceVideoOffsets, next);
  return next;
}

/** Remember the tempo of a video (null forgets it). The most recent videos are kept. */
export function saveDanceTempo(store: KeyValueStore, videoId: string, tempo: SavedTempo | null): Record<string, SavedTempo> {
  const all = loadDanceTempos(store);
  delete all[videoId];
  if (tempo) all[videoId] = { bpm: Math.round(tempo.bpm * 10) / 10, firstBeatSec: Math.round(tempo.firstBeatSec * 1000) / 1000 };
  const next = Object.fromEntries(Object.entries(all).slice(-MAX_TEMPOS));
  writeJson(store, STORAGE_KEYS.danceTempos, next);
  return next;
}
