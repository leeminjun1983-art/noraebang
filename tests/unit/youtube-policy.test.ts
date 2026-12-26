import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildPlayerVars, YOUTUBE_IFRAME_API_URL } from '../../packages/youtube-player/src/index';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Product source files (apps and packages), without tests and test doubles. */
function productSources(): string[] {
  const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'apps', 'packages'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return out
    .split('\n')
    // The QA registry only *describes* these rules in words ("no region bypass").
    .filter((file) => /\.(ts|tsx|js|mjs|cjs|css|html)$/.test(file) && !/\.test\.tsx?$/.test(file) && file !== 'packages/quality-check/src/registry.ts');
}

/**
 * Things the product must never do with YouTube content (work order §5.2, YouTube API terms):
 * extract or download media, block ads, get around regional restrictions, or hide / cover the
 * required parts of the player.
 */
const FORBIDDEN: Array<[string, RegExp]> = [
  ['media download / extraction library', /\b(ytdl|ytdl-core|youtube-dl|yt-dlp|youtube-dl-exec|play-dl|pytube|invidious|piped)\b/i],
  ['direct media stream URL', /googlevideo\.com|\/videoplayback\b|get_video_info|youtubei\/v1\/player/i],
  ['ad blocking', /\b(adblock|ad-block|ad_block|skipAd|skip-ad|ytp-ad|removeAds?)\b/i],
  ['region bypass', /\b(geo[-_ ]?bypass|bypass[-_ ]?region|region[-_ ]?bypass|x-forwarded-for['"]?\s*[:=]\s*['"]\d)/i],
  ['player chrome hidden', /controls\s*:\s*0\b|\.ytp-[a-z-]+\s*\{[^}]*display\s*:\s*none|modestbranding/i],
  ['unofficial player endpoint', /youtube\.com\/(get_video|api\/timedtext|watch_popup)|youtubepp|ssyoutube/i],
];

describe('M03 YouTube policy: no extraction, download, ad blocking or region bypass [F-M03-07]', () => {
  const files = productSources();

  it('scans the product source', () => {
    expect(files.length).toBeGreaterThan(80);
    expect(files.some((file) => file.startsWith('packages/youtube-player/src/'))).toBe(true);
  });

  it('contains no code or dependency that extracts, downloads or re-processes YouTube media', () => {
    const hits: string[] = [];
    for (const file of files) {
      const content = readFileSync(join(ROOT, file), 'utf8');
      for (const [label, pattern] of FORBIDDEN) {
        const match = pattern.exec(content);
        if (match) hits.push(`${file}: ${label} (${match[0]})`);
      }
    }
    expect(hits).toEqual([]);

    const manifests = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '*package.json'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    const banned = /^(ytdl.*|youtube-dl.*|yt-dlp.*|play-dl|@distube\/ytdl-core|youtubei\.js|fluent-ffmpeg|ffmpeg-static|puppeteer-extra-plugin-adblocker)$/;
    const found: string[] = [];
    for (const manifest of manifests) {
      const json = JSON.parse(readFileSync(join(ROOT, manifest), 'utf8')) as Record<string, Record<string, string> | undefined>;
      for (const group of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        for (const name of Object.keys(json[group] ?? {})) if (banned.test(name)) found.push(`${manifest}: ${name}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('plays only through the official IFrame Player API with its native controls', () => {
    expect(YOUTUBE_IFRAME_API_URL).toBe('https://www.youtube.com/iframe_api');
    expect(buildPlayerVars({ origin: 'https://sing.example' })).toMatchObject({ controls: 1, enablejsapi: 1 });
    // The only places that talk to YouTube: the player loader and the Data API search provider.
    const youtubeHosts = /https:\/\/[a-z0-9.-]*(youtube|ytimg|googleapis)[a-z0-9.-]*\.[a-z]+[^\s'"`)]*/gi;
    const allowed = [
      /^https:\/\/www\.youtube\.com\/iframe_api$/,
      /^https:\/\/www\.youtube\.com\/watch\?v=/,
      // A plain link the operator opens in a new tab to look at a channel on YouTube itself.
      /^https:\/\/www\.youtube\.com\/channel\//,
      // The same for a search: opened in a new tab by the operator, never read by the service (D-183).
      /^https:\/\/www\.youtube\.com\/results\?search_query=/,
      /^https:\/\/www\.youtube\.com\/oembed/,
      // The link to YouTube's Terms of Service in the settings (required of API clients).
      /^https:\/\/www\.youtube\.com\/t\/terms$/,
      /^https:\/\/(www\.youtube\.com|www\.youtube-nocookie\.com|s\.ytimg\.com)$/,
      /^https:\/\/i\.ytimg\.com\/vi\//,
      /^https:\/\/www\.googleapis\.com\/youtube\/v3$/,
      /^https:\/\/storage\.googleapis\.com/,
      /^https:\/\/developers\.google\.com\/youtube\//,
    ];
    const unexpected: string[] = [];
    for (const file of files) {
      const content = readFileSync(join(ROOT, file), 'utf8');
      for (const url of content.match(youtubeHosts) ?? []) {
        const clean = url.replace(/[.,;]+$/, '');
        if (!allowed.some((pattern) => pattern.test(clean))) unexpected.push(`${file}: ${clean}`);
      }
    }
    expect(unexpected).toEqual([]);
  });

  it('never lets page styles cover or disable the player element', () => {
    const offenders: string[] = [];
    for (const file of files.filter((name) => /\.(tsx|css)$/.test(name))) {
      const content = readFileSync(join(ROOT, file), 'utf8');
      // The player host element must not be made unclickable or invisible.
      if (/data-player-host[^>]*(pointer-events-none|opacity-0|invisible|hidden)/.test(content)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
