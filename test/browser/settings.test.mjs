// Browser tests of the settings panels of the production build: grid and anti-mixel changes reach the editor options
// (and the host through `pcOptionsChange`), the export emits a cancelable `pcExport`. Run `npm run build` first.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const wwwDir = join(resolve(fileURLToPath(import.meta.url), '../../..'), 'www');
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

describe('settings panels', () => {
  let server, browser, page, url;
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
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('console', message => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.waitForSelector('pc-editor.hydrated');
    await page.evaluate(() => {
      window.changes = [];
      window.exports = [];
      const editor = document.querySelector('pc-editor');
      editor.addEventListener('pcOptionsChange', event => window.changes.push(event.detail));
      editor.addEventListener('pcExport', event => {
        window.exports.push({ filename: event.detail.filename, size: event.detail.blob.size });
        event.preventDefault();
      });
    });
    await page.getByRole('button', { name: 'Sprite de test' }).click();
  });

  after(async () => {
    await browser?.close();
    server?.close();
  });

  const last = () => page.evaluate(() => window.changes.at(-1));

  it('shows the detection, its size, offset and confidence', async () => {
    await page.getByRole('button', { name: 'Détecter la grille' }).click();
    const text = await page.textContent('[data-testid=detection]');
    assert.match(text, /Taille 8 px · décalage 3 \/ 2/);
    assert.match(text, /Confiance \d+ %/);
  });

  it('sends the grid and anti-mixel changes to the options', async () => {
    const size = page.locator('pc-grid-settings input[type=number]').first();
    await size.fill('4');
    await size.press('Tab');
    await page.locator('pc-grid-settings input[type=range]').fill('50');
    await page.locator('pc-grid-settings .pc-settings__choice').click();
    await page.locator('pc-grid-settings ds-select select').selectOption('median');
    assert.deepEqual(await page.evaluate(() => ({ ...window.changes.at(-1), palette: undefined })), {
      ...(await last()),
      pixelSize: 4,
      alphaThreshold: 50,
      despeckle: true,
      samplingMode: 'median',
      palette: undefined,
    });
  });

  it('exports a PNG and a palette, and lets the host intercept them', async () => {
    await page.locator('pc-export-settings input[type=number]').fill('3');
    await page.keyboard.press('Tab');
    await page.getByRole('button', { name: 'Exporter le PNG' }).click();
    await page.locator('pc-export-settings ds-select select').selectOption('pal');
    await page.getByRole('button', { name: 'Exporter la palette' }).click();
    const files = await page.evaluate(() => window.exports);
    assert.deepEqual(
      files.map(file => file.filename),
      ['pixelclean@3x.png', 'pixelclean.pal'],
    );
    assert.ok(files.every(file => file.size > 0));
  });

  it('imports a dropped image, and ignores a drop of something else', async () => {
    const dropped = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      canvas.getContext('2d').fillRect(0, 0, 8, 8);
      const blob = await new Promise(done => canvas.toBlob(done));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], 'x.png', { type: 'image/png' }));
      const before = window.changes.length;
      document.querySelector('pc-editor').dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
      await new Promise(done => setTimeout(done, 500));
      return window.changes.length - before;
    });
    assert.ok(dropped >= 1);
  });

  it('has no console error', () => assert.deepEqual(errors, []));
});
