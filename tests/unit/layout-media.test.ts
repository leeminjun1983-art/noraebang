// The screen-size switches of the web app live in one list (apps/web/src/shell/layout-media.json).
// Stylesheets name them (`@media (--gk-phone)`), code reads them through shell/layout.ts, and
// Tailwind's md:/xl: are the same switches. These tests keep a second, slightly different number
// from creeping back in (a 767px in code next to 767.98px in CSS was found in the screen review).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WEB = join(ROOT, 'apps/web');
const require = createRequire(import.meta.url);
const media = JSON.parse(readFileSync(join(WEB, 'src/shell/layout-media.json'), 'utf8')) as Record<string, string>;
const names = Object.keys(media).filter((name) => !name.startsWith('$'));
const plugin = require(join(WEB, 'postcss-layout-media.cjs')) as { expand: (params: string, media: Record<string, string>, fail: (message: string) => Error) => string };

function filesUnder(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path, pattern);
    return pattern.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const stylesheets = filesUnder(join(WEB, 'src'), /\.css$/).map((path) => ({ path: relative(ROOT, path), text: readFileSync(path, 'utf8') }));
const scripts = filesUnder(join(WEB, 'src'), /\.tsx?$/).map((path) => ({ path: relative(ROOT, path), text: readFileSync(path, 'utf8') }));
/** A size in a media condition: (max-width: 767px), (min-height: 560px), (width >= 40rem) … */
const SIZE_CONDITION = /\((?:min-|max-)?(?:width|height)\s*[:<>=]/;

describe('M16 one list of screen-size switches [F-M16-06]', () => {
  it('every stylesheet of the web app uses the named switches instead of its own sizes', () => {
    const own: string[] = [];
    const unknown: string[] = [];
    for (const { path, text } of stylesheets) {
      for (const [, params] of text.matchAll(/@media\s+([^{]+)\{/g)) {
        if (SIZE_CONDITION.test(params!)) own.push(`${path}: @media ${params!.trim()}`);
        for (const [, name] of params!.matchAll(/\(--gk-([a-z0-9-]+)\)/g)) if (!names.includes(name!)) unknown.push(`${path}: --gk-${name}`);
      }
    }
    expect(own, own.join('\n')).toEqual([]);
    expect(unknown, unknown.join('\n')).toEqual([]);
    expect(stylesheets.some(({ text }) => text.includes('(--gk-phone)'))).toBe(true);
  });

  it('every name in the list is used somewhere, so the list says what the app really does', () => {
    const everything = [...stylesheets, ...scripts].map(({ text }) => text).join('\n');
    const unused = names.filter((name) => !everything.includes(`(--gk-${name})`) && !everything.includes(`matchesLayout('${name}')`));
    expect(unused).toEqual([]);
  });

  it('code asks for screen sizes through shell/layout.ts only, and class names hold no size conditions of their own', () => {
    const own = scripts.filter(({ path, text }) => !path.endsWith('shell/layout.ts') && /matchMedia\(/.test(text) && !/matchMedia\(\s*['"`]\(prefers-/.test(text)).map(({ path }) => path);
    expect(own).toEqual([]);
    // Tailwind arbitrary media variants such as [@media(min-height:520px)]:sticky.
    const variants = scripts.flatMap(({ path, text }) => [...text.matchAll(/\[@media\(([^\]]*)\]/g)].filter(([, params]) => /(?:width|height)/.test(params!)).map(([match]) => `${path}: ${match}`));
    expect(variants, variants.join('\n')).toEqual([]);
  });

  it('the build is set up to expand the names first, with this list', async () => {
    const config = (await import(join(WEB, 'postcss.config.mjs'))) as { default: { plugins: Array<[unknown, { media?: unknown }] | string> } };
    const [first] = config.default.plugins;
    expect(Array.isArray(first)).toBe(true);
    const factory = (first as [(options: unknown) => { postcssPlugin: string }, unknown])[0];
    expect(factory({ media }).postcssPlugin).toBe('gk-layout-media');
    expect((first as [unknown, { media?: unknown }])[1].media).toEqual(media);
  });

  it('the build turns the names into the conditions of the list and refuses an unknown name', () => {
    const fail = (message: string) => new Error(message);
    expect(plugin.expand('(--gk-phone) and (--gk-pin-height)', media, fail)).toBe('(max-width: 767.98px) and (min-height: 520px)');
    expect(plugin.expand('(prefers-reduced-motion: reduce)', media, fail)).toBe('(prefers-reduced-motion: reduce)');
    expect(() => plugin.expand('(--gk-phonee)', media, fail)).toThrow(/Unknown layout media/);
  });

  it("Tailwind's md: and xl: switch at the same widths as tablet-up and wide, and phone ends just below", async () => {
    const config = require(join(WEB, 'tailwind.config.cjs')) as { theme?: { screens?: unknown; extend?: { screens?: Record<string, string> } } };
    // The default screens are used (only `xs` is added), so md = 768px and xl = 1280px.
    expect(config.theme?.screens).toBeUndefined();
    expect(Object.keys(config.theme?.extend?.screens ?? {})).toEqual(['xs']);
    const defaults = (require(require.resolve('tailwindcss/defaultTheme', { paths: [WEB] })) as { screens: Record<string, string> }).screens;
    expect(media['tablet-up']).toBe(`(min-width: ${defaults.md})`);
    expect(media.wide).toBe(`(min-width: ${defaults.xl})`);
    expect(media.phone).toBe(`(max-width: ${Number.parseFloat(defaults.md!) - 0.02}px)`);
    expect(media.tablet).toBe(`(min-width: ${defaults.md}) and (max-width: ${Number.parseFloat(defaults.xl!) - 0.02}px)`);
  });
});
