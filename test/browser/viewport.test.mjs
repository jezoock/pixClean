// Browser tests of <pc-viewport>, in the production build (www/, the dev page): mounting with the test sprite, the display
// modes, the zoom (100% is really 100%, centred on the cursor, wheel and pinch), the pan (drag, Space, middle button),
// the divider, the grid, the eyedropper and the cleanup on disconnect. Run `npm run build` first.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { loadSampleSprite } from './sample-sprite.mjs';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
const wwwDir = join(root, 'www');
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

let server;
let url;
let browser;

before(async () => {
  server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname)).replace(/^(\.\.[/\\])+/, '');
    const file = join(wwwDir, path.endsWith('/') ? `${path}index.html` : path);
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': MIME_TYPES[extname(file)] ?? 'application/octet-stream' });
      response.end(body);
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
  await new Promise(done => server?.close(done));
});

/** Opens the editor with the test sprite loaded, and records the errors of the page. */
async function openEditor({ viewport = { width: 1280, height: 800 }, deviceScaleFactor = 1 } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor, hasTouch: true, locale: 'fr-FR' });
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('console', message => message.type() === 'error' && errors.push(`console: ${message.text()}`));
  page.on('pageerror', error => errors.push(`page error: ${error.message}`));
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()}`));
  // Counts what the viewport holds: ResizeObservers, and the keydown/keyup listeners of the document.
  await page.addInitScript(() => {
    window.__held = { observers: 0, listeners: 0 };
    const NativeObserver = window.ResizeObserver;
    window.ResizeObserver = class extends NativeObserver {
      observe(...args) {
        window.__held.observers++;
        return super.observe(...args);
      }
      disconnect() {
        window.__held.observers = Math.max(0, window.__held.observers - 1);
        return super.disconnect();
      }
    };
    const add = document.addEventListener.bind(document);
    const remove = document.removeEventListener.bind(document);
    document.addEventListener = (type, listener, options) => {
      // Capture listeners are other components' (ds-tooltip's): the viewport's are not.
      if ((type === 'keydown' || type === 'keyup') && !(options === true || options?.capture)) window.__held.listeners++;
      return add(type, listener, options);
    };
    document.removeEventListener = (type, listener, options) => {
      if ((type === 'keydown' || type === 'keyup') && !(options === true || options?.capture)) window.__held.listeners--;
      return remove(type, listener, options);
    };
    window.__events = [];
  });
  await page.goto(url);
  await page.waitForSelector('pc-editor.hydrated');
  await page.waitForFunction(() => [...document.querySelectorAll('pc-editor ds-trigger, pc-editor ds-toggle')].every(el => el.classList.contains('hydrated')));
  await page.evaluate(() => {
    const viewport = document.querySelector('pc-viewport');
    viewport.addEventListener('pcPickColor', event => window.__events.push({ type: 'pick', detail: event.detail }));
    viewport.addEventListener('pcViewChange', event => window.__events.push({ type: 'view', detail: event.detail }));
  });
  await loadSampleSprite(page);
  // The engine runs in a worker: wait for the result.
  await page.evaluate(() => document.querySelector('pc-editor').getResult());
  await page.waitForSelector('pc-viewport .pc-viewport__canvas');
  await page.waitForFunction(() => document.querySelector('pc-viewport .pc-viewport__pane')?.clientWidth > 0);
  return { page, context, errors };
}

/** Waits for Stencil to render what the last interaction changed (it renders on the next animation frame). */
const settle = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
const events = async (page, type) => {
  await settle(page);
  return page.evaluate(kind => window.__events.filter(event => event.type === kind).map(event => event.detail), type);
};
const readout = async page => {
  await settle(page);
  return page.locator('pc-viewport .pc-viewport__readout').textContent();
};
const zoomText = async page => {
  await settle(page);
  return page.locator('pc-viewport output').textContent();
};
const dividerValue = async page => {
  await settle(page);
  return page.locator('pc-viewport .pc-viewport__divider').getAttribute('aria-valuenow');
};
const paneBox = (page, index = 0) => page.locator('pc-viewport .pc-viewport__pane').nth(index).boundingBox();
const button = (page, name) => page.getByRole('button', { name });

/** The pixel of the source under a point of the page, by hovering it. */
async function sourcePixelAt(page, x, y) {
  await page.mouse.move(x, y);
  await page.waitForFunction(() => /x \d+, y \d+/.test(document.querySelector('pc-viewport .pc-viewport__readout')?.textContent ?? ''));
  const match = /x (\d+), y (\d+)/.exec(await readout(page));
  return [Number(match[1]), Number(match[2])];
}

/** The number of canvas pixels that are not fully transparent. */
const paintedPixels = (page, index = 0) =>
  page.evaluate(i => {
    const canvas = document.querySelectorAll('pc-viewport canvas')[i];
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let p = 3; p < data.length; p += 4) if (data[p] > 0) count++;
    return count;
  }, index);

describe('<pc-viewport> in the editor', () => {
  it('shows the test sprite in a split view, fitted, with no error', async () => {
    const { page, context, errors } = await openEditor();
    assert.equal(await page.locator('pc-viewport .pc-viewport__pane').count(), 1);
    assert.equal(await page.locator('pc-viewport .pc-viewport__divider').count(), 1);
    assert.ok((await paintedPixels(page)) > 1000, 'the canvas shows the images');
    assert.match(await zoomText(page), /\d/);
    assert.equal(await page.locator('pc-viewport ds-toggle[aria-pressed="true"]').filter({ hasText: 'Séparé' }).count(), 1);
    // The ids of the editor's own markup: the viewport adds none.
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('pc-viewport [id]')].map(el => el.id).filter(id => !/^ds-|-(control|content)$/.test(id))), []);
    assert.deepEqual(errors, []);
    await context.close();
  });

  it('draws crisp pixels at the density of the screen (DPR 2)', async () => {
    const { page, context } = await openEditor({ deviceScaleFactor: 2 });
    const sizes = await page.evaluate(() => {
      const canvas = document.querySelector('pc-viewport canvas');
      return { width: canvas.width, css: canvas.clientWidth, rendering: getComputedStyle(canvas).imageRendering };
    });
    assert.equal(sizes.width, Math.round(sizes.css * 2));
    assert.equal(sizes.rendering, 'pixelated');
    // At a high zoom a source pixel is a block of a single colour (no blur at its edges).
    await button(page, 'Source').click();
    for (let i = 0; i < 4; i++) await button(page, 'Zoom avant').click();
    await settle(page);
    // 800%: a source pixel is 16 device pixels wide. Along 160 device pixels the colour changes at most at each block edge;
    // a smoothed scaling would change at almost every device pixel.
    const changes = await page.evaluate(() => {
      const canvas = document.querySelector('pc-viewport canvas');
      const { width, height } = canvas;
      const data = canvas.getContext('2d').getImageData(Math.floor(width / 2) - 80, Math.floor(height / 2), 160, 1).data;
      let count = 0;
      for (let i = 4; i < data.length; i += 4) if (data[i] !== data[i - 4] || data[i + 1] !== data[i - 3] || data[i + 2] !== data[i - 2]) count++;
      return count;
    });
    assert.ok(changes <= 160 / 16 + 1, `colour changes along a line: ${changes}`);
    assert.match(await zoomText(page), /^800/);
    await context.close();
  });

  it('switches the display modes', async () => {
    const { page, context } = await openEditor();
    await page.getByRole('button', { name: 'Côte à côte' }).click();
    await page.waitForFunction(() => document.querySelectorAll('pc-viewport .pc-viewport__pane').length === 2);
    assert.equal(await page.locator('pc-viewport .pc-viewport__divider').count(), 0);
    assert.ok((await paintedPixels(page, 0)) > 1000 && (await paintedPixels(page, 1)) > 100, 'both panes are drawn');
    await page.getByRole('button', { name: 'Résultat' }).click();
    await page.waitForFunction(() => document.querySelectorAll('pc-viewport .pc-viewport__pane').length === 1);
    assert.equal(await page.locator('pc-viewport ds-toggle[aria-pressed="true"]').textContent(), 'Résultat');
    await page.getByRole('button', { name: 'Source' }).click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').mode === 'source');
    await page.getByRole('button', { name: 'Séparé' }).click();
    await page.waitForFunction(() => document.querySelector('pc-viewport .pc-viewport__divider'));
    const changes = await events(page, 'view');
    assert.deepEqual(
      changes
        .filter(change => change.mode)
        .map(change => change.mode)
        .filter((mode, i, all) => mode !== all[i - 1]),
      ['side', 'result', 'source', 'split'],
    );
    await context.close();
  });

  it('1:1 is 100%: one source pixel per CSS pixel, centred', async () => {
    const { page, context } = await openEditor();
    await button(page, 'Taille réelle (100 %)').click();
    assert.equal(await zoomText(page), '100 %');
    const changes = await events(page, 'view');
    assert.equal(changes.at(-1).zoom, 1);
    // The 240 px source spans 240 CSS pixels: hover its first and last pixel columns.
    await button(page, 'Source').click();
    await page.waitForFunction(() => document.querySelector('pc-viewport .pc-viewport__divider') === null);
    const box = await paneBox(page);
    const centerX = box.x + box.width / 2;
    const centerY = box.y + box.height / 2;
    // (The centre of the pane can fall on the edge of two rows: only the columns are exact.)
    const [firstColumn] = await sourcePixelAt(page, centerX - 120 + 0.5, centerY);
    const [lastColumn] = await sourcePixelAt(page, centerX + 119.5, centerY);
    assert.deepEqual([firstColumn, lastColumn], [0, 239]);
    await context.close();
  });

  it('fit, + and − change the zoom by steps', async () => {
    const { page, context } = await openEditor();
    await button(page, 'Taille réelle (100 %)').click();
    await button(page, 'Zoom avant').click();
    assert.equal(await zoomText(page), '200 %');
    await button(page, 'Zoom arrière').click();
    await button(page, 'Zoom arrière').click();
    assert.equal(await zoomText(page), '50 %');
    await button(page, 'Ajuster l’image à la vue').click();
    const fit = (await events(page, 'view')).at(-1).zoom;
    const box = await paneBox(page);
    assert.ok(Math.abs(fit - Math.min(box.width - 32, box.height - 32) / 240) < 0.01, `fit ${fit}`);
    await context.close();
  });

  it('zooms on the cursor with the wheel: the pixel under it stays put', async () => {
    const { page, context } = await openEditor();
    await button(page, 'Source').click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').mode === 'source');
    const box = await paneBox(page);
    // Whole numbers: the wheel events of the browser carry whole coordinates.
    const x = Math.round(box.x + box.width * 0.4);
    const y = Math.round(box.y + box.height * 0.6);
    const before = await sourcePixelAt(page, x, y);
    const zoomBefore = await zoomText(page);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -120);
    await page.waitForFunction(before => document.querySelector('pc-viewport output').textContent !== before, zoomBefore);
    assert.deepEqual(await sourcePixelAt(page, x, y), before);
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 120);
    assert.deepEqual(await sourcePixelAt(page, x, y), before);
    await context.close();
  });

  it('zooms on the pinch of a trackpad (wheel with ctrlKey) and of two fingers', async () => {
    const { page, context } = await openEditor();
    await button(page, 'Source').click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').mode === 'source');
    const box = await paneBox(page);
    const x = Math.round(box.x + box.width / 2 + 30);
    const y = Math.round(box.y + box.height / 2 - 20);
    const before = await sourcePixelAt(page, x, y);
    // A trackpad pinch: wheel events with ctrlKey.
    const zoom0 = await zoomText(page);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -60);
    await page.keyboard.up('Control');
    await page.waitForFunction(zoom => document.querySelector('pc-viewport output').textContent !== zoom, zoom0);
    assert.deepEqual(await sourcePixelAt(page, x, y), before);

    // Two fingers moving apart, through the DevTools protocol.
    const session = await context.newCDPSession(page);
    const zoom1 = await zoomText(page);
    const touch = (type, points) => session.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((point, id) => ({ ...point, id })) });
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await touch('touchStart', [
      { x: middle.x - 30, y: middle.y },
      { x: middle.x + 30, y: middle.y },
    ]);
    for (let step = 1; step <= 6; step++) {
      await touch('touchMove', [
        { x: middle.x - 30 - step * 10, y: middle.y },
        { x: middle.x + 30 + step * 10, y: middle.y },
      ]);
    }
    await touch('touchEnd', []);
    await page.waitForFunction(zoom => document.querySelector('pc-viewport output').textContent !== zoom, zoom1);
    const parse = text => Number.parseFloat(text.replace(',', '.'));
    assert.ok(parse(await zoomText(page)) > parse(zoom1) * 1.5, 'the pinch zoomed in');
    // A pinch is not a click: nothing was picked.
    assert.deepEqual(await events(page, 'pick'), []);
    await context.close();
  });

  it('pans by dragging, with Space held, and with the middle button', async () => {
    const { page, context } = await openEditor();
    await button(page, 'Source').click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').mode === 'source');
    await button(page, 'Taille réelle (100 %)').click();
    const box = await paneBox(page);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const at = await sourcePixelAt(page, x, y);

    // Plain drag.
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 20, y + 10, { steps: 4 });
    await page.mouse.up();
    assert.deepEqual(await events(page, 'pick'), [], 'a drag is not a click');
    assert.deepEqual(await sourcePixelAt(page, x, y), [at[0] - 20, at[1] - 10]);

    // Space and drag (with the pointer over the stage, the document follows the Space key).
    await page.keyboard.down('Space');
    await page.waitForFunction(() => document.querySelector('pc-viewport .pc-viewport__stage').classList.contains('is-pan-ready'));
    await page.mouse.down();
    await page.mouse.move(x - 10, y, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Space');
    assert.deepEqual(await sourcePixelAt(page, x, y), [at[0] - 10, at[1] - 10]);
    assert.deepEqual(await events(page, 'pick'), [], 'a Space click does not pick');

    // Middle button.
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(x, y + 30, { steps: 3 });
    await page.mouse.up({ button: 'middle' });
    assert.deepEqual(await sourcePixelAt(page, x, y), [at[0] - 10, at[1] - 40]);
    assert.deepEqual(await events(page, 'pick'), []);
    await context.close();
  });

  it('moves the before/after divider with the pointer and the keyboard', async () => {
    const { page, context } = await openEditor();
    const divider = page.locator('pc-viewport .pc-viewport__divider');
    assert.equal(await dividerValue(page), '50');
    const box = await paneBox(page);
    const handle = await divider.boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 40);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.25, handle.y + 40, { steps: 5 });
    await page.mouse.up();
    assert.equal(await dividerValue(page), '25');
    assert.equal(await divider.getAttribute('role'), 'slider');
    await divider.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await dividerValue(page), '27');
    await page.keyboard.press('Shift+ArrowRight');
    assert.equal(await dividerValue(page), '37');
    await page.keyboard.press('End');
    assert.equal(await dividerValue(page), '100');
    await page.keyboard.press('Home');
    assert.equal(await dividerValue(page), '0');
    // The drag of the divider did not pick or pan.
    assert.deepEqual(await events(page, 'pick'), []);
    await context.close();
  });

  it('draws the grid over the source and the result on demand', async () => {
    const { page, context } = await openEditor();
    await button(page, 'Source').click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').mode === 'source');
    // The canvas is redrawn by the render that follows a change: wait for it (the prop changes first).
    const snapshot = async () => {
      await settle(page);
      return page.evaluate(() => document.querySelector('pc-viewport canvas').toDataURL());
    };
    const plain = await snapshot();
    await page.getByRole('button', { name: 'Grille', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').showGrid === true);
    await settle(page);
    const gridded = await snapshot();
    assert.notEqual(plain, gridded);
    assert.equal((await events(page, 'view')).at(-1).showGrid, true);
    await page.getByRole('button', { name: 'Résultat' }).click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').mode === 'result');
    const resultGrid = await snapshot();
    await page.getByRole('button', { name: 'Grille', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').showGrid === false);
    assert.notEqual(resultGrid, await snapshot());
    await context.close();
  });

  it('picks colours: hover reads coordinates and colour, click emits pcPickColor', async () => {
    const { page, context } = await openEditor();
    await button(page, 'Source').click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').mode === 'source');
    const box = await paneBox(page);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const [px, py] = await sourcePixelAt(page, x, y);
    // With the cell of the result the source pixel falls in.
    assert.match(await readout(page), /^Source · x \d+, y \d+ · cellule \d+, \d+ · #[0-9A-F]{6} · rgb\(\d+, \d+, \d+\)/);
    await page.mouse.click(x, y);
    const [pick] = await events(page, 'pick');
    assert.equal(pick.target, 'source');
    assert.deepEqual([pick.x, pick.y], [px, py]);
    const cell = await page.evaluate(
      ([cx, cy]) => {
        const { grid } = document.querySelector('pc-viewport');
        return { x: Math.floor((cx + 0.5 - grid.offsetX) / grid.pixelSize), y: Math.floor((cy + 0.5 - grid.offsetY) / grid.pixelSize) };
      },
      [px, py],
    );
    assert.deepEqual(pick.cell, cell);
    const expected = await page.evaluate(
      ([cx, cy]) => {
        const { source } = document.querySelector('pc-viewport');
        const i = (cy * source.width + cx) * 4;
        return [source.data[i], source.data[i + 1], source.data[i + 2]];
      },
      [px, py],
    );
    assert.deepEqual(pick.rgb, expected);
    assert.equal(pick.paletteIndex, undefined);

    // On the result: logical pixel coordinates and a palette index.
    await button(page, 'Résultat').click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').mode === 'result');
    await page.mouse.move(x, y);
    await page.mouse.click(x, y);
    const picks = await events(page, 'pick');
    const result = picks.at(-1);
    assert.equal(result.target, 'result');
    assert.ok(result.x >= 0 && result.x < 28 && result.y >= 0 && result.y < 28, JSON.stringify(result));
    assert.equal(typeof result.paletteIndex, 'number');
    const fromEngine = await page.evaluate(({ x: rx, y: ry }) => {
      const { result: processed } = document.querySelector('pc-viewport');
      const i = ry * processed.gridWidth + rx;
      return { index: processed.indices[i], rgb: [...processed.image.data.slice(i * 4, i * 4 + 3)] };
    }, result);
    assert.equal(result.paletteIndex, fromEngine.index);
    assert.deepEqual(result.rgb, fromEngine.rgb);

    // Outside the image: nothing to read, nothing to pick.
    const before = (await events(page, 'pick')).length;
    await page.mouse.click(box.x + 3, box.y + 3);
    assert.equal((await events(page, 'pick')).length, before);
    await context.close();
  });

  it('is usable with the keyboard', async () => {
    const { page, context } = await openEditor();
    await button(page, 'Source').click();
    await page.waitForFunction(() => document.querySelector('pc-viewport').mode === 'source');
    // The toolbar buttons are reached with Tab and activated with Enter.
    await button(page, 'Zoom avant').focus();
    const zoom = await zoomText(page);
    await page.keyboard.press('Enter');
    await page.waitForFunction(before => document.querySelector('pc-viewport output').textContent !== before, zoom);

    const stage = page.locator('pc-viewport .pc-viewport__stage');
    await stage.focus();
    await page.keyboard.press('1');
    assert.equal(await zoomText(page), '100 %');
    await page.keyboard.press('ArrowRight');
    const first = await readout(page);
    // The first arrow key puts the pixel cursor at the centre of the view, the next ones move it.
    assert.match(first, /Source · x 120, y 120/);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    assert.match(await readout(page), /Source · x 121, y 121/);
    await page.keyboard.press('Enter');
    const [pick] = await events(page, 'pick');
    assert.deepEqual([pick.x, pick.y], [121, 121]);
    await page.keyboard.press('+');
    assert.equal(await zoomText(page), '200 %');
    await page.keyboard.press('-');
    await page.keyboard.press('0');
    assert.notEqual(await zoomText(page), '100 %');
    assert.equal(await page.locator('pc-viewport .pc-viewport__status').getAttribute('aria-live'), 'polite');
    await context.close();
  });

  it('releases its observer and listeners when it is disconnected', async () => {
    const { page, context, errors } = await openEditor();
    // Hover the stage (the document follows Space then), press a pan gesture, then remove the whole editor.
    const box = await paneBox(page);
    await page.mouse.move(box.x + 50, box.y + 50);
    // keydown and keyup, followed while the pointer is over the stage.
    assert.equal((await page.evaluate(() => window.__held)).listeners, 2, 'listeners while the pointer is over the stage');
    assert.ok((await page.evaluate(() => window.__held)).observers >= 1);
    await page.mouse.down();
    await page.evaluate(() => document.querySelector('pc-editor').remove());
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => window.__held), { observers: 0, listeners: 0 });
    assert.deepEqual(errors, []);
    await context.close();
  });
});
