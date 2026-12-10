// The simulated host of the plugin demo (demo/host.html, www/host.html): a pixel-art editor of its own, with a layer
// image and a palette, that opens PixelClean as a filter in a ds-modal, gets the result back with `pcApply` and draws it.
// It uses the public API only (props, events, methods of <pc-editor>), and runs the same from the lazy loader (www/) and
// from the custom elements bundled by Vite (demo/): the page defines the elements before it loads this module.

/** The words of the host page, in the two languages of the demo (the editor has its own, set by its `locale` prop). */
const WORDS = {
  fr: {
    title: 'PixelClean — démo d’intégration',
    heading: 'Hôte de démonstration',
    intro:
      'Un éditeur de pixel art fictif qui ouvre PixelClean comme filtre (<code>mode="plugin"</code>) : il lui donne l’image du calque et sa palette, et reçoit le résultat par <code>pcApply</code>.',
    standalone: 'Mode autonome',
    language: 'Langue / Language',
    auto: 'Auto (navigateur / browser)',
    layer: 'Calque',
    palette: 'Palette de l’hôte',
    open: 'Filtre PixelClean…',
    result: 'Résultat appliqué',
    none: 'Aucun filtre appliqué.',
    events: 'Événements',
    dialog: 'Filtre PixelClean',
    summary: (width, height, count) => `${width} × ${height} pixels, ${count} couleurs`,
    applied: (width, height, count) => `pcApply : ${width} × ${height}, ${count} couleurs`,
    error: message => `pcError : ${message}`,
    closed: 'fermé sans appliquer',
  },
  en: {
    title: 'PixelClean — integration demo',
    heading: 'Demo host',
    intro:
      'A make-believe pixel-art editor that opens PixelClean as a filter (<code>mode="plugin"</code>): it gives it the image of the layer and its palette, and gets the result back through <code>pcApply</code>.',
    standalone: 'Standalone mode',
    language: 'Langue / Language',
    auto: 'Auto (navigateur / browser)',
    layer: 'Layer',
    palette: 'Host palette',
    open: 'PixelClean filter…',
    result: 'Applied result',
    none: 'No filter applied.',
    events: 'Events',
    dialog: 'PixelClean filter',
    summary: (width, height, count) => `${width} × ${height} pixels, ${count} colors`,
    applied: (width, height, count) => `pcApply: ${width} × ${height}, ${count} colors`,
    error: message => `pcError: ${message}`,
    closed: 'closed without applying',
  },
};

/** The palette of the host, with its own ids: the editor uses it as the default palette and gives the ids back. */
const HOST_PALETTE = [
  { id: 'ink', rgb: [26, 28, 44] },
  { id: 'plum', rgb: [93, 39, 93] },
  { id: 'brick', rgb: [177, 62, 83] },
  { id: 'amber', rgb: [239, 125, 87] },
  { id: 'sand', rgb: [255, 205, 117] },
  { id: 'leaf', rgb: [56, 183, 100] },
  { id: 'sea', rgb: [41, 54, 111] },
  { id: 'sky', rgb: [65, 166, 246] },
  { id: 'snow', rgb: [244, 244, 244] },
];

/** The sprite of the layer, one character per logical pixel (`.`: transparent), keys of HOST_PALETTE. */
const SPRITE = [
  '................',
  '......kkkk......',
  '.....kssssk.....',
  '....kssassk.....',
  '....ksaaask.....',
  '.....kssk.......',
  '......kk........',
  '....kbbbbk......',
  '...kbaaaabk.....',
  '..kbaasaaabk....',
  '..kbaaaaaabk....',
  '..kbbaaaabbk....',
  '...kbbbbbbk.....',
  '....kkkkkk......',
  '................',
  '................',
];
const KEYS = { k: 'ink', b: 'brick', a: 'amber', s: 'sand' };
const SCALE = 8;

/** The image of the layer, as an AI generator draws pixel art: upscaled, off the grid, blurred at the edges, noisy. */
function drawLayer() {
  const size = SPRITE.length * SCALE + 5;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.filter = 'blur(0.7px)';
  SPRITE.forEach((row, y) =>
    [...row].forEach((key, x) => {
      if (key === '.') return;
      const { rgb } = HOST_PALETTE.find(color => color.id === KEYS[key]);
      context.fillStyle = `rgb(${rgb.join(' ')})`;
      context.fillRect(3 + x * SCALE, 2 + y * SCALE, SCALE, SCALE);
    }),
  );
  // Noise: a few levels of jitter on the opaque pixels.
  const image = context.getImageData(0, 0, size, size);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i + 3] === 0) continue;
    for (let c = 0; c < 3; c++) image.data[i + c] += random() * 10;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/** Draws a PixelBuffer on a canvas (1 pixel per buffer pixel; the page scales it with `image-rendering: pixelated`). */
function drawBuffer(canvas, { width, height, data }) {
  canvas.width = width;
  canvas.height = height;
  const pixels = new Uint8ClampedArray(width * height * 4);
  pixels.set(data.subarray(0, pixels.length));
  canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
}

function swatches(list, colors) {
  list.replaceChildren(
    ...colors.map(color => {
      const item = document.createElement('li');
      const hex = color.hex ?? `#${color.rgb.map(c => c.toString(16).padStart(2, '0')).join('')}`;
      item.style.setProperty('--swatch', hex);
      item.title = `${color.id} ${hex}`;
      item.textContent = color.id;
      return item;
    }),
  );
}

// What the tests read: the events the host got.
const state = (window.hostDemo = { applied: [], cancelled: 0, changes: 0, results: 0, errors: [], options: undefined });

/** The language of the host page: the choice of the select, or the one of the browser. */
let words = WORDS.en;
/** What the summary of the result shows (kept to say it again in another language). */
let lastSummary;

/** Writes a line of the log, in the current language (`say` makes the line from the words). */
function log(say) {
  const item = document.createElement('li');
  item.textContent = say(words);
  document.querySelector('[data-host=log]').prepend(item);
}

function showSummary() {
  document.querySelector('[data-host=summary]').textContent = lastSummary ? words.summary(...lastSummary) : words.none;
}

/** The page of the host: its layer, its palette, the result of the filter, and the dialog the filter opens in. */
const MARKUP = `
  <header class="host__header">
    <h1 data-t="heading"></h1>
    <p data-t-html="intro"></p>
    <nav class="host__nav">
      <a href="./index.html" data-t="standalone"></a>
      ·
      <label><span data-t="language"></span>
        <select data-host="locale">
          <option value="auto" data-t="auto"></option>
          <option value="fr">Français</option>
          <option value="en">English</option>
        </select>
      </label>
    </nav>
  </header>
  <main class="host__main">
    <section class="host__card" aria-labelledby="host-layer-title">
      <h2 id="host-layer-title" data-t="layer"></h2>
      <div class="host__image" data-host="layer"></div>
      <h3 data-t="palette"></h3>
      <ul class="host__swatches" data-host="palette"></ul>
      <ds-trigger type="button" mods="stl-1" data-host="open"><span data-t="open"></span></ds-trigger>
    </section>
    <section class="host__card" aria-labelledby="host-result-title">
      <h2 id="host-result-title" data-t="result"></h2>
      <div class="host__image"><canvas data-host="result" width="0" height="0"></canvas></div>
      <p data-host="summary"></p>
      <ul class="host__swatches" data-host="result-palette"></ul>
      <h3 data-t="events"></h3>
      <ol class="host__log" data-host="log"></ol>
    </section>
  </main>
  <ds-modal data-host="modal">
    <div class="host__dialog" data-host="modal-body"></div>
  </ds-modal>
`;

async function start() {
  document.body.insertAdjacentHTML('afterbegin', MARKUP);
  await Promise.all([customElements.whenDefined('pc-editor'), customElements.whenDefined('ds-modal')]);
  const layer = drawLayer();
  document.querySelector('[data-host=layer]').replaceChildren(layer);
  swatches(document.querySelector('[data-host=palette]'), HOST_PALETTE);

  const modal = document.querySelector('[data-host=modal]');
  const body = document.querySelector('[data-host=modal-body]');
  let editor;
  // The language of the page and of the filter (the `locale` prop): the host passes its own UI language to the plugin.
  // `?locale=en` in the URL works too.
  const localeSelect = document.querySelector('[data-host=locale]');
  const apply = () => {
    const wanted = localeSelect.value === 'auto' ? (navigator.languages?.[0] ?? 'en') : localeSelect.value;
    const lang = wanted.toLowerCase().startsWith('fr') ? 'fr' : 'en';
    words = WORDS[lang];
    document.documentElement.lang = lang;
    document.title = words.title;
    document.querySelectorAll('[data-t]').forEach(element => (element.textContent = words[element.dataset.t]));
    document.querySelectorAll('[data-t-html]').forEach(element => (element.innerHTML = words[element.dataset.tHtml]));
    modal.label = words.dialog;
    showSummary();
    if (editor) editor.locale = localeSelect.value;
  };
  const initial = new URLSearchParams(location.search).get('locale');
  if (initial) localeSelect.value = initial;
  if (!localeSelect.value) localeSelect.value = 'auto';
  localeSelect.addEventListener('change', apply);
  apply();

  const close = () => {
    // A new editor for each session: the worker of the old one is released when it leaves the page.
    const current = editor;
    editor = undefined;
    current?.remove();
    modal.shown = false;
  };

  document.querySelector('[data-host=open]').addEventListener('click', () => {
    editor = document.createElement('pc-editor');
    editor.mode = 'plugin';
    editor.headingLevel = 3;
    editor.locale = localeSelect.value;
    editor.hostPalette = HOST_PALETTE;
    // The options of the last applied filter: the same grid and palette edits again.
    if (state.options) editor.options = state.options;
    editor.image = layer;
    editor.addEventListener('pcChange', () => state.changes++);
    editor.addEventListener('pcResult', () => state.results++);
    editor.addEventListener('pcError', event => {
      state.errors.push(event.detail.message);
      log(say => say.error(event.detail.message));
    });
    editor.addEventListener('pcApply', event => {
      const { image, width, height, palette, options } = event.detail;
      state.applied.push({ width, height, imageWidth: image.width, imageHeight: image.height, palette: palette.map(({ id, hex, source, count }) => ({ id, hex, source, count })) });
      state.options = options;
      drawBuffer(document.querySelector('[data-host=result]'), image);
      swatches(document.querySelector('[data-host=result-palette]'), palette);
      lastSummary = [width, height, palette.length];
      showSummary();
      log(say => say.applied(width, height, palette.length));
      close();
    });
    editor.addEventListener('pcCancel', () => {
      state.cancelled++;
      log(() => 'pcCancel');
      close();
    });
    body.replaceChildren(editor);
    modal.shown = true;
  });

  // Escape or a click on the backdrop: the same as "Annuler".
  modal.addEventListener('modalClose', () => {
    if (!editor) return;
    state.cancelled++;
    log(say => say.closed);
    close();
  });
  document.documentElement.dataset.hostReady = 'true';
}

void start();
