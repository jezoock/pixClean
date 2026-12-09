// Browser tests of the "Pixel entier" switch and the multi-pass grid in the production build, in French and in English:
// the panel controls reach the options (and undo/redo, persistence), the status line reports the result, and the view
// draws and maps the real cells (`result.grid`). Run `npm run build` first. `PIXCLEAN_SHOTS=<dir>` saves screenshots of
// the overlay there.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const wwwDir = join(resolve(fileURLToPath(import.meta.url), '../../..'), 'www');
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const SHOTS = process.env.PIXCLEAN_SHOTS;

/**
 * Runs in the page: a 16 x 16 sprite whose logical pixels are 5, 6 or 7 px wide (and 6, 7 or 5 px tall), 96 x 96, crisp.
 * With `shift`, the bottom half is shifted 2 px to the right: no straight vertical line fits both halves (free cells).
 */
function irregularSprite(shift) {
  const colors = ['#dc2828', '#28aa3c', '#2846dc', '#f0dc32', '#1e1e28', '#ebebeb'];
  const widths = Array.from({ length: 16 }, (_, i) => [5, 6, 7][i % 3]);
  const heights = Array.from({ length: 16 }, (_, i) => [6, 7, 5][i % 3]);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const context = canvas.getContext('2d');
  let y = 0;
  heights.forEach((h, gy) => {
    let x = shift && gy >= 8 ? 2 : 0;
    widths.forEach((w, gx) => {
      context.fillStyle = colors[(gx * 2 + gy * 3 + ((gx * gy) % 2)) % colors.length];
      context.fillRect(x, y, w, h);
      if (gx === 0 && x > 0) context.fillRect(0, y, x, h);
      x += w;
    });
    y += h;
  });
  return canvas;
}

const LABELS = {
  fr: {
    whole: 'Pixel entier',
    recompute: 'Recalcul de la grille',
    multipass: 'Multi-passes',
    uniform: 'Uniforme',
    adapt: 'Adaptation',
    cells: 'Cellules libres',
    tolerance: 'Tolérance de propreté',
    maxPasses: 'Passes maximum',
    extra: 'Pixels en trop',
    preserve: 'Conserver le ratio (duplique les colonnes/lignes voisines)',
    clean: 'Aucune cellule mélangée',
    size: 'Grille 16 × 16',
    passes: /\d+ passes?/,
    help: 'Aide : Recalcul de la grille',
    hint: /^Uniforme : toutes les cellules/,
    undo: /^Défaire \(/,
    detect: 'Détecter la grille',
    cell: /^Source · x (\d+), y (\d+) · cellule (\d+), (\d+) · #/,
    percent: '80 %',
  },
  en: {
    whole: 'Whole pixels',
    recompute: 'Grid recompute',
    multipass: 'Multi-pass',
    uniform: 'Uniform',
    adapt: 'Adaptation',
    cells: 'Free cells',
    tolerance: 'Cleanliness tolerance',
    maxPasses: 'Maximum passes',
    extra: 'Extra pixels',
    preserve: 'Preserve the ratio (duplicates neighbouring columns/rows)',
    clean: 'No mixed cell',
    size: 'Grid 16 × 16',
    passes: /\d+ pass(es)?/,
    help: 'Help: Grid recompute',
    hint: /^Uniform: every cell/,
    undo: /^Undo \(/,
    detect: 'Detect the grid',
    cell: /^Source · x (\d+), y (\d+) · cell (\d+), (\d+) · #/,
    percent: '80%',
  },
};

describe('whole pixels and multi-pass grid', () => {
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

  /** Waits for the engine, then for the render of the last change (Stencil renders on the next animation frame). */
  const settle = page =>
    page.evaluate(async () => {
      await document.querySelector('pc-editor').getResult();
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });

  const options = page => page.evaluate(() => document.querySelector('pc-grid-settings').options);

  /** A new page (its own storage) in a browser language, with the irregular sprite on a 6 px grid. */
  async function open(locale, { shift = false, context: given } = {}) {
    const context = given ?? (await browser.newContext({ viewport: { width: 1280, height: 900 }, locale }));
    const page = await context.newPage();
    page.on('console', message => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.waitForSelector('pc-editor.hydrated');
    await page.evaluate(
      async ([source, shifted]) => {
        window.changes = [];
        const editor = document.querySelector('pc-editor');
        editor.addEventListener('pcOptionsChange', event => window.changes.push(event.detail));
        editor.options = { pixelSize: 6, offsetX: 0, offsetY: 0, maxColors: 6 };
        await editor.setImage(new Function(`return (${source})(${shifted})`)());
      },
      [irregularSprite.toString(), shift],
    );
    await settle(page);
    return { page, context };
  }

  for (const lang of ['fr', 'en']) {
    const t = LABELS[lang];
    const locale = lang === 'fr' ? 'fr-FR' : 'en-US';

    it(`${lang}: the whole-pixel switch rounds the grid fields, typed values and detections, and undoes`, async () => {
      const { page, context } = await open(locale);
      const size = page.locator('pc-grid-settings input[name=pixelSize]');
      const offsetX = page.locator('pc-grid-settings input[name=offsetX]');
      assert.equal(await size.getAttribute('step'), 'any');
      await size.fill('6.4');
      await size.press('Tab');
      await offsetX.fill('1.5');
      await offsetX.press('Tab');
      await settle(page);
      assert.deepEqual([(await options(page)).pixelSize, (await options(page)).offsetX], [6.4, 1.5]);

      await page.getByText(t.whole, { exact: true }).click();
      await settle(page);
      let current = await options(page);
      assert.equal(current.grid.wholePixels, true);
      assert.deepEqual([current.pixelSize, current.offsetX], [6, 2]);
      assert.deepEqual([await size.inputValue(), await offsetX.inputValue()], ['6', '2']);
      assert.deepEqual([await size.getAttribute('step'), await offsetX.getAttribute('step')], ['1', '1']);
      assert.equal((await page.evaluate(() => window.changes.at(-1))).grid.wholePixels, true);

      // A typed fraction is rounded at once, even when it rounds to the current value.
      await size.fill('6.2');
      await size.press('Tab');
      await settle(page);
      assert.equal(await size.inputValue(), '6');
      await size.fill('7.6');
      await size.press('Tab');
      await settle(page);
      assert.equal(await size.inputValue(), '8');
      assert.equal((await options(page)).pixelSize, 8);

      // The detection is rounded too (it finds about 6 px here, with a fractional period).
      await page.getByRole('button', { name: t.detect }).click();
      await settle(page);
      current = await options(page);
      assert.ok(Number.isInteger(current.pixelSize) && Number.isInteger(current.offsetX) && Number.isInteger(current.offsetY), JSON.stringify(current));
      assert.match(await page.textContent('[data-testid=detection]'), new RegExp(`${current.pixelSize} px`));

      // Undo: the detection, the typed size, the switch (the rounded values go back too).
      const undo = page.getByRole('button', { name: t.undo });
      await undo.click();
      await undo.click();
      await undo.click();
      await settle(page);
      current = await options(page);
      assert.equal(current.grid.wholePixels, false);
      assert.deepEqual([current.pixelSize, current.offsetX], [6.4, 1.5]);
      assert.equal(await size.getAttribute('step'), 'any');
      await context.close();
    });

    it(`${lang}: multi-pass shows its settings, reaches the options and reports its result`, async () => {
      const { page, context } = await open(locale);
      assert.equal(await page.locator('[data-testid=multipass]').count(), 0);
      await page.getByLabel(t.recompute, { exact: true }).selectOption('multipass');
      await settle(page);
      assert.equal((await page.locator('[data-select=recompute] .ds-select__label').textContent()).trim(), t.multipass);
      for (const label of [t.adapt, t.tolerance, t.maxPasses, t.extra]) assert.ok(await page.getByText(label, { exact: true }).first().isVisible(), label);

      // The 5/6/7 px pixels are recovered exactly: a 16 x 16 grid with no mixed cell.
      const status = page.locator('[data-testid=multipass-status]');
      assert.match(await status.textContent(), t.passes);
      assert.ok((await status.textContent()).includes(t.clean), await status.textContent());
      assert.ok((await status.textContent()).includes(t.size), await status.textContent());
      const geometry = await page.evaluate(() => document.querySelector('pc-viewport').result.grid);
      assert.equal(geometry.kind, 'lines');
      assert.deepEqual(geometry.xs.slice(0, 5), [0, 5, 11, 18, 23]);
      assert.equal(geometry.uncleanCells, 0);

      // The settings.
      await page.getByLabel(t.adapt, { exact: true }).selectOption('cells');
      await page.getByLabel(t.extra, { exact: true }).selectOption('preserve-ratio');
      await page.locator('pc-grid-settings input[name=tolerance]').fill('80');
      const passes = page.locator('pc-grid-settings input[name=maxPasses]');
      await passes.fill('40');
      await passes.press('Tab');
      await settle(page);
      assert.equal(await passes.inputValue(), '32');
      assert.equal(await page.locator('.pc-settings__multipass .pc-settings__value').textContent(), t.percent);
      assert.deepEqual((await page.evaluate(() => window.changes.at(-1))).grid, {
        recompute: 'multipass',
        wholePixels: false,
        multipass: { adapt: 'cells', tolerance: 0.8, maxPasses: 32, extra: 'preserve-ratio' },
      });
      assert.equal(await page.evaluate(() => document.querySelector('pc-viewport').result.grid.kind), 'cells');

      // The help of a setting, in the language of the editor (hover and keyboard focus).
      const help = page.getByRole('button', { name: t.help, exact: true });
      await help.focus();
      const message = page.locator('pc-grid-settings .pc-settings__help [slot=message]').nth(1);
      await page.waitForFunction(() => document.querySelectorAll('pc-grid-settings .pc-settings__help .ds-tooltip')[1]?.classList.contains('--is-shown'));
      assert.match(await message.textContent(), t.hint);

      // Undo, one step per setting, back to the uniform grid.
      const undo = page.getByRole('button', { name: t.undo });
      for (let i = 0; i < 5; i++) await undo.click();
      await settle(page);
      assert.equal((await options(page)).grid.recompute, 'uniform');
      assert.equal(await page.locator('[data-testid=multipass]').count(), 0);
      assert.equal(await page.evaluate(() => document.querySelector('pc-viewport').result.grid.kind), 'uniform');
      await context.close();
    });
  }

  it('remembers the recompute and whole pixels across a reload (persist)', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR' });
    const { page } = await open('fr-FR', { context });
    await page.getByLabel(LABELS.fr.recompute, { exact: true }).selectOption('multipass');
    await page.getByLabel(LABELS.fr.extra, { exact: true }).selectOption('preserve-ratio');
    await page.getByText(LABELS.fr.whole, { exact: true }).click();
    await settle(page);
    // The settings are written after a short delay.
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('pixelclean:settings') ?? 'null')?.data?.grid?.wholePixels === true);
    await page.reload();
    await page.waitForSelector('pc-editor.hydrated');
    await page.waitForFunction(() => document.querySelector('pc-grid-settings')?.options?.grid?.recompute === 'multipass');
    const grid = (await options(page)).grid;
    assert.deepEqual(grid, { recompute: 'multipass', wholePixels: true, multipass: { adapt: 'lines', tolerance: 0.95, maxPasses: 6, extra: 'preserve-ratio' } });
    await context.close();
  });

  for (const [name, shift, adapt] of [
    ['an irregular grid', false, 'lines'],
    ['free cells', true, 'cells'],
  ]) {
    it(`draws the real cells of ${name} and maps the pointer through them`, async () => {
      const { page, context } = await open('en-US', { shift });
      await page.getByLabel(LABELS.en.recompute, { exact: true }).selectOption('multipass');
      await page.getByLabel(LABELS.en.adapt, { exact: true }).selectOption(adapt);
      await settle(page);
      const geometry = await page.evaluate(() => {
        const { grid } = document.querySelector('pc-viewport').result;
        return { ...grid, cells: grid.cells && Array.from(grid.cells) };
      });
      assert.equal(geometry.kind, adapt);
      assert.equal(geometry.uncleanCells, 0);

      // The grid overlay, in the source view, zoomed on the sprite.
      await page.evaluate(async () => {
        const viewport = document.querySelector('pc-viewport');
        viewport.showGrid = true;
        viewport.mode = 'source';
        await viewport.fit();
      });
      await settle(page);
      const pane = await page.locator('pc-viewport .pc-viewport__pane').boundingBox();
      // Hover a few points: the cell in the readout is the one of the real grid (binary search on xs/ys, or the free cell).
      for (const [fx, fy] of [
        [0.3, 0.3],
        [0.52, 0.47],
        [0.71, 0.66],
      ]) {
        await page.mouse.move(pane.x + pane.width * fx, pane.y + pane.height * fy);
        await settle(page);
        const match = LABELS.en.cell.exec(await page.locator('pc-viewport .pc-viewport__readout').textContent());
        assert.ok(match, 'the readout names the cell');
        const [x, y, gx, gy] = match.slice(1).map(Number);
        const expected = await page.evaluate(
          ([g, px, py]) => {
            const band = (bounds, v) => bounds.findIndex((b, k) => k < bounds.length - 1 && b <= v && v < bounds[k + 1]);
            const point = { x: px + 0.5, y: py + 0.5 };
            if (g.cells) {
              const columns = g.xs.length - 1;
              for (let i = g.cells.length / 4 - 1; i >= 0; i--) {
                const [x0, y0, x1, y1] = g.cells.slice(i * 4, i * 4 + 4);
                if (point.x >= x0 && point.x < x1 && point.y >= y0 && point.y < y1) return [i % columns, Math.floor(i / columns)];
              }
            }
            return [band(g.xs, point.x), band(g.ys, point.y)];
          },
          [geometry, x, y],
        );
        assert.deepEqual([gx, gy], expected, `source ${x}, ${y}`);
      }
      if (SHOTS) {
        await page.mouse.move(pane.x + pane.width * 0.52, pane.y + pane.height * 0.47);
        await page.locator('pc-viewport').screenshot({ path: join(SHOTS, `overlay-${adapt}-source.png`) });
        await page.evaluate(() => (document.querySelector('pc-viewport').mode = 'split'));
        await settle(page);
        await page.locator('pc-viewport').screenshot({ path: join(SHOTS, `overlay-${adapt}-split.png`) });
      }
      await context.close();
    });
  }

  it('tints the columns and rows inserted to keep the ratio', async () => {
    const { page, context } = await open('en-US', { shift: true });
    await page.getByLabel(LABELS.en.recompute, { exact: true }).selectOption('multipass');
    await page.getByLabel(LABELS.en.extra, { exact: true }).selectOption('preserve-ratio');
    // A coarser start (8 px on 6 px pixels): splits change the counts, and the ratio is restored with copies.
    const size = page.locator('pc-grid-settings input[name=pixelSize]');
    await size.fill('8');
    await size.press('Tab');
    await settle(page);
    const grid = await page.evaluate(() => document.querySelector('pc-viewport').result.grid);
    const status = await page.locator('[data-testid=multipass-status]').textContent();
    if (grid.insertedColumns.length + grid.insertedRows.length > 0) assert.match(status, /inserted/);
    else assert.doesNotMatch(status, /inserted/);
    if (SHOTS) {
      await page.evaluate(async () => {
        const viewport = document.querySelector('pc-viewport');
        viewport.showGrid = true;
        viewport.mode = 'source';
        await viewport.fit();
      });
      await settle(page);
      await page.locator('pc-editor').screenshot({ path: join(SHOTS, 'inserted-editor.png') });
    }
    await context.close();
  });
});
