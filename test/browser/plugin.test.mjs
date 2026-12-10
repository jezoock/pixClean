// Browser tests of <pc-editor> as a filter plugin, on the production build: the public API (props in, events and methods
// out), the engine in a worker (latest wins, loader, errors), and the demo app, a simulated host that opens the editor in
// a ds-modal, from the lazy loader (www/host.html) and from the custom elements bundled by Vite (demo/). The typings of
// the package are compiled from a TypeScript host. Run `npm run build` first, then `npm run test:browser`.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import ts from 'typescript';
import { build } from 'vite';
import { loadSampleSprite } from './sample-sprite.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
const wwwDir = join(root, 'www');
const demoOutDir = join(root, 'test-results/demo');
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

async function serve(dir) {
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname)).replace(/^(\.\.[/\\])+/, '');
    const file = join(dir, path.endsWith('/') ? `${path}index.html` : path);
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': MIME_TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

let browser;
const servers = [];

before(async () => {
  assert.ok(existsSync(join(wwwDir, 'host.html')), 'www/ is missing: run `npm run build` first');
  assert.ok(existsSync(join(root, 'dist/components/pc-editor.js')), 'dist/components/ is missing: run `npm run build` first');
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  for (const server of servers) server.close();
});

/** Opens a page and records its errors. */
async function open(url) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 950 }, locale: 'fr-FR' });
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('console', message => message.type() === 'error' && errors.push(`console: ${message.text()}`));
  page.on('pageerror', error => errors.push(`page error: ${error.message}`));
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()}`));
  page.on('response', response => response.status() >= 400 && errors.push(`HTTP ${response.status()}: ${response.url()}`));
  await page.goto(url);
  return { page, context, errors };
}

/** The texts of the action buttons of the editor's header. */
const actions = async page => {
  // After the render of the last change (Stencil renders on the next animation frame).
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  return page.locator('pc-editor .pc-editor__actions ds-trigger').evaluateAll(triggers => triggers.map(trigger => trigger.textContent.trim()));
};

/** The flow of the simulated host: open the filter, apply, reopen with the stored options, cancel. */
async function hostFlow(url) {
  const { page, context, errors } = await open(url);
  await page.waitForSelector('html[data-host-ready]');
  await page.click('[data-host=open]');
  await page.waitForSelector('ds-modal pc-editor.hydrated');
  assert.equal(await page.evaluate(() => document.querySelector('[data-host=modal]').shown), true);
  assert.deepEqual(await actions(page), ['Défaire', 'Rétablir', 'Annuler', 'Appliquer']);
  assert.equal(await page.locator('pc-editor .pc-editor__file').count(), 0, 'no import in plugin mode');
  // The result comes from a worker.
  await page.waitForFunction(() => window.hostDemo.results > 0);
  assert.ok(page.workers().length >= 1, 'the engine runs in a worker');

  await page.getByRole('button', { name: 'Appliquer' }).click();
  await page.waitForFunction(() => window.hostDemo.applied.length === 1);
  const [applied] = await page.evaluate(() => window.hostDemo.applied);
  assert.equal(applied.width, 16);
  assert.equal(applied.height, 16);
  assert.deepEqual([applied.imageWidth, applied.imageHeight], [16, 16]);
  // The host palette is the default palette: its ids come back.
  assert.ok(applied.palette.length >= 3);
  assert.ok(applied.palette.every(entry => entry.source === 'host' && ['ink', 'plum', 'brick', 'amber', 'sand', 'leaf', 'sea', 'sky', 'snow'].includes(entry.id)));
  assert.deepEqual(new Set(applied.palette.map(entry => entry.id)), new Set(['ink', 'brick', 'amber', 'sand']));
  // The host drew the result and closed the dialog; the editor is gone with its worker.
  await page.locator('pc-editor').waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => [document.querySelector('[data-host=result]').width, document.querySelector('[data-host=modal]').shown]), [16, false]);

  // Again: the options of the last pcApply come back in `options`; "Annuler" closes without applying.
  await page.click('[data-host=open]');
  await page.waitForSelector('ds-modal pc-editor.hydrated');
  assert.equal(await page.evaluate(() => document.querySelector('pc-editor').options.pixelSize), 8);
  await page.evaluate(() => document.querySelector('pc-editor').getResult());
  await page.getByRole('button', { name: 'Annuler' }).click();
  await page.waitForFunction(() => window.hostDemo.cancelled === 1);
  await page.locator('pc-editor').waitFor({ state: 'detached' });

  // Escape closes the dialog: the same as "Annuler".
  await page.click('[data-host=open]');
  await page.waitForSelector('ds-modal pc-editor.hydrated');
  await page.evaluate(() => document.querySelector('pc-editor').getResult());
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.hostDemo.cancelled === 2);
  assert.equal(await page.evaluate(() => window.hostDemo.applied.length), 1);
  assert.deepEqual(await page.evaluate(() => window.hostDemo.errors), []);
  assert.deepEqual(errors, []);
  await context.close();
}

/** The host page in both languages: its own words and the `locale` of the filter follow the language switch. */
async function hostLanguages(url) {
  const { page, context, errors } = await open(`${url}/host.html?locale=en`);
  await page.waitForSelector('html[data-host-ready]');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  assert.match(await page.title(), /integration demo/);
  assert.equal(await page.locator('[data-host=open]').textContent(), 'PixelClean filter…');
  assert.equal(await page.locator('[data-host=summary]').textContent(), 'No filter applied.');
  await page.click('[data-host=open]');
  await page.waitForSelector('ds-modal pc-editor.hydrated');
  assert.equal(await page.evaluate(() => document.querySelector('pc-editor').locale), 'en');
  assert.deepEqual(await actions(page), ['Undo', 'Redo', 'Cancel', 'Apply']);
  await page.evaluate(() => document.querySelector('pc-editor').getResult());
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.waitForFunction(() => window.hostDemo.applied.length === 1);
  assert.match(await page.locator('[data-host=summary]').textContent(), /^16 × 16 pixels, \d+ colors$/);
  // Switching the language translates the page, including the summary of the result already shown.
  await page.locator('[data-host=locale]').selectOption('fr');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'fr');
  assert.match(await page.title(), /démo d’intégration/);
  assert.equal(await page.locator('[data-host=open]').textContent(), 'Filtre PixelClean…');
  assert.match(await page.locator('[data-host=summary]').textContent(), /^16 × 16 pixels, \d+ couleurs$/);
  await page.click('[data-host=open]');
  await page.waitForSelector('ds-modal pc-editor.hydrated');
  assert.equal(await page.evaluate(() => document.querySelector('pc-editor').locale), 'fr');
  // And a filter that is open follows it.
  await page.locator('[data-host=locale]').selectOption('en', { force: true });
  await page.waitForFunction(() => document.querySelector('pc-editor').getAttribute('lang') === 'en');
  assert.deepEqual(errors, []);
  await context.close();
}

describe('the demo app', () => {
  it('translates the host page and passes its language to the filter (www/host.html)', async () => {
    const { server, url } = await serve(wwwDir);
    servers.push(server);
    await hostLanguages(url);
  });

  it('opens the editor as a plugin in a ds-modal and gets the result back, from the lazy loader (www/host.html)', async () => {
    const { server, url } = await serve(wwwDir);
    servers.push(server);
    await hostFlow(`${url}/host.html`);
  });

  it('does the same from the custom elements bundled by Vite (demo/), and shows the standalone editor', async () => {
    await build({ configFile: join(root, 'demo/vite.config.mjs'), logLevel: 'warn', build: { outDir: demoOutDir, emptyOutDir: true } });
    const { server, url } = await serve(demoOutDir);
    servers.push(server);
    await hostFlow(`${url}/host.html`);

    const { page, context, errors } = await open(`${url}/index.html`);
    await page.waitForSelector('pc-editor.hydrated');
    assert.equal(await page.evaluate(() => document.querySelector('pc-editor').mode), 'standalone');
    assert.deepEqual(await actions(page), ['Défaire', 'Rétablir', 'Importer', 'Exporter PNG']);
    await loadSampleSprite(page);
    const result = await page.evaluate(() => document.querySelector('pc-editor').getResult());
    assert.ok(result.result.gridWidth > 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
});

describe('the API of <pc-editor>', () => {
  let url;
  before(async () => {
    let server;
    ({ server, url } = await serve(wwwDir));
    servers.push(server);
  });

  /** The standalone page, with the events of the editor recorded in `window.events`. */
  async function openEditor() {
    const opened = await open(`${url}/`);
    await opened.page.waitForSelector('pc-editor.hydrated');
    await opened.page.evaluate(() => {
      const editor = document.querySelector('pc-editor');
      window.events = [];
      for (const type of ['pcChange', 'pcResult', 'pcApply', 'pcCancel', 'pcError']) editor.addEventListener(type, event => window.events.push({ type, detail: event.detail }));
      // A 16 x 16 image of 4 x 4 cells, in 2 colours (a checker), and the same as ImageData, canvas, Blob and data URL.
      window.checker = (cell = 4, cells = 4) => {
        const size = cell * cells;
        const data = new Uint8ClampedArray(size * size * 4);
        for (let y = 0; y < size; y++)
          for (let x = 0; x < size; x++) data.set((Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? [220, 40, 40, 255] : [20, 20, 90, 255], (y * size + x) * 4);
        return { width: size, height: size, data };
      };
      window.checkerCanvas = (cell, cells) => {
        const { width, height, data } = window.checker(cell, cells);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
        return canvas;
      };
    });
    return opened;
  }

  const count = (page, type) => page.evaluate(kind => window.events.filter(event => event.type === kind).length, type);
  const lastOf = (page, type) => page.evaluate(kind => window.events.filter(event => event.type === kind).at(-1)?.detail, type);

  it('takes every kind of image (props in), normalized to a buffer, and cleans it on the grid of `options`', async () => {
    const { page, context, errors } = await openEditor();
    const widths = await page.evaluate(async () => {
      const editor = document.querySelector('pc-editor');
      editor.options = { pixelSize: 4 };
      const canvas = window.checkerCanvas(4, 4);
      const blob = await new Promise(done => canvas.toBlob(done, 'image/png'));
      const inputs = {
        buffer: window.checker(4, 4),
        imageData: new ImageData(window.checker(4, 4).data, 16, 16),
        canvas,
        blob,
        dataUrl: canvas.toDataURL('image/png'),
        objectUrl: URL.createObjectURL(blob),
      };
      const out = {};
      for (const [name, input] of Object.entries(inputs)) {
        editor.options = { pixelSize: 4, maxColors: 4 };
        await editor.setImage(input);
        const { result } = await editor.getResult();
        out[name] = [result.gridWidth, result.gridHeight, result.palette.length];
      }
      // The prop: the same as setImage().
      editor.image = window.checker(2, 8);
      editor.options = { pixelSize: 2 };
      await new Promise(done => setTimeout(done));
      out.prop = await editor.getResult().then(({ result }) => [result.gridWidth, result.gridHeight, result.palette.length]);
      return out;
    });
    assert.deepEqual(widths, {
      buffer: [4, 4, 2],
      imageData: [4, 4, 2],
      canvas: [4, 4, 2],
      blob: [4, 4, 2],
      dataUrl: [4, 4, 2],
      objectUrl: [4, 4, 2],
      prop: [8, 8, 2],
    });
    assert.deepEqual(errors, []);
    await context.close();
  });

  it('detects the grid of an image when `options` gives none, and the host palette gives the colours and their ids', async () => {
    const { page, context } = await openEditor();
    const out = await page.evaluate(async () => {
      const editor = document.querySelector('pc-editor');
      editor.hostPalette = [
        { id: 'navy', rgb: [20, 20, 90] },
        { id: 'red', rgb: [220, 40, 40] },
        { id: 'white', rgb: [255, 255, 255] },
      ];
      await editor.setImage(window.checker(8, 4));
      const { result, options } = await editor.getResult();
      return { pixelSize: options.pixelSize, grid: result.gridWidth, ids: result.palette.map(entry => entry.id).sort() };
    });
    assert.deepEqual(out, { pixelSize: 8, grid: 4, ids: ['navy', 'red'] });
    await context.close();
  });

  it('keeps `options` two-way: pcChange out, the same options back in change nothing, new ones apply', async () => {
    const { page, context } = await openEditor();
    await page.evaluate(() => document.querySelector('pc-editor').setImage(window.checker(4, 4)));
    await page.waitForFunction(() => window.events.some(event => event.type === 'pcResult'));
    const before = { changes: await count(page, 'pcChange'), results: await count(page, 'pcResult') };
    assert.ok(before.changes >= 1);
    const echoed = await page.evaluate(async () => {
      const editor = document.querySelector('pc-editor');
      // The host gives back what pcChange sent (a copy, as a framework store would).
      editor.options = JSON.parse(JSON.stringify(window.events.filter(event => event.type === 'pcChange').at(-1).detail));
      await new Promise(done => setTimeout(done, 400));
      return { busy: editor.getAttribute('aria-busy') };
    });
    assert.equal(echoed.busy, null);
    assert.deepEqual({ changes: await count(page, 'pcChange'), results: await count(page, 'pcResult') }, before);

    // New options from the host: the engine runs again; the host is not sent its own change back.
    const palette = await page.evaluate(async () => {
      const editor = document.querySelector('pc-editor');
      editor.options = { pixelSize: 4, maxColors: 1 };
      return (await editor.getResult()).result.palette.length;
    });
    assert.equal(palette, 1);
    assert.equal(await count(page, 'pcChange'), before.changes);

    // A change of the user (the grid panel) is sent with pcChange.
    const size = page.locator('pc-grid-settings input[type=number]').first();
    await size.fill('2');
    await size.press('Tab');
    await page.waitForFunction(() => window.events.filter(event => event.type === 'pcChange').at(-1).detail.pixelSize === 2);
    await context.close();
  });

  it('runs the latest request only, and debounces pcResult', async () => {
    const { page, context, errors } = await openEditor();
    const out = await page.evaluate(async () => {
      const editor = document.querySelector('pc-editor');
      editor.options = { pixelSize: 4 };
      await editor.setImage(window.checker(4, 4));
      await new Promise(done => setTimeout(done, 400));
      const results = () => window.events.filter(event => event.type === 'pcResult');
      const before = results().length;
      // A burst of changes and a new image: the last one wins.
      for (let maxColors = 2; maxColors <= 6; maxColors++) editor.options = { pixelSize: 4, maxColors };
      const last = editor.setImage(window.checker(2, 8));
      editor.options = { pixelSize: 2, maxColors: 7 };
      await last;
      const { result, options } = await editor.getResult();
      await new Promise(done => setTimeout(done, 500));
      return { grid: result.gridWidth, maxColors: options.maxColors, newResults: results().length - before, lastEvent: results().at(-1).detail.options.maxColors };
    });
    assert.deepEqual(out, { grid: 8, maxColors: 7, newResults: 1, lastEvent: 7 });
    assert.deepEqual(errors, []);
    await context.close();
  });

  it('in plugin mode, "Appliquer" emits pcApply and "Annuler" pcCancel; apply() and reset() as methods', async () => {
    const { page, context, errors } = await openEditor();
    await page.evaluate(() => {
      const editor = document.querySelector('pc-editor');
      editor.mode = 'plugin';
      editor.options = { pixelSize: 4 };
      editor.hostPalette = ['#14145a', { id: 'red', rgb: [220, 40, 40] }];
      editor.image = window.checker(4, 4);
    });
    assert.deepEqual(await actions(page), ['Défaire', 'Rétablir', 'Annuler', 'Appliquer']);
    assert.equal(await page.getAttribute('pc-editor', 'mode'), 'plugin');
    await page.evaluate(() => document.querySelector('pc-editor').getResult());
    await page.getByRole('button', { name: 'Appliquer' }).click();
    await page.waitForFunction(() => window.events.some(event => event.type === 'pcApply'));
    const applied = await page.evaluate(() => {
      const { image, indices, width, height, palette, options, result } = window.events.find(event => event.type === 'pcApply').detail;
      return {
        image: [image.width, image.height, image.data.constructor.name, image.data.length],
        indices: [indices.constructor.name, indices.length, Math.max(...indices)],
        size: [width, height],
        palette: palette.map(entry => [entry.id, entry.hex]).sort(),
        pixelSize: options.pixelSize,
        same: result.image === image,
      };
    });
    assert.deepEqual(applied, {
      image: [4, 4, 'Uint8ClampedArray', 64],
      indices: ['Int16Array', 16, 1],
      size: [4, 4],
      palette: [
        ['host-0', '#14145A'],
        ['red', '#DC2828'],
      ],
      pixelSize: 4,
      same: true,
    });

    await page.getByRole('button', { name: 'Annuler' }).click();
    await page.waitForFunction(() => window.events.some(event => event.type === 'pcCancel'));

    // apply() returns what it emits.
    const byMethod = await page.evaluate(async () => {
      const detail = await document.querySelector('pc-editor').apply();
      return { width: detail.width, emitted: window.events.filter(event => event.type === 'pcApply').length, same: window.events.at(-1).detail === detail };
    });
    assert.deepEqual(byMethod, { width: 4, emitted: 2, same: true });

    // reset(): back to the options of the host, after a change of the user.
    const size = page.locator('pc-grid-settings input[type=number]').first();
    await size.fill('2');
    await size.press('Tab');
    await page.waitForFunction(() => window.events.filter(event => event.type === 'pcChange').at(-1).detail.pixelSize === 2);
    const reset = await page.evaluate(async () => {
      const editor = document.querySelector('pc-editor');
      await editor.reset();
      const { result, options } = await editor.getResult();
      return { pixelSize: options.pixelSize, grid: result.gridWidth, changed: window.events.filter(event => event.type === 'pcChange').at(-1).detail.pixelSize };
    });
    assert.deepEqual(reset, { pixelSize: 4, grid: 4, changed: 4 });

    // Back to standalone: the import actions again.
    await page.evaluate(() => (document.querySelector('pc-editor').mode = 'standalone'));
    assert.deepEqual(await actions(page), ['Défaire', 'Rétablir', 'Importer', 'Exporter PNG']);
    assert.deepEqual(errors, []);
    await context.close();
  });

  it('reports an unreadable image: setImage() rejects, pcError, and a toast', async () => {
    const { page, context } = await openEditor();
    const out = await page.evaluate(async () => {
      const editor = document.querySelector('pc-editor');
      const rejected = await editor.setImage(new File(['not an image'], 'notes.txt', { type: 'text/plain' })).then(
        () => false,
        () => true,
      );
      return { rejected, error: window.events.find(event => event.type === 'pcError')?.detail };
    });
    assert.equal(out.rejected, true);
    assert.equal(out.error.kind, 'image');
    assert.equal(out.error.message, 'Impossible de lire « notes.txt » : ce n’est pas une image.');
    await page.locator('pc-editor ds-toaster').locator('.ds-toaster__message').getByText('notes.txt').waitFor();
    // An error toast, announced as an alert.
    assert.equal(await page.locator('pc-editor ds-toaster .ds-toaster.--error.--shown').count(), 1);
    assert.match(await page.locator('pc-editor ds-toaster').getByRole('alert').textContent(), /notes\.txt/);
    await context.close();
  });

  it('shows a ds-loader while the worker computes, and reports an engine error (workerFactory)', async () => {
    const { page, context } = await openEditor();
    await page.evaluate(() => {
      const editor = document.querySelector('pc-editor');
      // A worker of the host that holds the requests until the test answers them.
      window.held = [];
      editor.workerFactory = () => ({
        onmessage: null,
        onerror: null,
        postMessage(message) {
          window.held.push({ message, worker: this });
        },
        terminate() {},
      });
      editor.options = { pixelSize: 4 };
      editor.image = window.checker(4, 4);
    });
    await page.waitForFunction(() => window.held.length === 1);
    await page.locator('pc-editor ds-loader').waitFor();
    assert.equal(await page.getAttribute('pc-editor', 'aria-busy'), 'true');
    assert.equal(await page.locator('pc-editor').getByRole('progressbar', { name: 'Traitement de l’image en cours' }).count(), 1);
    await page.evaluate(() => {
      const { message, worker } = window.held[0];
      worker.onmessage({ data: { id: message.id, ok: false, error: { name: 'Error', message: 'boom' } } });
    });
    await page.locator('pc-editor ds-loader').waitFor({ state: 'detached' });
    assert.equal(await page.getAttribute('pc-editor', 'aria-busy'), null);
    const error = await lastOf(page, 'pcError');
    assert.equal(error.kind, 'engine');
    assert.match(error.message, /boom/);
    await page.locator('pc-editor ds-toaster').locator('.ds-toaster__message').getByText('boom').waitFor();

    // A worker that fails to load: the engine runs in the main thread, with the same results.
    const fallback = await page.evaluate(async () => {
      const editor = document.querySelector('pc-editor');
      editor.workerFactory = () => ({
        onmessage: null,
        onerror: null,
        postMessage() {
          queueMicrotask(() => this.onerror?.(new Event('error')));
        },
        terminate() {},
      });
      await new Promise(done => setTimeout(done));
      return (await editor.getResult())?.result.gridWidth;
    });
    assert.equal(fallback, 4);
    await context.close();
  });
});

describe('the typings of the package', () => {
  it('compile a TypeScript host against dist/types', () => {
    const fixture = join(root, 'test/browser/fixtures/types-host/main.ts');
    const program = ts.createProgram([fixture], {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
      strict: true,
      noEmit: true,
      skipLibCheck: true,
    });
    const diagnostics = ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    assert.deepEqual(diagnostics, []);
  });
});
