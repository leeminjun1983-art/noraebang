// Bundles the server (and the workspace packages it uses) into dist/index.js.
// Third-party packages stay external and are loaded from node_modules at runtime.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { sourceFingerprint } from '../../scripts/lib/fingerprint.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const rootPkg = JSON.parse(readFileSync(resolve(here, '../../package.json'), 'utf8'));

function gitSha() {
  if (process.env.GIT_SHA) return process.env.GIT_SHA;
  try {
    return execSync('git rev-parse --short HEAD', { cwd: here, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
}

/** Bundle only our own workspace packages (@gk/*); everything else is resolved at runtime. */
const externalizeDependencies = {
  name: 'externalize-dependencies',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith('@gk/')) return undefined;
      if (args.kind === 'entry-point') return undefined;
      return { path: args.path, external: true };
    });
  },
};

await build({
  entryPoints: [resolve(here, 'src/index.ts')],
  outfile: resolve(here, 'dist/index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
  plugins: [externalizeDependencies],
  define: {
    __APP_VERSION__: JSON.stringify(rootPkg.version),
    __GIT_SHA__: JSON.stringify(gitSha()),
    __BUILD_TIME__: JSON.stringify(process.env.BUILD_TIME || new Date().toISOString()),
    // Lets the dashboard tell whether the stored QA report was made for exactly this code.
    __SOURCE_FINGERPRINT__: JSON.stringify(process.env.SOURCE_FINGERPRINT || sourceFingerprint(resolve(here, '../..')).fingerprint),
  },
});
