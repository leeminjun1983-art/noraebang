// Runs the command-line tools of installed packages (next, tsx, tsc, eslint, vitest, playwright)
// with the current Node.js program directly, instead of through the `pnpm` launcher.
//
// Why: on Windows `pnpm` is a `pnpm.cmd` batch file, which Node.js cannot start without a shell —
// `spawnSync('pnpm', …)` fails there before anything runs. Starting `node <tool's script>` works
// the same way on Windows, macOS and Linux and needs no shell (so no quoting problems with paths
// that contain spaces).
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

/**
 * Absolute path of a package's command-line script.
 * @param {string} fromDir  directory whose node_modules has the package (repository root or an app)
 * @param {string} pkg      package name, e.g. "next" or "@playwright/test"
 * @param {string} [bin]    name of the command when the package has several (default: the only one / the package name)
 */
export function packageBin(fromDir, pkg, bin) {
  const require = createRequire(join(resolve(fromDir), 'package.json'));
  let manifestPath;
  try {
    manifestPath = require.resolve(`${pkg}/package.json`);
  } catch {
    // The package does not expose its package.json: find it above its entry file.
    let entry;
    try {
      entry = require.resolve(pkg);
    } catch (error) {
      throw new Error(`The package "${pkg}" is not installed in ${fromDir} — run \`pnpm install\` first. (${error.code ?? error.message})`);
    }
    let dir = dirname(entry);
    for (;;) {
      const candidate = join(dir, 'package.json');
      if (existsSync(candidate) && JSON.parse(readFileSync(candidate, 'utf8')).name === pkg) {
        manifestPath = candidate;
        break;
      }
      const parent = dirname(dir);
      if (parent === dir) throw new Error(`Could not find package.json of "${pkg}" above ${entry}`);
      dir = parent;
    }
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const bins = typeof manifest.bin === 'string' ? { [pkg]: manifest.bin } : (manifest.bin ?? {});
  const names = Object.keys(bins);
  const chosen = bin ?? (names.length === 1 ? names[0] : pkg);
  if (!bins[chosen]) throw new Error(`The package "${pkg}" has no command "${chosen}" (it has: ${names.join(', ') || 'none'})`);
  return resolve(dirname(manifestPath), bins[chosen]);
}

/** Why a child process did not finish normally, in words a person can act on. */
export function describeFailure(result) {
  if (result.error) {
    const code = result.error.code ? `${result.error.code}: ` : '';
    return `could not start — ${code}${result.error.message}`;
  }
  if (result.signal) return `stopped by signal ${result.signal}`;
  return `exit code ${result.status}`;
}
