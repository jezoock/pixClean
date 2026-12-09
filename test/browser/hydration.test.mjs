// Browser tests of the production build: <pc-editor> and the dot-stash components it renders hydrate, with no error and
// no failed request, from the lazy loader (www/, the dev page) and from the custom elements (dist/components/, bundled by
// a Vite host); the theme stays inside the editor. Run `npm run build` first, then `npm run test:browser`.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
const wwwDir = join(root, 'www');
const viteHostDir = join(root, 'test/browser/fixtures/vite-host');
const viteHostOutDir = join(root, 'test-results/vite-host');

const PANEL_TITLES = ['Grille & anti-mixels', 'Palette', 'Export'];
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

/** A static file server for a folder, on a free port. */
async function serve(dir) {
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname)).replace(/^(\.\.[/\\])+/, '');
    const file = join(dir, path.endsWith('/') ? `${path}index.html` : path);
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': MIME_TYPES[extname(file)] ?? 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

/** Opens a page and records its errors: console errors, uncaught exceptions, failed requests and HTTP errors. */
async function openPage(browser, url) {
  const page = await browser.newPage({ locale: 'fr-FR' });
  // Less motion: the transitions of the theme end at once, so the computed colors are the final ones.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('console', message => message.type() === 'error' && errors.push(`console: ${message.text()}`));
  page.on('pageerror', error => errors.push(`page error: ${error.message}`));
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()}`));
  page.on('response', response => response.status() >= 400 && errors.push(`HTTP ${response.status()}: ${response.url()}`));
  await page.goto(url);
  await page.waitForSelector('pc-editor.hydrated');
  // The ds-* components are defined with the editor, and hydrated after their first render.
  await page.waitForFunction(() => [...document.querySelectorAll('pc-editor ds-panel, pc-editor ds-trigger')].every(el => el.classList.contains('hydrated')));
  return { page, errors };
}

/** What the tests check of the rendered editor. */
function readEditor(page) {
  return page.evaluate(() => {
    const editor = document.querySelector('pc-editor');
    return {
      panels: [...editor.querySelectorAll('ds-panel')].map(panel => ({
        title: panel.querySelector('.ds-panel__control')?.textContent.trim(),
        level: panel.querySelector('.ds-panel__title')?.getAttribute('aria-level'),
        expanded: panel.querySelector('.ds-panel__control')?.getAttribute('aria-expanded'),
        region: panel.querySelector('.ds-panel__content [data-region]')?.dataset.region,
      })),
      triggers: [...editor.querySelectorAll('.pc-editor__actions ds-trigger')].map(trigger => ({
        text: trigger.textContent.trim(),
        button: trigger.classList.contains('ds-button'),
        role: trigger.getAttribute('role'),
      })),
      view: !!editor.querySelector('.pc-editor__view[data-region="view"]'),
      ids: [...editor.querySelectorAll('[id]')].map(el => el.id).filter(id => !/^ds-|-(control|content)$/.test(id)),
    };
  });
}

/** The relative luminance of an `rgb()`/`rgba()` color (WCAG 2.2). */
function luminance(color) {
  const [r, g, b] = color
    .match(/[\d.]+/g)
    .slice(0, 3)
    .map(Number)
    .map(channel => channel / 255)
    .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

let browser;

before(async () => {
  assert.ok(existsSync(join(wwwDir, 'build/pixelclean.esm.js')), 'www/ is missing: run `npm run build` first');
  assert.ok(existsSync(join(root, 'dist/components/pc-editor.js')), 'dist/components/ is missing: run `npm run build` first');
  browser = await chromium.launch();
});

after(() => browser?.close());

describe('the lazy loader (www/, production build)', () => {
  let server;
  let url;

  before(async () => ({ server, url } = await serve(wwwDir)));
  after(() => server?.close());

  it('hydrates <pc-editor>, its panels and its actions, with no error', async () => {
    const { page, errors } = await openPage(browser, `${url}/`);
    const editor = await readEditor(page);

    assert.deepEqual(
      editor.panels,
      PANEL_TITLES.map((title, index) => ({ title, level: '2', expanded: 'true', region: ['grid', 'palette', 'export'][index] })),
    );
    assert.deepEqual(
      editor.triggers.map(({ text, button }) => ({ text, button })),
      ['Défaire', 'Rétablir', 'Importer', 'Sprite de test', 'Exporter PNG'].map(text => ({ text, button: true })),
    );
    assert.ok(editor.view, 'the view region is rendered');
    assert.deepEqual(editor.ids, [], 'the editor renders no id of its own');
    assert.deepEqual(errors, []);
    await page.close();
  });

  it('keeps its theme inside the editor, and lets the host override its tokens', async () => {
    const { page, errors } = await openPage(browser, `${url}/`);
    const read = () =>
      page.evaluate(() => {
        const editor = document.querySelector('pc-editor');
        const button = editor.querySelector('ds-trigger.--stl-1');
        return {
          rootToken: getComputedStyle(document.documentElement).getPropertyValue('--ds-color-primary-base'),
          editorToken: getComputedStyle(editor).getPropertyValue('--ds-color-primary-base').trim(),
          html: getComputedStyle(document.documentElement).backgroundColor,
          body: [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color, getComputedStyle(document.body).fontFamily],
          editorBackground: getComputedStyle(editor).backgroundColor,
          buttonBackground: getComputedStyle(button).backgroundColor,
        };
      });

    const styles = await read();
    assert.equal(styles.rootToken, '', 'no token on :root');
    assert.equal(styles.editorToken, '#6c8cff', 'the tokens are on the editor');
    assert.equal(styles.html, 'rgba(0, 0, 0, 0)', 'html keeps its background');
    assert.deepEqual(styles.body, ['rgba(0, 0, 0, 0)', 'rgb(0, 0, 0)', '"Times New Roman"'], 'body keeps the styles of the browser');
    assert.equal(styles.editorBackground, 'rgb(17, 19, 26)');
    assert.equal(styles.buttonBackground, 'rgb(108, 140, 255)');

    // A rule of the host on the editor wins over the theme, whatever the order of the stylesheets.
    await page.addStyleTag({ content: 'pc-editor { --ds-color-primary-base: rgb(13, 148, 136); --pc-editor-background: rgb(1, 2, 3); }' });
    // The colors of the button change with a transition (0.01ms with less motion): wait for its end, 1s at most.
    await page
      .waitForFunction(() => getComputedStyle(document.querySelector('pc-editor ds-trigger.--stl-1')).backgroundColor === 'rgb(13, 148, 136)', null, { timeout: 1000 })
      .catch(() => {});
    const overridden = await read();
    assert.equal(overridden.buttonBackground, 'rgb(13, 148, 136)');
    assert.equal(overridden.editorBackground, 'rgb(1, 2, 3)');
    assert.deepEqual(errors, []);
    await page.close();
  });
});

describe('the custom elements (dist/components/), in a Vite host that uses dot-stash', () => {
  let server;
  let url;

  before(async () => {
    await build({ root: viteHostDir, logLevel: 'warn', build: { outDir: viteHostOutDir, emptyOutDir: true } });
    ({ server, url } = await serve(viteHostOutDir));
  });
  after(() => server?.close());

  it('hydrates <pc-editor> with the ds-* of the host and its own, with no error', async () => {
    const { page, errors } = await openPage(browser, `${url}/`);
    const editor = await readEditor(page);

    assert.deepEqual(
      editor.panels.map(({ title, level }) => ({ title, level })),
      PANEL_TITLES.map(title => ({ title, level: '3' })),
    );
    assert.ok(editor.triggers.every(trigger => trigger.button && trigger.role === 'button'));
    assert.deepEqual(errors, []);
    await page.close();
  });

  it('draws a ds-field readable on the dark theme', async () => {
    const { page, errors } = await openPage(browser, `${url}/`);
    await page.evaluate(() => {
      const field = document.createElement('ds-field');
      field.id = 'readable-field';
      field.setAttribute('label', 'Largeur cible');
      field.setAttribute('hint', 'Synchronisée avec la taille du pixel source.');
      field.innerHTML = '<input type="number" value="28" /><span slot="suffix">px</span>';
      document.querySelector('pc-editor [data-region="grid"]').append(field);
    });
    await page.waitForSelector('#readable-field.hydrated > label');

    const colors = await page.evaluate(() => {
      const field = document.getElementById('readable-field');
      const panel = field.closest('ds-panel');
      const style = element => getComputedStyle(element);
      const input = field.querySelector('input');
      return {
        panel: style(panel).backgroundColor,
        label: style(field.querySelector(':scope > label')).color,
        hint: style(field.querySelector('.ds-field__hint')).color,
        inputText: style(input).color,
        inputBackground: style(input).backgroundColor,
        inputBorder: style(input).borderTopColor,
        suffix: style(field.querySelector('[slot="suffix"]')).color,
        suffixBackground: style(field.querySelector('[slot="suffix"]')).backgroundColor,
      };
    });

    assert.ok(contrast(colors.label, colors.panel) >= 4.5, `label ${colors.label} on ${colors.panel}`);
    assert.ok(contrast(colors.hint, colors.panel) >= 4.5, `hint ${colors.hint} on ${colors.panel}`);
    assert.ok(contrast(colors.inputText, colors.inputBackground) >= 4.5, `input text ${colors.inputText} on ${colors.inputBackground}`);
    assert.ok(luminance(colors.inputBackground) < 0.05, `the input is dark: ${colors.inputBackground}`);
    assert.ok(contrast(colors.inputBorder, colors.inputBackground) >= 3, `input border ${colors.inputBorder} on ${colors.inputBackground}`);
    assert.ok(contrast(colors.suffix, colors.suffixBackground) >= 4.5, `suffix ${colors.suffix} on ${colors.suffixBackground}`);
    assert.deepEqual(errors, []);
    await page.close();
  });
});
