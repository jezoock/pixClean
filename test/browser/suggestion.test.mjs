// Browser test of the multi-pass suggestion: when the grid detection has a low confidence (image that is probably not
// pixel art), the panel offers the multi-pass mode with a button, which switches `grid.recompute` and shows its settings.
// The suggestion is not shown once the multi-pass mode is on. Run `npm run build` first.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const wwwDir = join(resolve(fileURLToPath(import.meta.url), '../../..'), 'www');
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

const TEXTS = {
  fr: { locale: 'fr-FR', detect: 'Détecter la grille', low: /Image probablement pas en pixel art/, button: 'Essayer le mode multi-passes' },
  en: { locale: 'en-US', detect: 'Detect the grid', low: /Probably not pixel art/, button: 'Try multi-pass mode' },
};

describe('multi-pass suggestion', () => {
  let server, browser, url;
  const errors = [];

  before(async () => {
    server = createServer(async (request, response) => {
      const path = new URL(request.url, 'http://localhost').pathname;
      try {
        const file = join(wwwDir, path.endsWith('/') ? `${path}index.html` : path);
        const body = await readFile(file);
        response.writeHead(200, { 'content-type': MIME_TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
      } catch {
        response.writeHead(404).end();
      }
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
  });

  after(async () => {
    await browser?.close();
    server?.close();
    assert.deepEqual(errors, []);
  });

  for (const [lang, t] of Object.entries(TEXTS)) {
    it(`${lang}: offers the multi-pass mode on a low-confidence detection, once`, async () => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: t.locale });
      page.on('console', message => message.type() === 'error' && errors.push(message.text()));
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(url);
      await page.waitForSelector('pc-editor.hydrated');
      // Pseudo-random noise: no grid at all, so a low confidence.
      await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const context = canvas.getContext('2d');
        const data = context.createImageData(64, 64);
        let seed = 7;
        for (let i = 0; i < data.data.length; i += 4) {
          seed = (seed * 1103515245 + 12345) & 0x7fffffff;
          data.data[i] = seed & 255;
          data.data[i + 1] = (seed >> 8) & 255;
          data.data[i + 2] = (seed >> 16) & 255;
          data.data[i + 3] = 255;
        }
        context.putImageData(data, 0, 0);
        await document.querySelector('pc-editor').setImage(canvas);
      });
      const suggestion = page.locator('[data-testid=multipass-suggestion]');
      await page.getByRole('button', { name: t.detect }).click();
      await suggestion.waitFor();
      assert.match(await page.textContent('[data-testid=detection]'), t.low);
      assert.equal(await page.evaluate(() => document.querySelector('pc-grid-settings').options.grid.recompute), 'uniform');
      assert.equal(await page.locator('[data-testid=multipass]').count(), 0);

      await suggestion.getByRole('button', { name: t.button }).click();
      await page.locator('[data-testid=multipass]').waitFor();
      assert.equal(await page.evaluate(() => document.querySelector('pc-grid-settings').options.grid.recompute), 'multipass');
      assert.equal(await suggestion.count(), 0, 'no suggestion once the multi-pass mode is on');
      await page.close();
    });
  }
});
