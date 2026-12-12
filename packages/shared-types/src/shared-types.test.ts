import { describe, expect, it } from 'vitest';
import {
  AppError,
  appErrorFromJSON,
  formatDuration,
  isCountryCode,
  isVideoId,
  normalizeText,
  parseYouTubeVideoId,
  scrubSecrets,
  squashText,
  toAppError,
  videoThumbnailUrl,
} from './index';
import { CountryCodeSchema, LanguageTagSchema, VideoIdSchema, VideoSchema } from './schemas';

describe('shared-types / video', () => {
  it('parses video ids from common YouTube link shapes', () => {
    const id = 'dQw4w9WgXcQ';
    for (const input of [
      id,
      `https://www.youtube.com/watch?v=${id}`,
      `https://youtube.com/watch?v=${id}&t=42s`,
      `https://m.youtube.com/watch?feature=share&v=${id}`,
      `https://youtu.be/${id}?si=abc`,
      `youtu.be/${id}`,
      `https://www.youtube.com/embed/${id}`,
      `https://www.youtube.com/shorts/${id}`,
      `https://music.youtube.com/watch?v=${id}`,
      `https://www.youtube.com/live/${id}?feature=share`,
    ]) {
      expect(parseYouTubeVideoId(input), input).toBe(id);
    }
  });

  it('rejects non-YouTube links and malformed ids', () => {
    for (const input of ['', 'hello world', 'https://example.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/short', 'https://www.youtube.com/watch?v=bad']) {
      expect(parseYouTubeVideoId(input), input).toBeNull();
    }
  });

  it('derives thumbnails from the id only', () => {
    expect(videoThumbnailUrl('abc_DEF-123')).toBe('https://i.ytimg.com/vi/abc_DEF-123/mqdefault.jpg');
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(null)).toBe('');
  });

  it('applies defaults and rejects invalid videos', () => {
    const v = VideoSchema.parse({ videoId: 'TESTVIDEO01', title: ' Song ' });
    expect(v).toMatchObject({ title: 'Song', kind: 'other', trusted: false, durationSec: null });
    expect(VideoSchema.safeParse({ videoId: 'bad id', title: 'x' }).success).toBe(false);
    expect(VideoSchema.safeParse({ videoId: 'TESTVIDEO01', title: '' }).success).toBe(false);
  });
});

describe('shared-types / text + errors', () => {
  it('normalizes text across scripts', () => {
    expect(normalizeText('  IU（아이유） - 좋은 날!! ')).toBe('iu 아이유 좋은 날');
    expect(squashText('좋은 날')).toBe(squashText('좋은날'));
    expect(normalizeText('ＡＢＣ　カラオケ')).toBe('abc カラオケ');
  });

  it('round-trips AppError through JSON', () => {
    const e = new AppError('SEARCH_QUOTA_EXCEEDED', 'quota', { module: 'M02', status: 429, retryable: true });
    const back = appErrorFromJSON(JSON.parse(JSON.stringify(e)));
    expect(back).toMatchObject({ code: 'SEARCH_QUOTA_EXCEEDED', status: 429, retryable: true, module: 'M02' });
    expect(appErrorFromJSON('nope').code).toBe('INTERNAL_ERROR');
    expect(toAppError(new Error('boom')).message).toBe('boom');
    expect(toAppError(e)).toBe(e);
  });
});

describe('shared-types / scrubSecrets [F-M18-01]', () => {
  it('redacts token-like parameters wherever they appear', () => {
    expect(scrubSecrets('failed token=abc123SECRET here')).toBe('failed token=[redacted] here');
    expect(scrubSecrets('GET /j/?t=Zx81kQpLm20 HTTP')).toBe('GET /j/?t=[redacted] HTTP');
    expect(scrubSecrets('url https://x.test/en/remote/#k=AAAA1111BBBB2222&x=1')).not.toContain('AAAA1111BBBB2222');
    expect(scrubSecrets('password: hunter2hunter2')).toBe('password: [redacted]');
    expect(scrubSecrets('Authorization: Bearer')).toBe('Authorization: [redacted]');
  });

  it('redacts long opaque identifiers but keeps ordinary text and short ids', () => {
    const token = 'k3J9sLq0PzX81mNa72Bv5Q';
    expect(scrubSecrets(`room ${token} closed`)).toBe('room [redacted] closed');
    expect(scrubSecrets(`${token}`)).toBe('[redacted]');
    expect(scrubSecrets('at chunk 2k4lbr3g4j3xr.js:1:2345 video dQw4w9WgXcQ')).toBe('at chunk 2k4lbr3g4j3xr.js:1:2345 video dQw4w9WgXcQ');
    expect(scrubSecrets('installGlobalErrorReporting is not a function')).toBe('installGlobalErrorReporting is not a function');
    expect(scrubSecrets('노래를 찾을 수 없습니다')).toBe('노래를 찾을 수 없습니다');
  });
});

describe('shared-types / plain guards match the server schemas', () => {
  it('video ids', () => {
    for (const value of ['dQw4w9WgXcQ', 'TESTVIDEO01', 'abc', 'bad id', '', 'x'.repeat(33), 42, null]) {
      expect(isVideoId(value), String(value)).toBe(VideoIdSchema.safeParse(value).success);
    }
  });

  it('country codes and language tags', () => {
    for (const value of ['KR', 'kr', 'KOR', '', 7]) expect(isCountryCode(value), String(value)).toBe(CountryCodeSchema.safeParse(value).success);
    expect(LanguageTagSchema.safeParse('zh-TW').success).toBe(true);
    expect(LanguageTagSchema.safeParse('not a tag').success).toBe(false);
  });
});
