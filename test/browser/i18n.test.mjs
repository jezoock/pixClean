// Browser tests of the languages of the production build: `locale="auto"` follows the browser, the `locale` prop
// switches the whole editor (its panels included) at once, `messages` overrides some messages, and no French text is
// left in the English UI. Run `npm run build` first.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const wwwDir = join(resolve(fileURLToPath(import.meta.url), '../../..'), 'www');
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

/** Waits for the engine, then for the render of the last change (Stencil renders on the next animation frame). */
const settle = page =>
  page.evaluate(async () => {
    await document.querySelector('pc-editor').getResult();
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });

/** Every text of the editor a user can see or hear: the text nodes, and the labels, titles, hints and placeholders. */
const texts = page =>
  page.evaluate(() => {
    const editor = document.querySelector('pc-editor');
    const out = [];
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent.trim();
      if (text && !walker.currentNode.parentElement.closest('style, script')) out.push(text);
    }
    for (const element of editor.querySelectorAll('*')) {
      for (const name of ['aria-label', 'aria-valuetext', 'label', 'hint', 'title', 'placeholder']) {
        const value = element.getAttribute(name);
        if (value) out.push(value);
      }
    }
    return out;
  });

/** The sample sprite button is being removed in another change: it is not translated. */
const UNTRANSLATED = ['Sprite de test'];

describe('languages', () => {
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

  async function open(locale) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale });
    const page = await context.newPage();
    page.on('console', message => message.type() === 'error' && errors.push(message.text()));
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.waitForSelector('pc-editor.hydrated');
    await page.getByRole('button', { name: 'Sprite de test' }).click();
    await page.waitForSelector('pc-palette .pc-palette__swatch');
    await page.getByRole('button', { name: /^(Detect the grid|Détecter la grille)$/ }).click();
    await settle(page);
    return { page, context };
  }

  it('follows the language of the browser (auto), in English for a language it does not know', async () => {
    for (const [browserLocale, lang, apply] of [
      ['en-US', 'en', 'Undo'],
      ['fr-CA', 'fr', 'Défaire'],
      ['de-DE', 'en', 'Undo'],
    ]) {
      const { page, context } = await open(browserLocale);
      assert.equal(await page.getAttribute('pc-editor', 'lang'), lang, browserLocale);
      assert.equal(await page.locator('pc-editor .pc-editor__actions ds-trigger').first().textContent(), apply, browserLocale);
      await context.close();
    }
  });

  it('shows the whole UI in English, panels included, with no French text left', async () => {
    const { page, context } = await open('en-US');
    for (const text of ['Grid & anti-mixels', 'Detect the grid', 'Colour source', 'Export the PNG', 'Hover the image to read the colour of a pixel.']) {
      assert.ok(await page.getByText(text, { exact: true }).first().isVisible(), text);
    }
    assert.match(await page.textContent('[data-testid=detection]'), /Size 8 px · offset 3 \/ 2.*Confidence \d+%/);
    assert.match(await page.locator('pc-palette .pc-palette__swatch').first().getAttribute('aria-label'), /^#[0-9A-F]{6}$/);
    const french = (await texts(page)).filter(text => !UNTRANSLATED.includes(text) && /[éèàêçùâîôœ’«»]|\b(des?|du|la|le|les|une?|et|pour)\b/i.test(text));
    assert.deepEqual(french, []);
    await context.close();
  });

  it('switches the language at once when `locale` changes, in every panel', async () => {
    const { page, context } = await open('en-US');
    await page.evaluate(() => (document.querySelector('pc-editor').locale = 'fr'));
    await settle(page);
    assert.equal(await page.getAttribute('pc-editor', 'lang'), 'fr');
    for (const text of ['Grille & anti-mixels', 'Détecter la grille', 'Source des couleurs', 'Exporter le PNG', 'Survolez l’image pour lire la couleur d’un pixel.']) {
      assert.ok(await page.getByText(text, { exact: true }).first().isVisible(), text);
    }
    assert.match(await page.textContent('[data-testid=detection]'), /Taille 8 px · décalage 3 \/ 2.*Confiance \d+\s%/);
    // The selects show their option in the new language.
    assert.equal((await page.locator('[data-select=sampling] .ds-select__label').textContent()).trim(), 'Couleur dominante');
    // And back.
    await page.evaluate(() => (document.querySelector('pc-editor').locale = 'en'));
    await settle(page);
    assert.equal((await page.locator('[data-select=sampling] .ds-select__label').textContent()).trim(), 'Dominant colour');
    await context.close();
  });

  it('takes messages of the host over those of the language', async () => {
    const { page, context } = await open('en-US');
    await page.evaluate(() => {
      document.querySelector('pc-editor').messages = { 'editor.undo': 'Step back', 'palette.colors': 'Inks', 'palette.colorCount': { one: '{count} ink', other: '{count} inks' } };
    });
    await settle(page);
    assert.equal(await page.locator('pc-editor .pc-editor__actions ds-trigger').first().textContent(), 'Step back');
    assert.equal(await page.textContent('pc-palette .pc-palette__title'), 'Inks');
    assert.match(await page.evaluate(() => document.querySelector('pc-palette ds-badge').label), /^\d+ inks$/);
    await context.close();
  });
});
