import { describe, expect, it } from 'vitest';
import { DANCE_VIDEO_CANDIDATES, danceVideoQuery, pickDanceVideos } from './dance-videos';
import type { RawVideo } from './types';

const video = (videoId: string, title: string, extra: Partial<RawVideo> = {}): RawVideo => ({
  videoId,
  title,
  channelId: 'UCx',
  channelTitle: 'Channel',
  durationSec: 210,
  embeddable: true,
  blockedIn: null,
  allowedIn: null,
  viewCount: 1000,
  live: false,
  ...extra,
});

const song = { songTitle: 'Starlit Steps', artist: 'Neon Comet', durationSec: 208 };
const context = { karaokeVideoId: 'karaoke0001', excluded: () => false };

describe('choreography video candidates [F-M12-14]', () => {
  it('asks for the dance practice video of the song by its singer and name', () => {
    expect(danceVideoQuery(song)).toBe('Neon Comet Starlit Steps dance practice 안무');
    expect(danceVideoQuery({ songTitle: '소원을 말해봐', artist: '소녀시대' })).toBe(
      '소녀시대 소원을 말해봐 dance practice 안무',
    );
    expect(danceVideoQuery({ songTitle: '', artist: 'Neon Comet' })).toBeNull();
    expect(danceVideoQuery({ songTitle: 'a', artist: '' })).toBeNull();
  });

  it('finds the song name as whole words, and a short name only with its singer', () => {
    const short = { songTitle: 'ON', artist: 'Seven Stars', durationSec: 240 };
    const picked = pickDanceVideos(
      [
        video('other000001', 'Other Band - Another Song Dance Practice'),
        video('other000002', 'Someone - ON Dance Practice'),
        video('dancecover1', 'Seven Stars - ON dance cover'),
        video('right000001', 'Seven Stars - ON Dance Practice'),
        video('right000002', "'ON' Dance Practice", { channelTitle: 'Seven Stars Official' }),
      ],
      short,
      context,
    );
    expect(picked.map((v) => v.videoId)).toEqual(['right000001', 'right000002']);
  });

  it('keeps dance videos of this song in the provider order, at most three', () => {
    const picked = pickDanceVideos(
      [
        video('karaoke0001', 'Starlit Steps (Karaoke Version)'),
        video('dance000001', 'Neon Comet - Starlit Steps Dance Practice'),
        video('mv000000001', 'Neon Comet - Starlit Steps (Official Video)'),
        video('dance000002', '[안무 연습] 네온 코멧 Starlit Steps'),
        video('dance000003', 'Starlit Steps choreography video'),
        video('dance000004', 'STARLIT STEPS dance ver.'),
      ],
      song,
      context,
    );
    expect(picked.map((v) => v.videoId)).toEqual(['dance000001', 'dance000002', 'dance000003']);
    expect(picked).toHaveLength(DANCE_VIDEO_CANDIDATES);
  });

  it('leaves out tutorials, covers, slow or mirrored lessons, shorts, medleys and other songs', () => {
    const picked = pickDanceVideos(
      [
        video('tutorial001', 'Starlit Steps Dance Tutorial (Slow Mirrored)'),
        video('cover000001', 'Starlit Steps cover dance by Team X'),
        video('random00001', 'K-pop random play dance: Starlit Steps and more'),
        video('short000001', 'Starlit Steps dance practice', { durationSec: 40 }),
        video('medley00001', 'Neon Comet dance practice', { durationSec: 1200 }),
        video('other000001', 'Moonlit Road dance practice'),
      ],
      song,
      context,
    );
    expect(picked).toEqual([]);
  });

  it('never offers a video this app may not play: not embeddable, live, excluded or refused by players', () => {
    const picked = pickDanceVideos(
      [
        video('noembed0001', 'Starlit Steps Dance Practice', { embeddable: false }),
        video('livenow0001', 'Starlit Steps Dance Practice', { live: true }),
        video('regioned001', 'Starlit Steps Dance Practice'),
        video('refused0001', 'Starlit Steps Dance Practice'),
        video('playable001', 'Starlit Steps Dance Practice'),
      ],
      song,
      {
        karaokeVideoId: 'karaoke0001',
        excluded: (v) => v.videoId === 'regioned001',
        playback: (v) => (v.videoId === 'refused0001' ? 'blocked' : null),
      },
    );
    expect(picked.map((v) => v.videoId)).toEqual(['playable001']);
  });
});
