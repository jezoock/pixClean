// End-to-end acceptance pass of the standalone demo, driven like a user would with Playwright (Chromium).
//
//   npm run build && npm run demo:build          (the demo is served from demo-dist/)
//   node scripts/e2e/make-fixtures.mjs           (test/fixtures/e2e/*.png; checked in)
//   node scripts/e2e/run-e2e.mjs [--shots docs/screenshots/2.1.0] [--report <report.json>]
//
// For each locale (fr, en) it imports the realistic non-uniform sprite and the clean x8 one, auto-detects the grid, toggles
// "Whole pixels", goes through the multi-pass modes, opens and closes every accordion, saves / renames / deletes a preset and
// adds / edits / deletes a palette colour through the modals, exports the palette (.gpl/.hex/.pal) and the PNG, undoes /
// redoes, reloads to check the persistence, and watches the console. It also measures the multi-pass quality (unclean cells
// and recovered grid vs the ground truth of the fixture) and the time of a multi-pass run on a 512 x 512 image.
// The result is a JSON report (stdout / --report); the exit code is 1 when a check failed.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { createServer as createViteServer } from 'vite';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
const demoDir = join(root, 'demo-dist');
const fixturesDir = join(root, 'test/fixtures/e2e');
const args = process.argv.slice(2);
const option = name => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const shotsDir = option('--shots') ? resolve(option('--shots')) : undefined;
const reportPath = option('--report') ? resolve(option('--report')) : undefined;
const MIME_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

// ---------------------------------------------------------------------------------------------------------------------
// Engine and catalogs, loaded from the sources (TypeScript) through Vite: the untranslated-string check needs the catalogs,
// the quality figures need `countUncleanCells` (an internal diagnostic), and the timing of the engine alone `processPixelArt`.
const vite = await createViteServer({ root, configFile: false, logLevel: 'error', appType: 'custom', server: { middlewareMode: true } });
const { en } = await vite.ssrLoadModule('/src/i18n/messages/en.ts');
const { fr } = await vite.ssrLoadModule('/src/i18n/messages/fr.ts');
const { countUncleanCells } = await vite.ssrLoadModule('/src/engine/multipass.ts');
const { getMetric } = await vite.ssrLoadModule('/src/engine/color-metric.ts');
const { processPixelArt } = await vite.ssrLoadModule('/src/engine/pipeline.ts');
const { autoDetectGrid } = await vite.ssrLoadModule('/src/engine/grid-detect.ts');
const catalogs = { en, fr };

/** The message of a key, with `{placeholders}` and the plural category for `count`. */
const message = (lang, key, params = {}) => {
  const entry = catalogs[lang][key];
  const template = typeof entry === 'string' ? entry : (entry[new Intl.PluralRules(lang).select(params.count ?? 1)] ?? entry.other);
  return template.replace(/\{(\w+)\}/g, (_, name) => String(params[name]));
};

// ---------------------------------------------------------------------------------------------------------------------
// Report

const report = { checks: [], issues: [], numbers: {}, shots: [] };
let currentLang = '';
function check(name, ok, detail = '') {
  report.checks.push({ lang: currentLang, name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${currentLang || '-'}] ${name}${detail && !ok ? ` — ${detail}` : ''}`);
  return Boolean(ok);
}
/** Runs a step; an exception is a failed check, not the end of the run. */
async function step(name, run) {
  try {
    await run();
  } catch (error) {
    check(name, false, `exception: ${error.message.split('\n').slice(0, 4).join(' / ')}`);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Server and fixtures

const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname;
  try {
    const file = join(demoDir, path.endsWith('/') ? `${path}index.html` : path);
    response.writeHead(200, { 'content-type': MIME_TYPES[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const baseUrl = `http://127.0.0.1:${server.address().port}/index.html`;

const truth = JSON.parse(await readFile(join(fixturesDir, 'sprite-truth.json'), 'utf8'));
const decode = async name => {
  const png = PNG.sync.read(await readFile(join(fixturesDir, name)));
  return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
};
const sources = { nonuniform: await decode('sprite-nonuniform.png'), uniform: await decode('sprite-uniform.png') };
const files = { nonuniform: join(fixturesDir, 'sprite-nonuniform.png'), uniform: join(fixturesDir, 'sprite-uniform.png') };

// ---------------------------------------------------------------------------------------------------------------------
// Page helpers

const browser = await chromium.launch();

/** Waits for the engine, then for Stencil to render the last change (it renders on the next animation frame). */
const settle = page =>
  page.evaluate(async () => {
    await document.querySelector('pc-editor').getResult();
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
const wait = ms => new Promise(done => setTimeout(done, ms));

async function openSession(lang, { viewport = { width: 1440, height: 900 }, context: given, query = `?locale=${lang}` } = {}) {
  const context = given ?? (await browser.newContext({ viewport, deviceScaleFactor: 2, locale: lang === 'fr' ? 'fr-FR' : 'en-US', acceptDownloads: true }));
  const page = await context.newPage();
  const where = () => `[${lang}]`;
  page.on('console', m => ['error', 'warning'].includes(m.type()) && report.issues.push({ lang, kind: `console.${m.type()}`, text: m.text() }));
  page.on('pageerror', e => report.issues.push({ lang, kind: 'pageerror', text: e.message }));
  page.on('requestfailed', r => report.issues.push({ lang, kind: 'requestfailed', text: `${r.url()} ${r.failure()?.errorText ?? ''}` }));
  await page.goto(baseUrl + query);
  await page.waitForSelector('pc-editor.hydrated');
  await page.waitForSelector('pc-grid-settings.hydrated');
  void where;
  return { page, context };
}

const importImage = async (page, file) => {
  await page.setInputFiles('input.pc-editor__file', file);
  await page.waitForFunction(() => document.querySelector('pc-viewport')?.source);
  await settle(page);
};

/** The current result as plain data: grid geometry and the rendered image. */
const snapshot = page =>
  page.evaluate(async () => {
    const detail = await document.querySelector('pc-editor').getResult();
    const { result, options } = detail;
    const { grid } = result;
    return {
      gridWidth: result.gridWidth,
      gridHeight: result.gridHeight,
      grid: {
        kind: grid.kind,
        xs: grid.xs,
        ys: grid.ys,
        cells: grid.cells ? Array.from(grid.cells) : null,
        passes: grid.passes,
        uncleanCells: grid.uncleanCells,
        insertedColumns: grid.insertedColumns,
        insertedRows: grid.insertedRows,
      },
      palette: result.palette.length,
      image: { width: result.image.width, height: result.image.height, data: Array.from(result.image.data) },
      options: {
        metric: options.metric,
        alphaThreshold: options.alphaThreshold,
        pixelSize: options.pixelSize,
        offsetX: options.offsetX,
        offsetY: options.offsetY,
        grid: options.grid,
      },
    };
  });

const status = page => page.locator('[data-testid=multipass-status]').evaluate(el => [...el.querySelectorAll('span')].map(s => s.textContent.trim()));
const options = page => page.evaluate(() => document.querySelector('pc-grid-settings').options);

/** Edges of the truth that the result has an edge within `tolerance` px of, and result edges near no true edge. */
function edgeScore(resultEdges, trueEdges, tolerance = 1) {
  const near = (list, v) => list.some(e => Math.abs(e - v) <= tolerance);
  const inner = list => list.slice(1, -1);
  const recall = inner(trueEdges).filter(e => near(resultEdges, e)).length / inner(trueEdges).length;
  const spurious = inner([...new Set(resultEdges)]).filter(e => !near(trueEdges, e)).length;
  return { recall: Number(recall.toFixed(3)), spurious };
}

/** Fraction of the 48 x 48 cells of the truth that the result reproduces (same transparency, colour within 60 in RGB). */
function cellAccuracy(snap) {
  if (snap.gridWidth !== truth.size || snap.gridHeight !== truth.size) return null;
  let good = 0;
  for (let y = 0; y < truth.size; y++)
    for (let x = 0; x < truth.size; x++) {
      const letter = truth.map[y][x];
      const i = (y * truth.size + x) * 4;
      const alpha = snap.image.data[i + 3];
      if (letter === '.') {
        if (alpha < 128) good++;
        continue;
      }
      if (alpha < 128) continue;
      const color = truth.colors[truth.colorLetters.indexOf(letter)];
      const distance = Math.hypot(snap.image.data[i] - color[0], snap.image.data[i + 1] - color[1], snap.image.data[i + 2] - color[2]);
      if (distance <= 60) good++;
    }
  return Number((good / (truth.size * truth.size)).toFixed(4));
}

/** `uncleanCells` of any geometry with the diagnostic of the engine (uniform grids have none of their own). */
const unclean = (source, snap, tolerance = 0.95) =>
  countUncleanCells(
    source,
    { xs: snap.grid.xs, ys: snap.grid.ys, cells: snap.grid.cells ? Int32Array.from(snap.grid.cells) : null },
    tolerance,
    getMetric(snap.options.metric),
    snap.options.alphaThreshold,
  );

const accordions = page => page.locator('pc-editor .ds-panel__control');
const expandedStates = page => page.locator('pc-editor ds-panel').evaluateAll(panels => panels.map(panel => panel.expanded));

/** Every user-visible string of the editor: text of the leaves, accessible names, tooltips, placeholders. */
const visibleStrings = page =>
  page.evaluate(() => {
    const out = new Set();
    const add = text => {
      const value = (text ?? '').replace(/\s+/g, ' ').trim();
      if (value) out.add(value);
    };
    for (const el of document.querySelectorAll('pc-editor *, ds-modal, ds-toaster *')) {
      if (['SCRIPT', 'STYLE', 'CANVAS'].includes(el.tagName)) continue;
      for (const attribute of ['aria-label', 'title', 'placeholder', 'label', 'hint']) add(el.getAttribute(attribute));
      for (const node of el.childNodes) if (node.nodeType === Node.TEXT_NODE) add(node.textContent);
    }
    return [...out];
  });

/** Layout problems of the page: horizontal scroll, and elements whose content is wider than their box (clipped or overflowing). */
const layoutProblems = page =>
  page.evaluate(() => {
    const problems = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > innerWidth + 1) problems.push(`page scrolls horizontally: ${doc.scrollWidth} > ${innerWidth}`);
    const editor = document.querySelector('pc-editor');
    const box = editor.getBoundingClientRect();
    for (const el of editor.querySelectorAll('*')) {
      if (['CANVAS', 'SCRIPT', 'STYLE', 'OPTION', 'SELECT', 'path', 'svg'].includes(el.tagName) || el.closest('svg') || el.closest('[inert]') || el.closest('ds-select')) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue; // visually hidden text (1 x 1 px) is not an overflow
      const name = `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''}`;
      if (
        el.scrollWidth > el.clientWidth + 1 &&
        el.clientWidth > 0 &&
        style.overflowX !== 'visible' &&
        style.textOverflow !== 'ellipsis' &&
        !el.matches('.pc-viewport__pane, .pc-editor__sidebar')
      )
        problems.push(`${name}: content ${el.scrollWidth}px in a box of ${el.clientWidth}px (${style.overflowX}) "${(el.textContent ?? '').trim().slice(0, 40)}"`);
      if (rect.right > box.right + 1 && rect.left < box.right) problems.push(`${name} sticks out of the editor by ${Math.round(rect.right - box.right)}px`);
    }
    return problems;
  });

// ---------------------------------------------------------------------------------------------------------------------
// Screenshots

const shotsSaved = [];
/** Saves a screenshot of a region (page coordinates, CSS px) at deviceScaleFactor 2. */
async function shot(page, name, clip) {
  if (!shotsDir) return;
  await mkdir(shotsDir, { recursive: true });
  const path = join(shotsDir, `${name}.png`);
  await page.screenshot({ path, clip });
  shotsSaved.push(path);
}
const boxOf = async locator => {
  const box = await locator.boundingBox();
  if (!box) throw new Error('no box');
  return box;
};
const pad = (box, left, top = left, right = left, bottom = top) => ({
  x: Math.max(0, box.x - left),
  y: Math.max(0, box.y - top),
  width: box.width + left + right,
  height: box.height + top + bottom,
});
/** Hides the hover tooltips and the mouse (so a shot shows no stray bubble). */
const park = page => page.mouse.move(2, 880);
/** Runs `run` in a taller window (a sidebar panel is taller than the screen), then restores the size. */
const tall = async (page, run) => {
  await page.setViewportSize({ width: 1440, height: 1500 });
  await wait(350);
  try {
    await run();
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 });
    await wait(350);
  }
};
/** Drops the focus too: the tooltip of a focused swatch hangs over the buttons under the grid. */
const dismissTips = async page => {
  await page.evaluate(() => document.activeElement?.blur());
  await park(page);
  await wait(250);
};

// ---------------------------------------------------------------------------------------------------------------------
// The run, per language

const result = { quality: {} };

async function runLanguage(lang) {
  currentLang = lang;
  const t = (key, params) => message(lang, key, params);
  const { page, context } = await openSession(lang);

  // 1. First screen: language, accordions at start.
  await step('initial screen', async () => {
    check('the editor takes the language of the demo switch', (await page.locator('pc-editor').getAttribute('lang')) === lang);
    const states = await expandedStates(page);
    check('first accordion open, the others collapsed at start', states.join() === 'true,false,false', states.join());
    const heights = await page.locator('pc-editor ds-panel').evaluateAll(panels => panels.map(panel => Math.round(panel.getBoundingClientRect().height)));
    check('collapsed panels show only their header', heights[1] === heights[2] && heights[1] < 60, heights.join());
    check('the words of the demo page follow the language', (await page.locator('[data-demo=host-link]').textContent()).includes(lang === 'fr' ? 'Démo' : 'Integration demo'));
    check('first panel titled', (await accordions(page).first().textContent()).trim() === t('editor.panel.grid'));
    check('no overflow at 1440x900', (await layoutProblems(page)).length === 0, (await layoutProblems(page)).join(' | '));
    await park(page);
    await shot(page, `${lang}-01-initial`);
  });

  // 2. Import (file input) and auto-detection, non-uniform image.
  let nonuniformUniform;
  await step('import and auto-detect (non-uniform image)', async () => {
    await importImage(page, files.nonuniform);
    const summary = (await page.locator('[data-testid=detection]').textContent()).replace(/\s+/g, ' ').trim();
    check('detection summary shown after import', /\d/.test(summary), summary);
    const first = await options(page);
    await page.getByRole('button', { name: t('grid.detect') }).click();
    await settle(page);
    const again = await options(page);
    check('detect button is stable', again.pixelSize === first.pixelSize, `${first.pixelSize} -> ${again.pixelSize}`);
    nonuniformUniform = await snapshot(page);
    result.quality[`${lang}.nonuniform.detect`] = { summary, pixelSize: again.pixelSize, offsetX: again.offsetX, offsetY: again.offsetY };
  });

  // 3. Whole pixels.
  await step('whole pixels switch', async () => {
    const before = await options(page);
    await page.locator('[data-testid=whole-pixels]').click();
    await settle(page);
    const on = await options(page);
    check(
      'whole pixels rounds the grid',
      on.grid.wholePixels && Number.isInteger(on.pixelSize) && Number.isInteger(on.offsetX) && Number.isInteger(on.offsetY),
      JSON.stringify([on.pixelSize, on.offsetX, on.offsetY]),
    );
    check('fields follow the rounding', (await page.locator('input[name=pixelSize]').inputValue()) === String(on.pixelSize));
    await page.locator('[data-testid=whole-pixels]').click();
    await settle(page);
    const off = await options(page);
    check('whole pixels can be switched off again', !off.grid.wholePixels && off.pixelSize === on.pixelSize, `${before.pixelSize} ${on.pixelSize} ${off.pixelSize}`);
  });

  // 4. Uniform vs multi-pass, on both images; each adaptation and extra-pixels mode.
  await step('multi-pass modes', async () => {
    // Make the starting point for the multi-pass the detected grid of the uniform run (a plain 7 px grid is what a user gets).
    const uniform = await snapshot(page);
    const uniformUnclean = unclean(sources.nonuniform, uniform);
    const base = { ...(await options(page)) };
    result.quality[`${lang}.nonuniform.uniform`] = {
      grid: `${uniform.gridWidth}x${uniform.gridHeight}`,
      uncleanCells: uniformUnclean,
      cells: uniform.gridWidth * uniform.gridHeight,
      xEdges: edgeScore(uniform.grid.xs, truth.xs),
      yEdges: edgeScore(uniform.grid.ys, truth.ys),
      accuracy: cellAccuracy(uniform),
    };
    check('uniform grid on the non-uniform image has mixed cells (baseline)', uniformUnclean > 0, `${uniformUnclean}`);
    await park(page);
    await page.evaluate(async () => {
      const viewport = document.querySelector('pc-viewport');
      viewport.showGrid = true;
      viewport.mode = 'source';
      await viewport.fit();
      for (let i = 0; i < 4; i++) await viewport.zoomIn();
    });
    await settle(page);
    const pane = page.locator('pc-viewport .pc-viewport__pane');
    await shot(page, `${lang}-04-uniform-overlay-zoom`, pad(await boxOf(pane), 0));

    await page.getByLabel(t('grid.recompute'), { exact: true }).selectOption('multipass');
    await settle(page);
    check('multi-pass settings are shown', (await page.locator('[data-testid=multipass]').count()) === 1);
    const adaptations = [
      ['lines', 'extra keep-all'],
      ['cells', 'extra keep-all'],
      ['lines', 'extra preserve-ratio'],
      ['cells', 'extra preserve-ratio'],
    ];
    for (const [adapt, label] of adaptations) {
      const extra = label.endsWith('preserve-ratio') ? 'preserve-ratio' : 'keep-all';
      await page.getByLabel(t('grid.adapt'), { exact: true }).selectOption(adapt);
      await page.getByLabel(t('grid.extra'), { exact: true }).selectOption(extra);
      await settle(page);
      const snap = await snapshot(page);
      const text = await status(page);
      const kind = snap.grid.kind;
      const measured = snap.grid.uncleanCells;
      const independent = unclean(sources.nonuniform, snap);
      const name = `${adapt}/${extra}`;
      check(`multi-pass ${name}: geometry kind`, kind === adapt, kind);
      check(`multi-pass ${name}: status line has passes, size and mixed-cell parts`, text.length >= 3 && /\d/.test(text[0]) && /\d/.test(text[2]), JSON.stringify(text));
      check(`multi-pass ${name}: status passes = result passes`, text[0] === t('grid.multipass.status.passes', { count: snap.grid.passes }), `${text[0]} vs ${snap.grid.passes}`);
      check(
        `multi-pass ${name}: status size = grid`,
        text[2] === t('grid.multipass.status.size', { width: snap.gridWidth, height: snap.gridHeight }),
        `${text[2]} vs ${snap.gridWidth}x${snap.gridHeight}`,
      );
      const expectedUnclean = measured === 0 ? t('grid.multipass.status.clean') : t('grid.multipass.status.unclean', { count: measured });
      check(`multi-pass ${name}: status mixed cells = engine count`, text[1] === expectedUnclean, `${text[1]} vs ${measured}`);
      const inserted = snap.grid.insertedColumns.length + snap.grid.insertedRows.length;
      check(
        `multi-pass ${name}: inserted cols/rows reported`,
        extra === 'keep-all' ? text.length === 3 && inserted === 0 : (inserted === 0) === (text.length === 3),
        `${JSON.stringify(text)} inserted ${snap.grid.insertedColumns.length}/${snap.grid.insertedRows.length}`,
      );
      if (inserted > 0)
        check(
          `multi-pass ${name}: inserted text counts`,
          text.slice(3).join(' ').includes(String(snap.grid.insertedColumns.length)) || text.slice(3).join(' ').includes(String(snap.grid.insertedRows.length)),
          JSON.stringify(text),
        );
      result.quality[`${lang}.nonuniform.multipass.${name}`] = {
        grid: `${snap.gridWidth}x${snap.gridHeight}`,
        passes: snap.grid.passes,
        uncleanCells: measured,
        uncleanCellsRecount: independent,
        cells: snap.gridWidth * snap.gridHeight,
        insertedColumns: snap.grid.insertedColumns.length,
        insertedRows: snap.grid.insertedRows.length,
        xEdges: edgeScore(snap.grid.xs, truth.xs),
        yEdges: edgeScore(snap.grid.ys, truth.ys),
        accuracy: cellAccuracy(snap),
        status: text,
      };
      if (adapt === 'lines' && extra === 'keep-all') {
        await settle(page);
        await park(page);
        await shot(page, `${lang}-05-multipass-lines-overlay-zoom`, pad(await boxOf(pane), 0));
        await tall(page, async () => {
          const block = page.locator('[data-testid=multipass]');
          await block.scrollIntoViewIfNeeded();
          await park(page);
          const side = await boxOf(page.locator('pc-editor aside.pc-editor__sidebar'));
          const recompute = await boxOf(page.locator('pc-grid-settings [data-select=recompute]'));
          const box = await boxOf(block);
          await shot(page, `${lang}-05b-multipass-settings-status`, { x: side.x, y: recompute.y - 40, width: side.width, height: box.y + box.height + 16 - (recompute.y - 40) });
        });
      }
      if (adapt === 'cells' && extra === 'preserve-ratio') {
        await park(page);
        await shot(page, `${lang}-05c-multipass-cells-preserve-overlay-zoom`, pad(await boxOf(pane), 0));
      }
    }
    // Tolerance and passes.
    await page.getByLabel(t('grid.adapt'), { exact: true }).selectOption('lines');
    await page.getByLabel(t('grid.extra'), { exact: true }).selectOption('keep-all');
    await page.locator('pc-grid-settings input[name=tolerance]').fill('70');
    await settle(page);
    check('tolerance slider reaches the options', (await options(page)).grid.multipass.tolerance === 0.7);
    await page.locator('pc-grid-settings input[name=tolerance]').fill('95');
    const passes = page.locator('pc-grid-settings input[name=maxPasses]');
    await passes.fill('1');
    await passes.press('Tab');
    await settle(page);
    const one = await snapshot(page);
    check('max passes = 1 caps the passes (irregular grid)', one.grid.passes <= 1, `${one.grid.passes}`);
    await page.getByLabel(t('grid.adapt'), { exact: true }).selectOption('cells');
    await settle(page);
    const oneCells = await snapshot(page);
    report.numbers.passesShownWithMaxPasses1 = { lines: one.grid.passes, cells: oneCells.grid.passes };
    await passes.fill('6');
    await passes.press('Tab');
    await settle(page);

    // Back to the best mode for the next steps (lines, keep all).
    await page.getByLabel(t('grid.adapt'), { exact: true }).selectOption('lines');
    await page.getByLabel(t('grid.extra'), { exact: true }).selectOption('keep-all');
    await settle(page);
    void base;
    void nonuniformUniform;
  });

  // 5. The clean x8 sprite: both modes must recover 48 x 48 exactly.
  await step('clean uniform sprite', async () => {
    await importImage(page, files.uniform);
    const snapMulti = await snapshot(page);
    await page.getByLabel(t('grid.recompute'), { exact: true }).selectOption('uniform');
    await settle(page);
    const snapUniform = await snapshot(page);
    check('x8 sprite: uniform grid is 48 x 48', snapUniform.gridWidth === 48 && snapUniform.gridHeight === 48, `${snapUniform.gridWidth}x${snapUniform.gridHeight}`);
    check('x8 sprite: uniform result reproduces the sprite', cellAccuracy(snapUniform) === 1, String(cellAccuracy(snapUniform)));
    await page.getByLabel(t('grid.recompute'), { exact: true }).selectOption('multipass');
    await settle(page);
    const again = await snapshot(page);
    check(
      'x8 sprite: multi-pass keeps 48 x 48 and no mixed cell',
      again.gridWidth === 48 && again.gridHeight === 48 && again.grid.uncleanCells === 0,
      `${again.gridWidth}x${again.gridHeight} unclean ${again.grid.uncleanCells}`,
    );
    check('x8 sprite: multi-pass reproduces the sprite', cellAccuracy(again) === 1, String(cellAccuracy(again)));
    result.quality[`${lang}.uniform8`] = {
      detect: `${snapUniform.options.pixelSize}`,
      uniformAccuracy: cellAccuracy(snapUniform),
      multipassAccuracy: cellAccuracy(again),
      multipassUnclean: again.grid.uncleanCells,
      passes: again.grid.passes,
    };
    void snapMulti;
    await page.getByLabel(t('grid.recompute'), { exact: true }).selectOption('uniform');
    await importImage(page, files.nonuniform);
    await page.getByLabel(t('grid.recompute'), { exact: true }).selectOption('multipass');
    await settle(page);
  });

  // 6. Accordions: collapse / expand every one, with the keyboard too.
  await step('accordions', async () => {
    const controls = accordions(page);
    const count = await controls.count();
    check('three accordions', count === 3, String(count));
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < count; i++) {
        const before = (await expandedStates(page))[i];
        await controls.nth(i).click();
        await wait(450);
        const after = (await expandedStates(page))[i];
        check(`accordion ${i + 1} toggles (${before} -> ${after})`, before !== after);
      }
    }
    // Everything collapsed → open each in turn, and every control of the open one is reachable; the others stay collapsed.
    for (let i = 0; i < count; i++) if ((await expandedStates(page))[i]) await controls.nth(i).click();
    await wait(450);
    const heights = await page.locator('pc-editor ds-panel').evaluateAll(panels => panels.map(panel => Math.round(panel.getBoundingClientRect().height)));
    check(
      'all collapsed: only the headers show',
      heights.every(h => h === heights[0] && h < 60),
      heights.join(),
    );
    await park(page);
    const side = await boxOf(page.locator('pc-editor aside.pc-editor__sidebar'));
    const first = await boxOf(page.locator('pc-editor ds-panel').first());
    const last = await boxOf(page.locator('pc-editor ds-panel').last());
    await shot(page, `${lang}-06-accordions-collapsed`, { x: side.x, y: first.y - 12, width: side.width, height: last.y + last.height + 12 - (first.y - 12) });
    // Keyboard: focus the header, Enter / Space toggle.
    await controls.nth(1).focus();
    await page.keyboard.press('Enter');
    await wait(450);
    check('Enter on a header opens the panel', (await expandedStates(page))[1] === true);
    await page.keyboard.press('Space');
    await wait(450);
    check('Space on a header closes it', (await expandedStates(page))[1] === false);
    for (let i = 0; i < count; i++) await controls.nth(i).click();
    await wait(450);
    check('all open again', (await expandedStates(page)).every(Boolean));
  });

  // 7. Presets: save / rename / delete through the modals; Escape; focus.
  await step('presets', async () => {
    await page.getByLabel(t('grid.preset'), { exact: true }).first().scrollIntoViewIfNeeded();
    const saveButton = page.locator('[data-action=preset-save]');
    const renameButton = page.locator('[data-action=preset-rename]');
    const deleteButton = page.locator('[data-action=preset-delete]');
    check('rename and delete are disabled without a user preset', (await renameButton.getAttribute('disabled')) !== null && (await deleteButton.getAttribute('disabled')) !== null);
    const dialog = kind => page.locator(`ds-modal[data-dialog="preset-${kind}"]`);
    const insideDialog = () => page.evaluate(() => Boolean(document.activeElement?.closest('ds-modal')));

    // Open → Escape closes, focus returns to the button.
    await saveButton.click();
    await dialog('save').waitFor();
    await wait(250);
    check('save dialog: title', (await dialog('save').textContent()).includes(t('grid.saveTitle')));
    check('save dialog: focus moves into the dialog', await insideDialog());
    check('save dialog: the field has the focus', await page.evaluate(() => document.activeElement?.matches('ds-modal input')));
    await park(page);
    await shot(page, `${lang}-07-preset-save-modal`, pad(await boxOf(dialog('save').locator('.ds-modal')), 60));
    await page.keyboard.press('Escape');
    await dialog('save').waitFor({ state: 'detached' });
    check('save dialog: Escape closes', true);
    check(
      'save dialog: focus goes back to the save button',
      await page.evaluate(() => document.activeElement?.closest('[data-action=preset-save]') !== null || document.activeElement?.matches('[data-action=preset-save]')),
    );

    // Empty name → error, then a duplicate of a built-in name, then a good name.
    await saveButton.click();
    await dialog('save').waitFor();
    await dialog('save').locator('[data-dialog-confirm]').click();
    check('save dialog: empty name is refused with a message', (await dialog('save').locator('[role=alert]').textContent()).trim() === t('preset.error.empty'));
    await dialog('save').locator('input').fill('Mon test');
    await page.keyboard.press('Enter');
    await dialog('save').waitFor({ state: 'detached' });
    await settle(page);
    const selected = (await page.locator('pc-grid-settings [data-select=preset] .ds-select__label').textContent()).trim();
    check('saved preset is selected', selected === t('grid.presetUser', { name: 'Mon test' }), selected);
    check('rename / delete are enabled', (await renameButton.getAttribute('disabled')) === null && (await deleteButton.getAttribute('disabled')) === null);

    // Duplicate name.
    await saveButton.click();
    await dialog('save').waitFor();
    await dialog('save').locator('input').fill('Mon test');
    await dialog('save').locator('[data-dialog-confirm]').click();
    check('save dialog: duplicate name is refused', (await dialog('save').locator('[role=alert]').textContent()).trim() === t('preset.error.taken'));
    await page.keyboard.press('Escape');
    await dialog('save').waitFor({ state: 'detached' });

    // Rename.
    await renameButton.click();
    await dialog('rename').waitFor();
    check('rename dialog: prefilled with the name', (await dialog('rename').locator('input').inputValue()) === 'Mon test');
    await dialog('rename').locator('input').fill('Renommé');
    await dialog('rename').locator('[data-dialog-confirm]').click();
    await dialog('rename').waitFor({ state: 'detached' });
    await settle(page);
    check('renamed in the menu', (await page.locator('pc-grid-settings [data-select=preset] .ds-select__label').textContent()).includes('Renommé'));

    // Delete: focus on the safe button, Tab trap, Escape keeps, confirm deletes.
    await deleteButton.click();
    await dialog('delete').waitFor();
    await wait(250);
    check('delete dialog: names the preset', (await dialog('delete').textContent()).includes('Renommé'));
    check('delete dialog: focus starts on Cancel', await page.evaluate(() => document.activeElement?.matches('[data-dialog-cancel]')));
    await page.keyboard.press('Tab');
    check('delete dialog: Tab goes to the confirm button', await page.evaluate(() => document.activeElement?.matches('[data-dialog-confirm]')));
    await page.keyboard.press('Tab');
    check('delete dialog: Tab wraps inside the dialog', await insideDialog());
    await page.keyboard.press('Escape');
    await dialog('delete').waitFor({ state: 'detached' });
    check('delete dialog: Escape keeps the preset', (await page.locator('pc-grid-settings [data-select=preset] .ds-select__label').textContent()).includes('Renommé'));
    await deleteButton.click();
    await dialog('delete').waitFor();
    await dialog('delete').locator('[data-dialog-confirm]').click();
    await dialog('delete').waitFor({ state: 'detached' });
    await settle(page);
    const label = (await page.locator('pc-grid-settings [data-select=preset] .ds-select__label').textContent()).trim();
    check('deleted: the menu shows Custom again', label === t('grid.presetCustom'), label);
    // Keep one user preset for the persistence check.
    await saveButton.click();
    await dialog('save').waitFor();
    await dialog('save').locator('input').fill('Persistant');
    await page.keyboard.press('Enter');
    await dialog('save').waitFor({ state: 'detached' });
    await settle(page);
  });

  // 8. Palette: add / edit ("rename") / delete a colour through the modals, export, restore.
  await step('palette', async () => {
    const palette = page.locator('pc-palette');
    await palette.scrollIntoViewIfNeeded();
    const swatches = palette.locator('.pc-palette__swatch');
    const count = () => swatches.count();
    const dialog = kind => page.locator(`pc-palette ds-modal[data-dialog="palette-${kind}"]`);
    const initial = await count();
    check('palette has colours', initial > 1, String(initial));

    // Add.
    await dismissTips(page);
    await palette
      .locator('ds-trigger')
      .filter({ hasText: t('palette.add') })
      .first()
      .click();
    await dialog('add').waitFor();
    await dialog('add').locator('.pc-palette__hex').fill('#ff00aa');
    await page.keyboard.press('Enter');
    await dialog('add').waitFor({ state: 'detached' });
    await settle(page);
    check('added colour shows as a swatch', (await count()) === initial + 1, `${initial} -> ${await count()}`);
    const names = await swatches.evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')));
    check(
      'added swatch is labelled "added"',
      names.some(name => name.startsWith('#FF00AA') && name.includes(t('palette.swatch.added'))),
      names.join(' | '),
    );
    // Invalid hex is refused in the dialog.
    await dismissTips(page);
    await palette
      .locator('ds-trigger')
      .filter({ hasText: t('palette.add') })
      .first()
      .click();
    await dialog('add').waitFor();
    await dialog('add').locator('.pc-palette__hex').fill('zz');
    await dialog('add').locator('[data-dialog-confirm]').click();
    await dialog('add').locator('[role=alert]').waitFor();
    check('invalid hex shows the localized message', (await dialog('add').locator('[role=alert]').textContent()).trim() === t('palette.hexInvalid'));
    await page.keyboard.press('Escape');
    await dialog('add').waitFor({ state: 'detached' });

    // Edit ("rename") the added colour.
    await dismissTips(page);
    const added = swatches.nth(names.findIndex(name => name.startsWith('#FF00AA')));
    // The new colour is already selected (clicking it again would deselect it).
    if ((await palette.locator('[data-action=edit]').count()) === 0) await added.click();
    await settle(page);
    await palette
      .locator('ds-trigger')
      .filter({ hasText: t('palette.edit') })
      .first()
      .click();
    await dialog('edit').waitFor();
    check('edit dialog: title names the colour', (await dialog('edit').textContent()).includes('#FF00AA'));
    await dialog('edit').locator('.pc-palette__hex').fill('#00ccaa');
    await page.keyboard.press('Enter');
    await dialog('edit').waitFor({ state: 'detached' });
    await settle(page);
    const after = await swatches.evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')));
    check('colour edited', after.some(name => name.startsWith('#00CCAA')) && !after.some(name => name.startsWith('#FF00AA')), after.join(' | '));

    // Delete it (Escape first keeps it).
    await dismissTips(page);
    await palette
      .locator('ds-trigger')
      .filter({ hasText: t('palette.delete') })
      .first()
      .click();
    await dialog('delete').waitFor();
    check('delete dialog: focus starts on Cancel', await page.evaluate(() => document.activeElement?.matches('[data-dialog-cancel]')));
    await page.keyboard.press('Escape');
    await dialog('delete').waitFor({ state: 'detached' });
    check('palette delete: Escape keeps the colour', (await count()) === initial + 1);
    await palette
      .locator('ds-trigger')
      .filter({ hasText: t('palette.delete') })
      .first()
      .click();
    await dialog('delete').waitFor();
    await dialog('delete').locator('[data-dialog-confirm]').click();
    await dialog('delete').waitFor({ state: 'detached' });
    await settle(page);
    check('palette delete removes the colour', (await count()) === initial, `${await count()} vs ${initial}`);

    await dismissTips(page);
    // One more edit on a real colour so that "Undo all the edits" and the export section show (screenshot).
    await swatches.nth(1).click();
    await settle(page);
    await palette
      .locator('ds-trigger')
      .filter({ hasText: t('palette.lock') })
      .first()
      .click();
    await settle(page);
    check('reset-all button shows once there are edits', (await palette.locator('[data-action=reset-all]').count()) === 1);
    await park(page);
    const section = page.locator('pc-editor ds-panel').nth(1);
    await section.scrollIntoViewIfNeeded();
    await wait(200);
    const exportBox = await boxOf(palette.locator('.pc-palette__export'));
    const resetBox = await boxOf(palette.locator('[data-action=reset-all]'));
    check('export section is under the "undo all" button', exportBox.y > resetBox.y, `${exportBox.y} > ${resetBox.y}`);
    // The palette panel alone, whole: the two other accordions are collapsed for the shot (and opened again).
    const controls = page.locator('pc-editor .ds-panel__control');
    await controls.nth(0).click();
    await controls.nth(2).click();
    await wait(500);
    await tall(page, async () => {
      await dismissTips(page);
      await page.locator('pc-editor aside.pc-editor__sidebar').evaluate(el => (el.scrollTop = 0));
      await wait(200);
      await shot(page, `${lang}-08-palette-export`, pad(await boxOf(section), 6, 6, 6, 6));
    });
    await controls.nth(0).click();
    await controls.nth(2).click();
    await wait(500);

    // Reset all via its modal.
    await palette.locator('[data-action=reset-all]').click();
    await dialog('resetAll').waitFor();
    await dialog('resetAll').locator('[data-dialog-confirm]').click();
    await dialog('resetAll').waitFor({ state: 'detached' });
    await settle(page);
    check('reset all removes the "undo all" button', (await palette.locator('[data-action=reset-all]').count()) === 0);
  });

  // 9. Exports: palette (.gpl .hex .pal) and PNG.
  await step('exports', async () => {
    const palette = page.locator('pc-palette');
    const formats = [
      ['gpl', /^GIMP Palette/, '.gpl'],
      ['hex', /^[0-9a-fA-F]{6}\r?\n/, '.hex'],
      ['pal', /^JASC-PAL/, '.pal'],
    ];
    for (const [format, pattern, extension] of formats) {
      await palette.locator('.pc-palette__export select').selectOption(format);
      const download = page.waitForEvent('download', { timeout: 5000 });
      await palette
        .locator('ds-trigger')
        .filter({ hasText: t('export.exportPalette') })
        .click();
      const file = await download;
      const path = await file.path();
      const content = await readFile(path, 'utf8');
      check(`palette export ${format}: file name`, file.suggestedFilename().endsWith(extension), file.suggestedFilename());
      check(`palette export ${format}: content`, pattern.test(content), content.slice(0, 40));
    }
    const download = page.waitForEvent('download', { timeout: 5000 });
    await page.getByRole('button', { name: t('editor.exportPng') }).click();
    const file = await download;
    const png = PNG.sync.read(await readFile(await file.path()));
    const snap = await snapshot(page);
    check('PNG export: name', file.suggestedFilename().endsWith('.png'), file.suggestedFilename());
    check(
      'PNG export: size = grid size',
      png.width === snap.image.width && png.height === snap.image.height,
      `${png.width}x${png.height} vs ${snap.image.width}x${snap.image.height}`,
    );
    // The export panel (outside the three accordions? no: the third one).
    const exportPanel = page.locator('pc-editor ds-panel').nth(2);
    await exportPanel.scrollIntoViewIfNeeded();
    check('export panel has no palette export (moved to the palette)', (await exportPanel.locator('pc-export-settings').getByText(t('export.exportPalette')).count()) === 0);
  });

  // 10. Undo / redo.
  await step('undo and redo', async () => {
    const undo = page.getByRole('button', { name: new RegExp(`^${t('editor.undo')} \\(`) });
    const redo = page.getByRole('button', { name: new RegExp(`^${t('editor.redo')} \\(`) });
    const slider = page.locator('pc-grid-settings input[name=tolerance]');
    const before = (await options(page)).grid.multipass.tolerance;
    await slider.fill('60');
    await settle(page);
    check('tolerance changed', (await options(page)).grid.multipass.tolerance === 0.6);
    await undo.click();
    await settle(page);
    check('undo restores the tolerance', (await options(page)).grid.multipass.tolerance === before, String((await options(page)).grid.multipass.tolerance));
    await redo.click();
    await settle(page);
    check('redo re-applies it', (await options(page)).grid.multipass.tolerance === 0.6);
    await page.locator('pc-viewport').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+z');
    await settle(page);
    check('Ctrl+Z undoes', (await options(page)).grid.multipass.tolerance === before);
    await page.keyboard.press('Control+Shift+z');
    await settle(page);
    check('Ctrl+Shift+Z redoes', (await options(page)).grid.multipass.tolerance === 0.6);
  });

  // 11. Strings: nothing untranslated, no raw key, in this language (every panel open, multi-pass shown).
  await step('translations', async () => {
    const strings = await visibleStrings(page);
    const other = lang === 'fr' ? 'en' : 'fr';
    const values = lng => new Set(Object.values(catalogs[lng]).flatMap(entry => (typeof entry === 'string' ? [entry] : Object.values(entry))));
    const own = values(lang);
    const foreign = [...values(other)].filter(text => !own.has(text) && text.length > 3 && !/\{/.test(text));
    const leaked = strings.filter(text => foreign.includes(text));
    check(`no ${other} string shown in ${lang}`, leaked.length === 0, leaked.join(' | '));
    const raw = strings.filter(text => /^[a-z]+(\.[a-zA-Z-]+)+$/.test(text));
    check('no raw message key shown', raw.length === 0, raw.join(' | '));
    // Catalog parity between the two packs.
    const missing = Object.keys(en).filter(key => !(key in fr));
    check('fr has every key of en', missing.length === 0, missing.join(', '));
    // The English strings that are identical in French are fine only for these (names, formats, units).
    const same = Object.keys(en).filter(key => typeof en[key] === 'string' && en[key] === fr[key] && en[key].length > 3 && /[a-z]{3}/i.test(en[key].replace(/\{[^}]+\}/g, '')));
    report.numbers.identicalInBothPacks = same;
    report.numbers.visibleStringCount = { ...(report.numbers.visibleStringCount ?? {}), [lang]: strings.length };
  });

  // 12. Layout at several widths.
  await step('layout', async () => {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      await wait(350);
      const problems = await layoutProblems(page);
      check(`layout ${viewport.width}x${viewport.height}`, problems.length === 0, problems.slice(0, 6).join(' | '));
      if (problems.length) report.numbers[`layout.${lang}.${viewport.width}`] = problems;
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await wait(300);
  });

  // 13. Persistence: reload, the settings and the presets are back.
  await step('persistence', async () => {
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('pixelclean:settings') ?? 'null')?.data?.grid?.recompute === 'multipass');
    const stored = await options(page);
    await page.reload();
    await page.waitForSelector('pc-editor.hydrated');
    await page.waitForSelector('pc-grid-settings.hydrated');
    await page.waitForFunction(() => document.querySelector('pc-grid-settings')?.options?.grid?.recompute === 'multipass');
    const restored = await options(page);
    check(
      'settings restored after reload (multi-pass, tolerance, extra)',
      restored.grid.recompute === 'multipass' &&
        restored.grid.multipass.tolerance === stored.grid.multipass.tolerance &&
        restored.grid.multipass.extra === stored.grid.multipass.extra,
      JSON.stringify(restored.grid),
    );
    const entries = await page.locator('pc-grid-settings [data-select=preset] option').allTextContents();
    check(
      'user preset restored after reload',
      entries.some(text => text.includes('Persistant')),
      entries.join(' | '),
    );
    check('language kept after reload (?locale)', (await page.locator('pc-editor').getAttribute('lang')) === lang);
    const hasImage = await page.evaluate(() => Boolean(document.querySelector('pc-viewport')?.source));
    report.numbers.imageRestoredAfterReload = hasImage;
    // Clean slate for the next run: the presets and the settings.
    await page.evaluate(() => localStorage.clear());
  });

  await context.close();
}

// ---------------------------------------------------------------------------------------------------------------------
// Quality sweep (engine alone, same code as the browser): mixed cells of the uniform grid vs the multi-pass grids, at several
// tolerances, on the degraded fixture (blur + noise + JPEG) and on the soft one (blur only).

async function qualitySweep() {
  currentLang = 'engine';
  const soft = await decode('sprite-nonuniform-soft.png');
  const rows = [];
  for (const [image, source] of [
    ['degraded (blur+noise+JPEG)', sources.nonuniform],
    ['soft (blur only)', soft],
  ]) {
    const detection = autoDetectGrid(source);
    const base = { pixelSize: detection.pixelSize, offsetX: detection.offsetX, offsetY: detection.offsetY };
    for (const tolerance of [0.95, 0.85, 0.75]) {
      for (const [mode, grid] of [
        ['uniform', { recompute: 'uniform' }],
        ['lines', { recompute: 'multipass', multipass: { adapt: 'lines', tolerance, extra: 'keep-all' } }],
        ['cells', { recompute: 'multipass', multipass: { adapt: 'cells', tolerance, extra: 'keep-all' } }],
      ]) {
        const out = processPixelArt(source, { ...base, grid });
        const metric = getMetric('redmean');
        const recount = countUncleanCells(source, out.grid, tolerance, metric, 128);
        rows.push({
          image,
          tolerance,
          mode,
          grid: `${out.gridWidth}x${out.gridHeight}`,
          passes: out.grid.passes,
          mixedReported: out.grid.uncleanCells,
          mixedRecount: recount,
          cells: out.gridWidth * out.gridHeight,
          xEdges: edgeScore(out.grid.xs, truth.xs),
          yEdges: edgeScore(out.grid.ys, truth.ys),
          accuracy: cellAccuracy({ gridWidth: out.gridWidth, gridHeight: out.gridHeight, image: { data: out.image.data } }),
        });
      }
    }
  }
  report.numbers.sweep = rows;
  const row = (image, tolerance, mode) => rows.find(r => r.image.startsWith(image) && r.tolerance === tolerance && r.mode === mode);
  check(
    'multi-pass (free cells) leaves fewer mixed cells than the uniform grid on the degraded image',
    row('degraded', 0.95, 'cells').mixedRecount < row('degraded', 0.95, 'uniform').mixedRecount,
    JSON.stringify([row('degraded', 0.95, 'uniform').mixedRecount, row('degraded', 0.95, 'cells').mixedRecount]),
  );
  check(
    'multi-pass (irregular grid) leaves fewer mixed cells than the uniform grid on the degraded image',
    row('degraded', 0.95, 'lines').mixedRecount < row('degraded', 0.95, 'uniform').mixedRecount,
  );
  check(
    'multi-pass recovers the edges of the truth better than the uniform grid (soft image)',
    row('soft', 0.95, 'lines').xEdges.recall > row('soft', 0.95, 'uniform').xEdges.recall,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Performance: a 512 x 512 image, in the browser (worker) and in the engine alone.

async function measurePerformance() {
  currentLang = 'perf';
  const { page, context } = await openSession('en');
  const base64 = (await readFile(files.nonuniform)).toString('base64');
  const timings = await page.evaluate(async png => {
    const blob = await (await fetch(`data:image/png;base64,${png}`)).blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const context2d = canvas.getContext('2d');
    context2d.imageSmoothingEnabled = true;
    context2d.drawImage(bitmap, 0, 0, 512, 512);
    const editor = document.querySelector('pc-editor');
    const cell = 512 / 48;
    const run = async grid => {
      const start = performance.now();
      editor.options = { pixelSize: cell, offsetX: 0, offsetY: 0, grid };
      await editor.getResult();
      return performance.now() - start;
    };
    const median = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
    const out = {};
    const firstStart = performance.now();
    await editor.setImage(canvas);
    out.setImage = performance.now() - firstStart;
    const cases = {
      'uniform': { recompute: 'uniform' },
      'multipass lines keep-all': { recompute: 'multipass', multipass: { adapt: 'lines', extra: 'keep-all' } },
      'multipass lines preserve-ratio': { recompute: 'multipass', multipass: { adapt: 'lines', extra: 'preserve-ratio' } },
      'multipass cells keep-all': { recompute: 'multipass', multipass: { adapt: 'cells', extra: 'keep-all' } },
      'multipass cells preserve-ratio, 32 passes, 99%': { recompute: 'multipass', multipass: { adapt: 'cells', extra: 'preserve-ratio', maxPasses: 32, tolerance: 0.99 } },
    };
    for (const [name, grid] of Object.entries(cases)) {
      const runs = [];
      for (let i = 0; i < 5; i++) {
        // A tiny change in the grid, so that every run does the work (the editor skips an identical option set).
        runs.push(await run({ ...grid, wholePixels: i % 2 === 0 }));
      }
      out[name] = { median: Math.round(median(runs)), min: Math.round(Math.min(...runs)), max: Math.round(Math.max(...runs)) };
    }
    return out;
  }, base64);
  await context.close();

  // The engine alone (Node, same machine), on the same 512 x 512 image.
  const source = await decode('sprite-nonuniform.png');
  const big = new Uint8ClampedArray(512 * 512 * 4);
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const sx = Math.min(source.width - 1, Math.floor((x * source.width) / 512));
      const sy = Math.min(source.height - 1, Math.floor((y * source.height) / 512));
      big.set(source.data.subarray((sy * source.width + sx) * 4, (sy * source.width + sx) * 4 + 4), (y * 512 + x) * 4);
    }
  const engine = {};
  for (const [name, grid] of Object.entries({
    'uniform': { recompute: 'uniform' },
    'multipass lines keep-all': { recompute: 'multipass', multipass: { adapt: 'lines', extra: 'keep-all' } },
    'multipass cells preserve-ratio, 32 passes, 99%': { recompute: 'multipass', multipass: { adapt: 'cells', extra: 'preserve-ratio', maxPasses: 32, tolerance: 0.99 } },
  })) {
    const runs = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      processPixelArt({ width: 512, height: 512, data: big }, { pixelSize: 512 / 48, offsetX: 0, offsetY: 0, grid });
      runs.push(performance.now() - start);
    }
    runs.sort((a, b) => a - b);
    engine[name] = { median: Math.round(runs[2]), min: Math.round(runs[0]), max: Math.round(runs[4]) };
  }
  report.numbers.performance512 = { browserMs: timings, engineNodeMs: engine };
  console.log('performance 512x512', JSON.stringify(report.numbers.performance512));
  const slowest = Math.max(
    ...Object.entries(timings)
      .filter(([k]) => k.startsWith('multipass'))
      .map(([, v]) => v.median),
  );
  currentLang = 'perf';
  check('multi-pass on 512x512 stays under 2 s in the browser (median)', slowest < 2000, `${slowest} ms`);
}

// ---------------------------------------------------------------------------------------------------------------------

try {
  for (const lang of ['fr', 'en']) await runLanguage(lang);
  await qualitySweep();
  await measurePerformance();
} finally {
  await browser.close();
  server.close();
  await vite.close();
}

report.quality = result.quality;
// Console noise gathered over the whole run.
currentLang = '';
check('no console error, warning or page error in the whole run', report.issues.length === 0, report.issues.map(i => `[${i.lang}] ${i.kind}: ${i.text}`).join(' | '));
if (shotsDir) {
  let total = 0;
  for (const path of shotsSaved) {
    const size = (await stat(path)).size;
    total += size;
    report.shots.push({ file: path.replace(`${root}/`, ''), bytes: size });
  }
  report.numbers.shotsTotalBytes = total;
}
const failed = report.checks.filter(c => !c.ok);
console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed`);
for (const c of failed) console.log(`  FAIL [${c.lang}] ${c.name} — ${c.detail}`);
if (reportPath) await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
process.exit(failed.length ? 1 : 0);
