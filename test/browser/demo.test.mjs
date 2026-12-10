// Browser test of the standalone demo (demo/index.html), built by Vite from the custom elements of the package
// (run `npm run build` first): the demo remembers the settings and the user presets across a reload (`persist`), and its
// language switch drives the editor. The other browser tests run against the dev page (www/), which has its own markup.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
const SPRITE = join(root, 'test/fixtures/e2e/sprite-uniform.png');
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

describe('standalone demo', () => {
  let outDir, server, browser, url;
  const errors = [];

  before(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'pixelclean-demo-'));
    await build({ configFile: join(root, 'demo/vite.config.mjs'), logLevel: 'error', build: { outDir, emptyOutDir: true } });
    server = createServer(async (request, response) => {
      const path = new URL(request.url, 'http://localhost').pathname;
      try {
        const file = join(outDir, path.endsWith('/') ? `${path}index.html` : path);
        response.writeHead(200, { 'content-type': MIME_TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
      } catch {
        response.writeHead(404).end();
      }
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${server.address().port}/index.html`;
    browser = await chromium.launch();
  });

  after(async () => {
    await browser?.close();
    server?.close();
    if (outDir) await rm(outDir, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });

  it('remembers the settings and the user presets across a reload', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
    const page = await context.newPage();
    page.on('console', message => ['error', 'warning'].includes(message.type()) && errors.push(message.text()));
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.waitForSelector('pc-editor.hydrated');
    await page.waitForSelector('pc-grid-settings.hydrated');
    // The settings are disabled until an image is open: import one, as a user does.
    await page.setInputFiles('input.pc-editor__file', SPRITE);
    await page.evaluate(() => document.querySelector('pc-editor').getResult());

    await page.getByLabel('Grid recompute', { exact: true }).selectOption('multipass');
    await page.locator('[data-action=preset-save]').click();
    const dialog = page.locator('ds-modal[data-dialog="preset-save"]');
    await dialog.waitFor();
    await dialog.locator('input').fill('Demo preset');
    await page.keyboard.press('Enter');
    await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('pixelclean:settings') ?? 'null')?.data?.grid?.recompute === 'multipass');
    await page.waitForFunction(() => (JSON.parse(localStorage.getItem('pixelclean:presets') ?? 'null')?.data ?? []).length === 1);

    await page.reload();
    await page.waitForSelector('pc-editor.hydrated');
    await page.waitForFunction(() => document.querySelector('pc-grid-settings')?.options?.grid?.recompute === 'multipass');
    const entries = await page.locator('pc-grid-settings [data-select=preset] option').allTextContents();
    assert.ok(
      entries.some(text => text.includes('Demo preset')),
      entries.join(' | '),
    );
    await context.close();
  });

  it('follows the language switch of the demo page', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${url}?locale=fr`);
    await page.waitForSelector('pc-editor.hydrated');
    assert.equal(await page.locator('pc-editor').getAttribute('lang'), 'fr');
    assert.match(await page.locator('pc-editor .pc-editor__header').textContent(), /Importer/);
    assert.match(await page.locator('[data-demo=host-link]').textContent(), /Démo d’intégration/);
    await page.locator('[data-demo=locale]').selectOption('en');
    await page.waitForFunction(() => document.querySelector('pc-editor')?.getAttribute('lang') === 'en');
    assert.match(await page.locator('pc-editor .pc-editor__header').textContent(), /Import/);
    // The words of the page follow the language too.
    assert.match(await page.locator('[data-demo=host-link]').textContent(), /Integration demo/);
    assert.match(await page.title(), /standalone demo/);
    await context.close();
  });
});
