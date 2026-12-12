import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Files that are (or would be) committed: tracked + untracked-but-not-ignored. */
function repositoryFiles(): string[] {
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    return out.split('\n').filter(Boolean);
  } catch {
    // No git (e.g. inside a container build): walk the tree, skipping what .gitignore excludes.
    const skip = new Set(['node_modules', '.git', '.next', 'out', 'dist', 'data', 'coverage', 'test-results', 'playwright-report', 'reports']);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (skip.has(name) || (name.startsWith('.env') && name !== '.env.example')) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else files.push(relative(ROOT, path));
      }
    };
    walk(ROOT);
    return files;
  }
}

const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
  ['database URL with a password', /postgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/]{3,}@(?!localhost|127\.0\.0\.1|db[:/]|postgres[:/]|host[:/])/],
];

describe('M18 no secrets in the repository [F-M18-07]', () => {
  const files = repositoryFiles();

  it('local secret files are ignored by git and not part of the repository', () => {
    const gitignore = readFileSync(join(ROOT, '.gitignore'), 'utf8');
    expect(gitignore).toMatch(/^\.env$/m);
    expect(gitignore).toMatch(/^\.env\.\*$/m);
    expect(files.filter((file) => /(^|\/)\.env(\..+)?$/.test(file) && !file.endsWith('.env.example'))).toEqual([]);
    expect(files.length).toBeGreaterThan(50);
  });

  it('the example configuration contains no real values for secrets', () => {
    const example = readFileSync(join(ROOT, '.env.example'), 'utf8');
    const filled = example
      .split('\n')
      .map((line) => /^([A-Z0-9_]+)=(.*)$/.exec(line.trim()))
      .filter((match): match is RegExpExecArray => !!match && /PASSWORD|SECRET|TOKEN|API_KEY|HASH|DATABASE_URL/.test(match[1]!) && match[2]!.trim() !== '')
      .map((match) => match[1]);
    expect(filled).toEqual([]);
  });

  it('no committed file contains something that looks like a credential', () => {
    const findings: string[] = [];
    for (const file of files) {
      if (/\.(png|jpg|jpeg|gif|webp|ico|woff2?|ttf|otf|mp3|mp4|wasm|gz|br|zip|pdf)$/i.test(file) || file === 'pnpm-lock.yaml') continue;
      let text: string;
      try {
        text = readFileSync(join(ROOT, file), 'utf8');
      } catch {
        continue; // deleted but still listed
      }
      for (const [label, pattern] of SECRET_PATTERNS) {
        if (file.endsWith('repository-secrets.test.ts')) continue; // the patterns themselves
        if (pattern.test(text)) findings.push(`${file}: ${label}`);
      }
    }
    expect(findings).toEqual([]);
  });

  it('the web and admin apps cannot read server secrets: only NEXT_PUBLIC_ values are referenced', () => {
    const offenders: string[] = [];
    for (const file of files) {
      if (!/^apps\/(web|admin)\/src\/.*\.(ts|tsx)$/.test(file)) continue;
      const text = readFileSync(join(ROOT, file), 'utf8');
      for (const match of text.matchAll(/process\.env\.([A-Z0-9_]+)/g)) {
        if (!match[1]!.startsWith('NEXT_PUBLIC_') && match[1] !== 'NODE_ENV') offenders.push(`${file}: ${match[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
