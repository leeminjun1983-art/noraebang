import { expect, test } from '../support/e2e';
import { installFakeYouTube } from '../support/fake-youtube';

/** Download budget of the first screen, measured on the wire (compressed), in bytes. */
const SCRIPT_BUDGET = 260 * 1024;
const PAGE_BUDGET = 40 * 1024;

test.describe('start screen weight [M18]', () => {
  test('the first screen stays within its download budget and is served compressed [F-M18-08]', async ({ browser, server }) => {
    const context = await browser.newContext();
    await installFakeYouTube(context);
    const page = await context.newPage();
    const transferred = { script: 0, stylesheet: 0, document: 0 };
    const uncompressedScripts: string[] = [];
    const scriptUrls: string[] = [];
    const pending: Promise<void>[] = [];
    page.on('requestfinished', (request) => {
      const type = request.resourceType();
      if (type !== 'script' && type !== 'stylesheet' && type !== 'document') return;
      pending.push(
        (async () => {
          const sizes = await request.sizes();
          transferred[type] += sizes.responseBodySize;
          if (type === 'script') {
            scriptUrls.push(request.url());
            const response = await request.response();
            const encoding = await response?.headerValue('content-encoding');
            if (sizes.responseBodySize > 2048 && !encoding) uncompressedScripts.push(request.url());
          }
        })(),
      );
    });
    await page.goto(`${server.url}/en/`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('app-header')).toBeVisible();
    await Promise.all(pending);

    test.info().annotations.push({ type: 'transferred', description: `scripts ${(transferred.script / 1024).toFixed(0)} KB, styles ${(transferred.stylesheet / 1024).toFixed(0)} KB, page ${(transferred.document / 1024).toFixed(0)} KB` });
    expect(scriptUrls.length).toBeGreaterThan(2);
    expect(uncompressedScripts, 'scripts sent without compression').toEqual([]);
    expect(transferred.script, `scripts: ${transferred.script} bytes`).toBeLessThanOrEqual(SCRIPT_BUDGET);
    expect(transferred.document, `page: ${transferred.document} bytes`).toBeLessThanOrEqual(PAGE_BUDGET);

    // Heavy libraries must never be part of the first screen: the validation library is server-side,
    // 3D / pose / dictionary code is loaded only when its feature is opened.
    const forbidden: Array<[string, RegExp]> = [
      ['validation library (zod)', /ZodError|ZodType/],
      ['3D engine (three.js)', /WebGLRenderer/],
      ['pose detection (MediaPipe)', /PoseLandmarker|FilesetResolver/],
      ['Japanese dictionary (kuromoji)', /kuromoji|DynamicDictionaries/],
    ];
    const offenders: string[] = [];
    for (const url of scriptUrls) {
      const body = await (await context.request.get(url)).text();
      for (const [label, pattern] of forbidden) if (pattern.test(body)) offenders.push(`${label} in ${new URL(url).pathname}`);
    }
    expect(offenders).toEqual([]);
    await context.close();
  });
});
