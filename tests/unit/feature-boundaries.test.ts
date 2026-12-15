// Feature folders of the web app (apps/web/src/features/<feature>) do not reach into each other.
// Parts that several features use live in components/ (song card, ad slot) or lib/ (helpers),
// and shared data in state/. Only the screens that put features together (the start screen, the
// TV, car mode and the room / remote screens) import from other feature folders.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FEATURES = join(ROOT, 'apps/web/src/features');
/** Screens: they are made of features. */
const SCREENS = ['stage', 'tv', 'car', 'room'];

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The feature folders a file imports from: `from '…'`, `import '…'` and `import('…')`, any quotes, by alias or by relative path. */
function featureImports(text: string, file: string): string[] {
  const targets: string[] = [];
  for (const [, specifier] of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)) {
    let path = specifier!;
    if (path.startsWith('@/')) path = join(ROOT, 'apps/web/src', path.slice(2));
    else if (path.startsWith('.')) path = resolve(dirname(file), path);
    else continue;
    const inside = relative(FEATURES, path);
    if (!inside.startsWith('..')) targets.push(inside.split(/[\\/]/)[0]!);
  }
  return targets;
}

describe('M16 web app structure [F-M16-01]', () => {
  it('a feature that is not a screen imports no other feature folder', () => {
    const features = readdirSync(FEATURES).filter((name) => statSync(join(FEATURES, name)).isDirectory());
    expect(features).toEqual(expect.arrayContaining(SCREENS));
    const crossings: string[] = [];
    for (const feature of features.filter((name) => !SCREENS.includes(name))) {
      for (const file of filesUnder(join(FEATURES, feature))) {
        const text = readFileSync(file, 'utf8');
        for (const target of featureImports(text, file)) {
          if (target !== feature) crossings.push(`${relative(ROOT, file)} → features/${target}`);
        }
      }
    }
    expect(crossings, crossings.join('\n')).toEqual([]);
  });

  it('shared parts (components, lib, state, shell) import no feature folder', () => {
    const crossings: string[] = [];
    for (const folder of ['components', 'lib', 'state', 'shell']) {
      for (const file of filesUnder(join(ROOT, 'apps/web/src', folder))) {
        for (const target of featureImports(readFileSync(file, 'utf8'), file)) crossings.push(`${relative(ROOT, file)} → features/${target}`);
      }
    }
    expect(crossings, crossings.join('\n')).toEqual([]);
  });
});
