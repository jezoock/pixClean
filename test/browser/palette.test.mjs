// Browser tests of <pc-palette> in the editor, in the production build (www/, the dev page): the source switch (automatic,
// host palette, imported file), the colour count, the swatches with their states, the edits (recolour, lock, delete,
// reset, merge, add), the highlight of the pixels of a colour in the view, the eyedropper and the keyboard.
// Run `npm run build` first.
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

// A palette of the host: the colours of the test sprite are near these.
const HOST_PALETTE = [
  '#1a1c2c',
  '#5d275d',
  '#b13e53',
  '#ef7d57',
  '#ffcd75',
  '#a7f070',
  '#38b764',
  '#257179',
  '#29366f',
  '#3b5dc9',
  '#41a6f6',
  '#73eff7',
  '#f4f4f4',
  '#94b0c2',
  '#566c86',
  '#333c57',
];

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

/** Opens the editor (with a host palette when given) and loads the test sprite; records the errors of the page. */
async function openEditor({ hostPalette, viewport = { width: 1280, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'fr-FR' });
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('console', message => message.type() === 'error' && errors.push(`console: ${message.text()}`));
  page.on('pageerror', error => errors.push(`page error: ${error.message}`));
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()}`));
  await page.goto(url);
  await page.waitForSelector('pc-editor.hydrated');
  await page.waitForSelector('pc-palette.hydrated');
  if (hostPalette) await page.evaluate(palette => (document.querySelector('pc-editor').hostPalette = palette), hostPalette);
  await loadSampleSprite(page);
  // The engine runs in a worker: wait for the result.
  await page.evaluate(() => document.querySelector('pc-editor').getResult());
  await page.waitForSelector('pc-palette .pc-palette__swatch');
  return { page, context, errors };
}

/**
 * Waits for the engine (it runs in a worker: `getResult()` resolves once the pending work is done), then for Stencil to
 * render what the last interaction changed (it renders on the next animation frame).
 */
const settle = page =>
  page.evaluate(async () => {
    await document.querySelector('pc-editor').getResult();
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
const swatches = page => page.locator('pc-palette .pc-palette__swatch');
/** The accessible names of the swatches, in order (`#RRGGBB[, state…]`). */
const names = async page => {
  await settle(page);
  return swatches(page).evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
};
const hexes = async page => (await names(page)).map(name => name.split(',')[0]);
const trigger = (page, name) => page.locator('pc-palette ds-trigger').filter({ hasText: name });
const highlight = async page => {
  await settle(page);
  return page.evaluate(() => document.querySelector('pc-viewport').highlightIndex ?? null);
};
/** Waits until the focus is on an element of the palette (it moves after the render the action causes). */
const focusIn = (page, selector) => page.waitForFunction(sel => document.activeElement?.matches(sel), selector);
const select = async (page, index) => {
  await swatches(page).nth(index).click();
  await settle(page);
};
const dialog = (page, kind) => page.locator(`pc-palette ds-modal[data-dialog="palette-${kind}"]`);
/** Fills the hex field of the colour dialog that is open and confirms with Enter. */
const setHex = async (page, value) => {
  const input = page.locator('pc-palette ds-modal .pc-palette__hex');
  await input.fill(value);
  await input.press('Enter');
  await settle(page);
};
/** Opens the dialog to edit the selected colour, and gives it a new value. */
const editSelected = async (page, value) => {
  await trigger(page, 'Modifier').click();
  await dialog(page, 'edit').waitFor();
  await setHex(page, value);
  await dialog(page, 'edit').waitFor({ state: 'detached' });
  await settle(page);
};
/** Clicks the confirm button of the dialog that is open. */
const confirm = async (page, kind) => {
  await dialog(page, kind).locator('[data-dialog-confirm]').click();
  await dialog(page, kind).waitFor({ state: 'detached' });
  await settle(page);
};

/** Whether the element on top at the centre of the Add button is the button itself (no tooltip or bubble covers it). */
const addButtonUncovered = page =>
  page.evaluate(() => {
    const button = document.querySelector('pc-palette [data-action="add"]');
    // The panel may have scrolled to the swatch: bring the button into view (this keeps the focus), then see what is on it.
    button.scrollIntoView({ block: 'center' });
    const box = button.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return button.contains(top);
  });
/** The accessible name of the element that has the focus. */
const focusedLabel = page => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent.trim());

describe('<pc-palette> in the editor', () => {
  it('keeps the focus on the colour it acts on: the added one, the edited one, the next one after a delete', async () => {
    const { page, context, errors } = await openEditor();
    // Added: the focus is on the new swatch, and no tooltip covers the Add button.
    await trigger(page, 'Ajouter une couleur').click();
    await dialog(page, 'add').waitFor();
    await setHex(page, '#00ffff');
    await dialog(page, 'add').waitFor({ state: 'detached' });
    await focusIn(page, '.pc-palette__swatch[aria-label^="#00FFFF"]');
    await settle(page);
    assert.match(await focusedLabel(page), /^#00FFFF, ajoutée/);
    assert.equal(await addButtonUncovered(page), true);
    // Edited: the focus returns to the same swatch, with its new colour.
    await editSelected(page, '#ff00ff');
    await focusIn(page, '.pc-palette__swatch[aria-label^="#FF00FF"]');
    assert.equal(await addButtonUncovered(page), true);
    // Deleted (a swatch in the middle): the focus goes to the swatch that took its place.
    await select(page, 4);
    const before = await hexes(page);
    await trigger(page, 'Supprimer').click();
    await confirm(page, 'delete');
    await focusIn(page, '.pc-palette__swatch');
    const after = await hexes(page);
    assert.equal(after.length, before.length - 1);
    assert.equal((await focusedLabel(page)).split(',')[0], after[4]);
    assert.equal(await addButtonUncovered(page), true);
    // Deleted (the last swatch): the focus goes to the new last one.
    await select(page, 15);
    await trigger(page, 'Supprimer').click();
    await confirm(page, 'delete');
    await focusIn(page, '.pc-palette__swatch');
    const rest = await hexes(page);
    assert.equal((await focusedLabel(page)).split(',')[0], rest.at(-1));
    assert.deepEqual(errors, []);
    await context.close();
  });

  it('fills the palette region with the colours of the image, with French labels and no error', async () => {
    const { page, context, errors } = await openEditor();
    const region = page.locator('pc-editor [data-region="palette"]');
    assert.equal(await region.locator('pc-palette').count(), 1);
    assert.equal(await swatches(page).count(), 16);
    for (const label of ['Source des couleurs', 'Nombre de couleurs', 'Importer une palette', 'Ajouter une couleur']) {
      assert.ok((await region.getByText(label).count()) > 0, label);
    }
    assert.match((await names(page))[0], /^#[0-9A-F]{6}$/);
    // The other regions keep their own components.
    assert.equal(await page.locator('pc-editor [data-region="grid"] pc-grid-settings').count(), 1);
    assert.equal(await page.locator('pc-editor [data-region="export"] pc-export-settings').count(), 1);
    assert.equal(await page.locator('pc-editor [data-region="palette"] pc-grid-settings, pc-editor [data-region="palette"] pc-export-settings').count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });

  it('uses the host palette by default, and switches to automatic colours and back', async () => {
    const { page, context, errors } = await openEditor({ hostPalette: HOST_PALETTE });
    const select_ = page.locator('pc-palette ds-select[data-source] select');
    assert.equal(await select_.inputValue(), 'host');
    // The box shows it too, though the host palette came after the first render.
    await page.waitForFunction(() => document.querySelector('pc-palette ds-select[data-source] .ds-select__label')?.textContent === 'Palette fournie');
    const hostHexes = await hexes(page);
    assert.ok(hostHexes.length > 0 && hostHexes.length <= HOST_PALETTE.length);
    assert.ok(
      hostHexes.every(hex => HOST_PALETTE.includes(hex.toLowerCase())),
      'only colours of the host palette',
    );
    await select_.selectOption('auto');
    await settle(page);
    assert.equal(await page.locator('pc-palette ds-select[data-source] .ds-select__label').textContent(), 'Automatique');
    assert.equal(await swatches(page).count(), 16);
    assert.ok((await hexes(page)).some(hex => !HOST_PALETTE.includes(hex.toLowerCase())));
    await select_.selectOption('host');
    await settle(page);
    assert.deepEqual(await hexes(page), hostHexes);
    assert.deepEqual(errors, []);
    await context.close();
  });

  it('offers no host palette when the host gave none', async () => {
    const { page, context } = await openEditor();
    const disabled = value => page.locator(`pc-palette ds-select[data-source] option[value="${value}"]`).evaluate(option => option.disabled);
    assert.equal(await disabled('host'), true);
    assert.equal(await disabled('seeded'), true);
    assert.equal(await disabled('auto'), false);
    await context.close();
  });

  it('changes the colour count with the range, and the count badge follows', async () => {
    const { page, context } = await openEditor();
    const range = page.locator('pc-palette ds-range input');
    await range.fill('6');
    await settle(page);
    assert.equal(await swatches(page).count(), 6);
    assert.equal(await page.locator('pc-palette .pc-palette__value').textContent(), '6');
    assert.match(await page.locator('pc-palette .pc-palette__heading ds-badge').first().textContent(), /6/);
    await range.fill('10');
    await settle(page);
    assert.equal(await swatches(page).count(), 10);
    await context.close();
  });

  it('limits a host palette to the colour count only when asked', async () => {
    const { page, context } = await openEditor({ hostPalette: HOST_PALETTE });
    const range = page.locator('pc-palette ds-range input');
    assert.equal(await range.isDisabled(), true);
    const all = await swatches(page).count();
    await page.locator('pc-palette ds-toggle').click();
    await settle(page);
    assert.equal(await range.isDisabled(), false);
    await range.fill('3');
    await settle(page);
    assert.equal(await swatches(page).count(), 3);
    assert.ok(all > 3);
    await context.close();
  });

  it('shows the usage of each colour as a percentage, and in the tooltip', async () => {
    const { page, context } = await openEditor();
    const percents = await page.locator('pc-palette .pc-palette__percent').allTextContents();
    assert.equal(percents.length, 16);
    assert.ok(
      percents.every(text => /^(< )?\d+(,\d)?\s%$/.test(text.replace(/\u00a0/g, ' '))),
      percents.join('|'),
    );
    await swatches(page).nth(0).hover();
    const message = page.locator('pc-palette ds-tooltip [slot="message"]').first();
    await message.waitFor({ state: 'visible' });
    assert.match(await message.textContent(), /\d+ pixels?, /);
    await context.close();
  });

  it('highlights the pixels of a colour in the view while its swatch is hovered or focused', async () => {
    const { page, context } = await openEditor();
    assert.equal(await highlight(page), null);
    await swatches(page).nth(3).hover();
    assert.equal(await highlight(page), 3);
    await page.mouse.move(700, 450);
    assert.equal(await highlight(page), null);
    // The keyboard does the same.
    await swatches(page).nth(0).focus();
    assert.equal(await highlight(page), 0);
    await page.keyboard.press('ArrowRight');
    assert.equal(await highlight(page), 1);
    await swatches(page).nth(1).blur();
    assert.equal(await highlight(page), null);
    // Pixels outside the colour are dimmed: the result canvas is darker over the veil.
    await swatches(page).nth(5).hover();
    await settle(page);
    const dimmed = await page.evaluate(() => {
      const canvas = document.querySelector('pc-viewport canvas');
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let bright = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i] + data[i + 1] + data[i + 2] > 450) bright++;
      return bright;
    });
    await page.mouse.move(700, 450);
    await settle(page);
    const normal = await page.evaluate(() => {
      const canvas = document.querySelector('pc-viewport canvas');
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let bright = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i] + data[i + 1] + data[i + 2] > 450) bright++;
      return bright;
    });
    assert.ok(dimmed < normal, `${dimmed} bright pixels while highlighted, ${normal} otherwise`);
    await context.close();
  });

  it('edits a colour in a dialog, shows it as edited, and resets it after a confirmation', async () => {
    const { page, context, errors } = await openEditor();
    await select(page, 0);
    assert.equal(await page.locator('pc-palette .pc-palette__inspector').count(), 1);
    // The inspector has no inline editor any more.
    assert.equal(await page.locator('pc-palette .pc-palette__inspector .pc-palette__hex').count(), 0);
    await editSelected(page, '#ff0066');
    assert.equal((await names(page))[0], '#FF0066, modifiée');
    assert.equal(await page.locator('pc-palette .pc-palette__inspector ds-badge', { hasText: 'Modifiée' }).count(), 1);
    // The result really uses it.
    assert.equal(await page.evaluate(() => document.querySelector('pc-viewport').result.palette.some(entry => entry.hex.toLowerCase() === '#ff0066')), true);
    // The focus went to the edited swatch.
    await focusIn(page, '.pc-palette__swatch[aria-label^="#FF0066"]');
    // Reset asks first: Escape keeps the edit, the confirm button resets.
    await trigger(page, 'Réinitialiser').click();
    await dialog(page, 'reset').waitFor();
    assert.match(await dialog(page, 'reset').locator('h2').textContent(), /Réinitialiser la couleur #FF0066/);
    await page.keyboard.press('Escape');
    await dialog(page, 'reset').waitFor({ state: 'detached' });
    assert.equal((await names(page))[0], '#FF0066, modifiée');
    await trigger(page, 'Réinitialiser').click();
    await confirm(page, 'reset');
    assert.doesNotMatch((await names(page))[0], /modifiée/);
    assert.deepEqual(errors, []);
    await context.close();
  });

  it('refuses an invalid hex colour in the dialog, and takes the colour of the picker', async () => {
    const { page, context } = await openEditor();
    await select(page, 1);
    const before = await names(page);
    await trigger(page, 'Modifier').click();
    await dialog(page, 'edit').waitFor();
    const hex = page.locator('pc-palette ds-modal .pc-palette__hex');
    // The field starts with the colour, selected.
    assert.equal((await hex.inputValue()).toUpperCase(), before[1].split(',')[0]);
    await setHex(page, 'rouge');
    assert.match(await dialog(page, 'edit').locator('.pc-dialog__error').textContent(), /#RRGGBB/);
    assert.equal(await dialog(page, 'edit').count(), 1);
    assert.deepEqual(await names(page), before);
    // The picker and the field follow each other.
    await page.locator('pc-palette ds-modal .pc-palette__picker').fill('#00ff88');
    assert.equal((await hex.inputValue()).toUpperCase(), '#00FF88');
    await hex.fill('#112233');
    assert.equal(await page.locator('pc-palette ds-modal .pc-palette__picker').inputValue(), '#112233');
    await page.locator('pc-palette ds-modal .pc-palette__picker').fill('#00ff88');
    await confirm(page, 'edit');
    assert.equal((await names(page))[1], '#00FF88, modifiée');
    await context.close();
  });

  it('locks and unlocks a colour, with the state on the swatch and the button', async () => {
    const { page, context } = await openEditor();
    await select(page, 2);
    await trigger(page, 'Verrouiller').click();
    await settle(page);
    assert.match((await names(page))[2], /verrouillée/);
    assert.equal(await swatches(page).nth(2).locator('.pc-palette__mark.--lock').count(), 1);
    await trigger(page, 'Déverrouiller').click();
    await settle(page);
    assert.doesNotMatch((await names(page))[2], /verrouillée/);
    await context.close();
  });

  it('deletes a colour after a confirmation, lists it as removed, and brings it back', async () => {
    const { page, context } = await openEditor();
    const all = await hexes(page);
    await select(page, 4);
    await trigger(page, 'Supprimer').click();
    await dialog(page, 'delete').waitFor();
    const modal = dialog(page, 'delete').locator('[role=dialog]');
    assert.equal(await modal.getAttribute('aria-modal'), 'true');
    assert.match(await dialog(page, 'delete').locator('h2').textContent(), new RegExp(all[4]));
    // The focus starts on the safe button, and stays in the dialog with Tab.
    await focusIn(page, '[data-dialog-cancel]');
    await page.keyboard.press('Tab');
    await focusIn(page, '[data-dialog-confirm]');
    await page.keyboard.press('Tab');
    await focusIn(page, '[data-dialog-cancel]');
    // Cancelling changes nothing, and the focus goes back to the button.
    await page.keyboard.press('Escape');
    await dialog(page, 'delete').waitFor({ state: 'detached' });
    await focusIn(page, '[data-action] , ds-trigger');
    assert.equal(await swatches(page).count(), 16);
    await trigger(page, 'Supprimer').click();
    await confirm(page, 'delete');
    await focusIn(page, '.pc-palette__swatch');
    assert.equal(await swatches(page).count(), 15);
    const retired = page.locator('pc-palette .pc-palette__retired-item');
    assert.equal(await retired.count(), 1);
    assert.match(await retired.textContent(), new RegExp(`${all[4]}\\s*supprimée`));
    await retired.locator('ds-trigger').click();
    await settle(page);
    assert.equal(await swatches(page).count(), 16);
    assert.equal(await page.locator('pc-palette .pc-palette__retired-item').count(), 0);
    await context.close();
  });

  it('merges a colour into another by choosing two swatches, and Escape cancels the merge', async () => {
    const { page, context } = await openEditor();
    await select(page, 3);
    const [, , , from] = await hexes(page);
    await trigger(page, 'Fusionner dans').click();
    const message = page.locator('pc-palette .pc-palette__message.--merge');
    await message.waitFor();
    await focusIn(page, '.pc-palette__swatch.is-merge-source');
    assert.match(await message.textContent(), new RegExp(from));
    // Escape cancels (the first one may only close the bubble of the swatch, which is shown for the focus).
    // A person presses again, after the first press, when the merge is still there.
    for (let attempt = 0; attempt < 3 && (await message.count()); attempt++) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }
    await message.waitFor({ state: 'detached' });
    assert.equal(await swatches(page).count(), 16);
    // Again, and this time choose the destination with the keyboard.
    await trigger(page, 'Fusionner dans').click();
    await focusIn(page, '.pc-palette__swatch.is-merge-source');
    await swatches(page).nth(0).focus();
    await page.keyboard.press('Enter');
    await settle(page);
    assert.equal(await swatches(page).count(), 15);
    assert.match(await page.locator('pc-palette .pc-palette__retired-item').textContent(), new RegExp(`${from}\\s*fusionnée dans`));
    await context.close();
  });

  it('adds a colour in a dialog: it is selected, counted, editable, and can be deleted again', async () => {
    const { page, context } = await openEditor();
    const range = page.locator('pc-palette ds-range input');
    await trigger(page, 'Ajouter une couleur').click();
    await dialog(page, 'add').waitFor();
    // The colour starts as a mid grey, and nothing is added until the dialog is confirmed (or when it is cancelled).
    assert.equal((await page.locator('pc-palette ds-modal .pc-palette__hex').inputValue()).toUpperCase(), '#808080');
    await page.keyboard.press('Escape');
    await dialog(page, 'add').waitFor({ state: 'detached' });
    assert.equal(await swatches(page).count(), 16);
    await trigger(page, 'Ajouter une couleur').click();
    await dialog(page, 'add').waitFor();
    await setHex(page, '#00ffff');
    await dialog(page, 'add').waitFor({ state: 'detached' });
    await focusIn(page, '.pc-palette__swatch');
    await settle(page);
    assert.equal(await swatches(page).count(), 17);
    // The budget went up by one.
    assert.equal(await range.inputValue(), '17');
    const added = swatches(page).filter({ has: page.locator('.pc-palette__mark.--added') });
    assert.equal(await added.count(), 1);
    assert.equal(await added.getAttribute('aria-pressed'), 'true');
    assert.match(await added.getAttribute('aria-label'), /^#00FFFF, ajoutée/);
    // Edit it, then delete it.
    await editSelected(page, '#ff00ff');
    assert.match(await added.getAttribute('aria-label'), /^#FF00FF, ajoutée/);
    await trigger(page, 'Supprimer').click();
    await confirm(page, 'delete');
    assert.equal(await swatches(page).count(), 16);
    assert.equal(await page.locator('pc-palette .pc-palette__retired-item').count(), 0);
    await context.close();
  });

  it('asks before undoing all the edits, and exports the palette below that button', async () => {
    const { page, context } = await openEditor();
    await select(page, 0);
    await editSelected(page, '#ff0066');
    const resetAll = page.locator('pc-palette [data-action="reset-all"]');
    await resetAll.click();
    await dialog(page, 'resetAll').waitFor();
    await page.keyboard.press('Escape');
    await dialog(page, 'resetAll').waitFor({ state: 'detached' });
    assert.equal((await names(page))[0], '#FF0066, modifiée');
    // The export of the palette is in the panel, right below the button.
    const below = await page.evaluate(() => {
      const button = document.querySelector('pc-palette [data-action="reset-all"]');
      const exporter = document.querySelector('pc-palette .pc-palette__export');
      return { sameParent: button.parentElement === exporter.parentElement, next: button.nextElementSibling === exporter };
    });
    assert.deepEqual(below, { sameParent: true, next: true });
    assert.equal(await page.locator('pc-export-settings').getByText('Format de palette').count(), 0);
    await page.evaluate(() => {
      window.exports = [];
      document.querySelector('pc-editor').addEventListener('pcExport', event => {
        // The host takes the file: the page downloads nothing.
        event.preventDefault();
        window.exports.push({ filename: event.detail.filename, kind: event.detail.kind, text: event.detail.data });
      });
    });
    await page.getByLabel('Format de palette').selectOption('hex');
    await page.getByRole('button', { name: 'Exporter la palette' }).click();
    const [file] = await page.evaluate(() => window.exports);
    assert.deepEqual({ filename: file.filename, kind: file.kind }, { filename: 'pixelclean.hex', kind: 'hex' });
    // It holds the palette as edited.
    assert.match(file.text, /ff0066/i);
    await resetAll.click();
    await confirm(page, 'resetAll');
    assert.doesNotMatch((await names(page))[0], /modifiée/);
    assert.equal(await resetAll.count(), 0);
    await context.close();
  });

  it('selects the swatch of the pixel picked with the eyedropper of the view', async () => {
    const { page, context } = await openEditor();
    await page.getByRole('button', { name: 'Résultat', exact: true }).click();
    await settle(page);
    const box = await page.locator('pc-viewport .pc-viewport__pane').first().boundingBox();
    for (const [fx, fy] of [
      [0.5, 0.52],
      [0.38, 0.45],
      [0.5, 0.2],
    ]) {
      await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
      await settle(page);
      const pressed = await swatches(page).evaluateAll(buttons =>
        buttons.map((button, index) => (button.getAttribute('aria-pressed') === 'true' ? index : -1)).filter(index => index >= 0),
      );
      assert.equal(pressed.length, 1, `one swatch is selected after the pick at ${fx}, ${fy}`);
    }
    // Picking a pixel of the source selects the nearest colour.
    await page.getByRole('button', { name: 'Source', exact: true }).click();
    await settle(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.52);
    await settle(page);
    assert.equal(await swatches(page).locator('xpath=self::*[@aria-pressed="true"]').count(), 1);
    await context.close();
  });

  it('moves between swatches with the arrow keys, Home and End, and selects with Enter', async () => {
    const { page, context } = await openEditor();
    // Only one swatch is in the tab order (roving tabindex).
    assert.equal(await swatches(page).evaluateAll(buttons => buttons.filter(button => button.tabIndex === 0).length), 1);
    await swatches(page).nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-swatch')), await swatches(page).nth(2).getAttribute('data-swatch'));
    await page.keyboard.press('ArrowDown');
    assert.notEqual(await page.evaluate(() => document.activeElement?.getAttribute('data-swatch')), await swatches(page).nth(2).getAttribute('data-swatch'));
    await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-swatch')), await swatches(page).nth(15).getAttribute('data-swatch'));
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await settle(page);
    assert.equal(await swatches(page).nth(0).getAttribute('aria-pressed'), 'true');
    await context.close();
  });

  it('imports a palette file as the palette, and says why a bad file is refused', async () => {
    const { page, context, errors } = await openEditor();
    const input = page.locator('pc-palette input[type="file"]');
    await input.setInputFiles({ name: 'trois.hex', mimeType: 'text/plain', buffer: Buffer.from('ff0000\n00ff00\n0000ff\n') });
    await settle(page);
    assert.equal(await page.locator('pc-palette ds-select[data-source] select').inputValue(), 'host');
    assert.ok((await swatches(page).count()) <= 3);
    assert.ok((await hexes(page)).every(hex => ['#FF0000', '#00FF00', '#0000FF'].includes(hex)));
    assert.equal(await page.locator('pc-palette option[value="host"]').textContent(), 'Palette importée');
    await page.waitForFunction(() => document.querySelector('pc-palette ds-select[data-source] .ds-select__label')?.textContent === 'Palette importée');
    await input.setInputFiles({ name: 'cassee.gpl', mimeType: 'text/plain', buffer: Buffer.from('rien') });
    await settle(page);
    assert.match(await page.locator('pc-palette [role="alert"]').textContent(), /n’est pas une palette GPL valide/);
    await input.setInputFiles({ name: 'image.png', mimeType: 'image/png', buffer: Buffer.from('x') });
    await settle(page);
    assert.match(await page.locator('pc-palette [role="alert"]').textContent(), /Format non pris en charge/);
    assert.deepEqual(errors, []);
    await context.close();
  });

  it('keeps its styles inside the editor and renders no id of its own', async () => {
    const { page, context } = await openEditor();
    assert.deepEqual(
      await page.evaluate(() =>
        [...document.querySelectorAll('pc-palette [id]')].map(el => el.id).filter(id => !/^ds-/.test(id) && !/-(control|content|message|hint|error)$/.test(id)),
      ),
      [],
    );
    // No rule outside `pc-editor` styles it, and the host page is untouched.
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgba(0, 0, 0, 0)');
    await context.close();
  });
});
