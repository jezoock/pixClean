// Browser tests of undo/redo, presets, persistence and the new engine options in the production build
// (run `npm run build` first).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const wwwDir = join(resolve(fileURLToPath(import.meta.url), '../../..'), 'www');
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

describe('history, presets, persistence', () => {
  let server, browser, context, page, url;
  const errors = [];

  const open = async () => {
    const next = await context.newPage();
    next.on('console', message => message.type() === 'error' && errors.push(message.text()));
    next.on('pageerror', error => errors.push(error.message));
    await next.goto(url);
    await next.waitForSelector('pc-editor.hydrated');
    await next.evaluate(() => {
      window.changes = [];
      document.querySelector('pc-editor').addEventListener('pcOptionsChange', event => window.changes.push(event.detail));
    });
    await next.getByRole('button', { name: 'Sprite de test' }).click();
    return next;
  };
  const last = () => page.evaluate(() => window.changes.at(-1));
  // Stencil renders on the next frame: poll until the read value satisfies the check.
  const eventually = async (read, check, message) => {
    let value;
    for (let i = 0; i < 40; i++) {
      value = await read();
      if (check(value)) return value;
      await new Promise(done => setTimeout(done, 50));
    }
    assert.fail(`${message}: got ${JSON.stringify(value)}`);
  };
  const presetLabel = target => target.locator('pc-grid-settings [data-select=preset] .ds-select__label').textContent();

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
    context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'fr-FR' });
    page = await open();
  });

  after(async () => {
    await browser?.close();
    server?.close();
  });

  it('undoes and redoes with the buttons and the keyboard, one step per slider drag', async () => {
    const undo = page.getByRole('button', { name: /^Défaire \(/ });
    const redo = page.getByRole('button', { name: /^Rétablir \(/ });
    assert.equal(await undo.getAttribute('aria-disabled'), 'true');
    const slider = page.locator('pc-grid-settings input[type=range]').first();
    for (const value of ['20', '40', '60', '80']) await slider.fill(value);
    assert.equal((await last()).alphaThreshold, 80);
    await undo.click();
    assert.equal((await last()).alphaThreshold, 128, 'the whole drag is one step');
    await eventually(
      () => redo.getAttribute('aria-disabled'),
      value => value !== 'true',
      'redo is enabled',
    );
    await redo.click();
    assert.equal((await last()).alphaThreshold, 80);
    await page.locator('pc-editor').focus();
    await page.keyboard.press('Control+z');
    assert.equal((await last()).alphaThreshold, 128);
    await page.keyboard.press('Control+Shift+z');
    assert.equal((await last()).alphaThreshold, 80);
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+y');
    assert.equal((await last()).alphaThreshold, 80);
  });

  it('leaves Ctrl+Z to a text field, and ignores it outside the editor', async () => {
    const count = await page.evaluate(() => window.changes.length);
    const size = page.locator('pc-grid-settings input[type=number]').first();
    await size.focus();
    await page.keyboard.press('Control+z');
    await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })));
    assert.equal(await page.evaluate(() => window.changes.length), count);
  });

  it('applies built-in presets and keeps the grid', async () => {
    await page.getByLabel('Préréglage').selectOption({ label: 'Sprite IA flou' });
    const options = await last();
    assert.equal(options.metric, 'oklab');
    assert.equal(options.maxColors, 16);
    assert.equal(options.pixelSize, 8);
    await eventually(
      () => presetLabel(page),
      label => label === 'Sprite IA flou',
      'the preset is shown',
    );
    await page.keyboard.press('Control+z');
    await eventually(
      () => presetLabel(page),
      label => label === 'Personnalisé',
      'the undo is shown',
    );
  });

  it('saves, renames and deletes a user preset, and restores them with the settings after a reload', async () => {
    await page.getByLabel('Distance des couleurs').selectOption('oklab');
    await page.getByRole('button', { name: 'Enregistrer sous…' }).click();
    await page.locator('pc-grid-settings .pc-settings__naming input').fill('Mon réglage');
    await page.locator('pc-grid-settings .pc-settings__naming input').press('Enter');
    await eventually(
      () => presetLabel(page),
      label => /Mon réglage \(perso\)/.test(label),
      'the saved preset is selected',
    );
    await page.getByRole('button', { name: 'Renommer' }).click();
    await page.locator('pc-grid-settings .pc-settings__naming input').fill('Renommé');
    await page.locator('pc-grid-settings .pc-settings__naming input').press('Enter');
    await eventually(
      () => presetLabel(page),
      label => /Renommé/.test(label),
      'the renamed preset is selected',
    );
    await page.waitForTimeout(600);

    const reloaded = await context.newPage();
    reloaded.on('pageerror', error => errors.push(error.message));
    await reloaded.goto(url);
    await reloaded.waitForSelector('pc-editor.hydrated');
    await eventually(
      () => presetLabel(reloaded),
      label => /Renommé/.test(label),
      'the preset is restored',
    );
    assert.equal(await reloaded.locator('pc-grid-settings [data-select=metric] select').inputValue(), 'oklab');
    await reloaded.close();

    await page.getByRole('button', { name: 'Supprimer' }).click();
    await page.getByRole('button', { name: 'Confirmer la suppression' }).click();
    await eventually(
      () => page.getByRole('button', { name: 'Renommer' }).count(),
      count => count === 0,
      'the preset is deleted',
    );
  });

  it('survives a storage that throws', async () => {
    const blocked = await context.newPage();
    blocked.on('pageerror', error => errors.push(error.message));
    await blocked.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new Error('blocked');
        },
      });
    });
    await blocked.goto(url);
    await blocked.waitForSelector('pc-editor.hydrated');
    await blocked.getByRole('button', { name: 'Sprite de test' }).click();
    assert.equal(await blocked.locator('pc-grid-settings').count(), 1);
    await blocked.close();
  });

  it('exposes background removal with the eyedropper, the metric and the output size', async () => {
    await page.getByLabel('Suppression du fond').selectOption('point');
    assert.equal((await last()).background.mode, 'point');
    await eventually(
      () => page.getByRole('button', { name: 'Pipette sur l’image' }).count(),
      count => count === 1,
      'the eyedropper button',
    );
    await page.getByRole('button', { name: 'Pipette sur l’image' }).click();
    await eventually(
      () => page.textContent('[data-testid=background-point]'),
      text => /Cliquez sur la couleur du fond/.test(text),
      'the picking hint',
    );
    const box = await page.locator('pc-viewport canvas').first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const { point } = (await eventually(last, options => options.background.point, 'the point is picked')).background;
    assert.ok(Number.isInteger(point.x) && Number.isInteger(point.y));
    await eventually(
      () => page.textContent('[data-testid=background-point]'),
      text => /Point : \d+, \d+/.test(text),
      'the picked point',
    );
    await eventually(
      () => page.locator('pc-grid-settings .pc-settings__group input[type=range]').count(),
      count => count === 1,
      'the tolerance slider',
    );
    await page.locator('pc-grid-settings .pc-settings__group input[type=range]').fill('40');
    assert.equal((await last()).background.tolerance, 40);

    await page.getByLabel('Taille de l’image rendue').selectOption('scale');
    await eventually(
      () => page.locator('pc-export-settings input[type=number]').count(),
      count => count === 2,
      'the cell size field',
    );
    await page.locator('pc-export-settings input[type=number]').first().fill('4');
    await page.keyboard.press('Tab');
    assert.deepEqual((await last()).output, { mode: 'scale', scale: 4 });
    // The view still shows the cells with a larger output image.
    assert.equal((await page.locator('pc-viewport canvas').count()) > 0, true);
  });

  it('toggles pixel-perfect cleanup, and undoes it', async () => {
    await page.getByText('Lignes d’un pixel nettes').click();
    assert.equal((await last()).cleanup.pixelPerfect, true);
    await page.keyboard.press('Control+z');
    await eventually(last, options => options.cleanup.pixelPerfect === false, 'the undo is applied');
  });

  it('has no console error', () => assert.deepEqual(errors, []));
});
