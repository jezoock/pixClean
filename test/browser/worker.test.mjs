// Browser tests of the engine worker: a real worker returns a result, from the production build served as is (the
// self-contained dist/pixelclean/index.esm.js) and from a Vite host. Run `npm run build` first, then `npm run test:browser`.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
const hostDir = join(root, 'test/browser/fixtures/vite-worker-host');
const hostOutDir = join(root, 'test-results/vite-worker-host');
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };

async function serve(dir, pages = {}) {
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname)).replace(/^(\.\.[/\\])+/, '');
    if (pages[path]) return response.writeHead(200, { 'content-type': 'text/html' }).end(pages[path]);
    try {
      const file = join(dir, path.endsWith('/') ? `${path}index.html` : path);
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': MIME_TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

function track(page) {
  const errors = [];
  page.on('console', message => message.type() === 'error' && errors.push(`console: ${message.text()}`));
  page.on('pageerror', error => errors.push(`page error: ${error.message}`));
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()}`));
  page.on('response', response => response.status() >= 400 && errors.push(`HTTP ${response.status()}: ${response.url()}`));
  return errors;
}

let browser;
before(async () => {
  assert.ok(existsSync(join(root, 'dist/worker/engine.worker.js')), 'dist/worker/ is missing: run `npm run build` first');
  browser = await chromium.launch();
});
after(() => browser?.close());
let server;
afterEach(() => server?.close());

describe('the engine worker', () => {
  it('returns a result from a real worker, in the build served as is (default worker URL)', async () => {
    let url;
    ({ server, url } = await serve(root, {
      '/worker-page.html': `<!doctype html><script type="module">
        import { createEngineClient } from '/dist/pixelclean/index.esm.js';
        const client = createEngineClient();
        const data = new Uint8ClampedArray(8 * 8 * 4).fill(255);
        const result = await client.process({ width: 8, height: 8, data }, { maxColors: 2 });
        window.outcome = { mode: client.mode, width: result.gridWidth, colors: result.palette.length };
      </script>`,
    }));
    const page = await browser.newPage();
    const errors = track(page);
    await page.goto(`${url}/worker-page.html`);
    await page.waitForFunction(() => window.outcome);
    assert.deepEqual(await page.evaluate(() => window.outcome), { mode: 'worker', width: 8, colors: 1 });
    assert.equal(page.workers().length, 1, 'a worker is running');
    assert.deepEqual(errors, []);
    await page.close();
  });

  it('works in a Vite host, with the default worker and with a worker URL given by the host', async () => {
    await build({ root: hostDir, logLevel: 'warn', build: { outDir: hostOutDir, emptyOutDir: true } });
    let url;
    ({ server, url } = await serve(hostOutDir));
    const page = await browser.newPage();
    const errors = track(page);
    await page.goto(`${url}/`);
    await page.waitForFunction(() => window.workerResults);
    const results = await page.evaluate(() => window.workerResults);
    assert.deepEqual(results, [
      { mode: 'worker', gridWidth: 16, colors: 2, confidence: 'number' },
      { mode: 'worker', gridWidth: 16, colors: 2, confidence: 'number' },
    ]);
    assert.deepEqual(errors, []);
    await page.close();
  });
});
