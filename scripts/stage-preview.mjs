// Pictures and films of a dance stage, without the app.
//   node scripts/stage-preview.mjs --stage street --tier high --size 1280x720 --at 2,5.5 --out /tmp/street
//   … --without floor,air,picture,materials   leave effects out        --stage classic   the plain view
//   … --film 0-8 --fps 30                      an mp4 instead of pictures (slow: no graphics chip here)
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: v } = parseArgs({
  options: {
    stage: { type: 'string', default: 'street' }, tier: { type: 'string', default: 'high' }, size: { type: 'string', default: '1280x720' },
    ratio: { type: 'string', default: '1' }, at: { type: 'string', default: '2' }, film: { type: 'string' }, fps: { type: 'string', default: '30' },
    without: { type: 'string', default: '' }, character: { type: 'string', default: 'haru' }, crew: { type: 'string', default: '1' }, mood: { type: 'string', default: 'stage' }, calm: { type: 'boolean', default: false }, out: { type: 'string', default: '/tmp/stage' },
  },
});
const [width, height] = v.size.split('x').map(Number);
const bundle = await build({
  entryPoints: [resolve(root, 'scripts/stage-preview/page.ts')], bundle: true, format: 'esm', write: false, logLevel: 'error',
  alias: { '@gk/dance-characters': resolve(root, 'packages/dance-characters/src/index.ts'), '@gk/dance-coach': resolve(root, 'packages/dance-coach/src/index.ts') },
});
const server = createServer((request, response) => {
  const model = /^\/models\/([a-z]+)\.glb$/.exec(request.url ?? '');
  if (model) return response.end(readFileSync(resolve(root, `apps/web/public/dance/models/${model[1]}.glb`)));
  if (request.url === '/page.js') return response.setHeader('content-type', 'text/javascript').end(bundle.outputFiles[0].contents);
  response.setHeader('content-type', 'text/html').end('<!doctype html><meta charset="utf-8"><body><script type="module" src="/page.js"></script>');
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM ?? '/opt/pw-browsers/chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failed = false;
try {
  const page = await browser.newPage();
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && !/GPU stall|favicon/.test(message.text() + message.location().url) && console.log(`[page] ${message.text()}`));
  page.on('pageerror', (error) => { failed = true; console.log(`[page] ${error.message}`); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction('window.preview');
  const tier = await page.evaluate(async (setup) => { window.shown = await window.preview.start(setup); return window.shown.tier; }, {
    stage: v.stage, tier: v.tier, without: v.without.split(',').filter(Boolean), character: v.character, width, height, ratio: Number(v.ratio), calm: v.calm, mood: v.mood, crew: Number(v.crew),
  });
  if (v.stage !== 'classic' && tier !== v.tier) { failed = true; console.log(`the stage was not shown (${tier})`); }
  const shot = async (time, type) => Buffer.from((await page.evaluate(([t, kind]) => window.shown.at(t, kind), [time, type])).split(',')[1], 'base64');
  mkdirSync(dirname(resolve(v.out)), { recursive: true });
  if (v.film) {
    const [from, to] = v.film.split('-').map(Number);
    const film = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', v.fps, '-i', '-', '-vf', 'crop=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${v.out}.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] });
    const ended = new Promise((done) => film.on('close', done));
    for (let i = 0; i < Math.round((to - from) * Number(v.fps)); i++) film.stdin.write(await shot(from + i / Number(v.fps), 'image/jpeg'));
    film.stdin.end();
    if (await ended) failed = true;
    console.log(`${v.out}.mp4`);
  } else {
    for (const time of v.at.split(',').map(Number)) {
      const name = `${v.out}-${v.stage}-${v.tier}-${time}.png`;
      writeFileSync(name, await shot(time, 'image/png'));
      console.log(name);
    }
  }
} finally {
  await browser.close();
  server.close();
}
process.exitCode = failed ? 1 : 0;
