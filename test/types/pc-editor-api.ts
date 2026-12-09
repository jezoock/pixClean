// Type tests of the public API of <pc-editor>, checked by `npm run typecheck` (never run): what a host writes compiles,
// and the mistakes below are refused (`@ts-expect-error` fails the check when there is no error).
import '../../src/components';
import { getTranslator, registerLocale } from '../../src/index';
import type {
  EngineOptions,
  EngineOptionsInput,
  ExportFile,
  Messages,
  PcApplyDetail,
  PcEditorCustomEvent,
  PcErrorCode,
  PcErrorDetail,
  PcImageInput,
  PcMessages,
  PcResultDetail,
  PixelBuffer,
} from '../../src/index';

declare const editor: HTMLPcEditorElement;

// Props.
editor.mode = 'plugin';
editor.mode = 'standalone';
// @ts-expect-error: only 'standalone' or 'plugin'.
editor.mode = 'modal';
editor.headingLevel = 3;
editor.hostPalette = ['#ff0000', [0, 255, 0], { id: 'blue', rgb: [0, 0, 255] }, { id: 'ink', hex: '#1a1c2c' }];
editor.options = { pixelSize: 8, maxColors: 12, palette: { source: 'host' } };
// @ts-expect-error: not an engine option.
editor.options = { pixelSize: '8' };
editor.workerUrl = '/assets/engine.worker.js';
editor.workerFactory = () => new Worker('/engine.worker.js', { type: 'module' });

// Languages.
editor.locale = 'auto';
editor.locale = 'en';
editor.locale = 'pt-BR';
editor.messages = { 'editor.apply': 'Use', 'palette.colorCount': { one: '{count} ink', other: '{count} inks' } };
// @ts-expect-error: not a key of the catalog.
editor.messages = { 'editor.aply': 'Use' };
// @ts-expect-error: a plural message needs its `other` form.
editor.messages = { 'palette.colorCount': { one: '{count} ink' } };
const german: PcMessages = { 'editor.apply': 'Anwenden' };
registerLocale('de', german);
// @ts-expect-error: a complete pack has every key.
const incomplete: Messages = { 'editor.apply': 'Anwenden' };
const tr = getTranslator('fr');
tr.t('editor.apply');
tr.t('palette.colorCount', { count: 3 });
// @ts-expect-error: the message has a placeholder: its value is required.
tr.t('palette.addPicked');
// @ts-expect-error: not a placeholder of the message.
tr.t('palette.addPicked', { color: '#fff' });
// @ts-expect-error: not a key of the catalog.
tr.t('editor.nope');

// Every kind of image.
const images: PcImageInput[] = [
  { width: 1, height: 1, data: new Uint8ClampedArray(4) },
  new ImageData(1, 1),
  new Image(),
  document.createElement('canvas'),
  new Blob(),
  'https://example.com/sprite.png',
  new URL('https://example.com/sprite.png'),
];
editor.image = images[0];
// @ts-expect-error: not an image.
editor.image = 42;

// Events: typed details.
editor.addEventListener('pcChange', (event: PcEditorCustomEvent<EngineOptions>) => {
  const options: EngineOptionsInput = event.detail;
  editor.options = options;
});
editor.addEventListener('pcResult', event => {
  const detail: PcResultDetail = event.detail;
  const image: PixelBuffer = detail.image;
  const count: number = detail.result.palette.length + image.width;
  return count;
});
editor.addEventListener('pcApply', event => {
  const { image, indices, width, height, palette, options }: PcApplyDetail = event.detail;
  const first: number = indices[0];
  const ids: string[] = palette.map(entry => entry.id);
  return [image.data, first, width, height, ids, options.version];
});
editor.addEventListener('pcCancel', event => {
  const nothing: void = event.detail;
  return nothing;
});
editor.addEventListener('pcError', event => {
  const { kind, code, message }: PcErrorDetail = event.detail;
  const known: PcErrorCode = code;
  // @ts-expect-error: only 'image' or 'engine'.
  const wrong: PcErrorDetail['kind'] = 'network';
  return [kind, known, message, wrong, incomplete];
});
// pcExport comes from the export panel inside the editor (it bubbles): its detail is an `ExportFile`.
editor.addEventListener('pcExport', event => {
  const { filename, blob }: ExportFile = (event as CustomEvent<ExportFile>).detail;
  event.preventDefault();
  return [filename, blob];
});

// Methods.
async function methods(): Promise<void> {
  await editor.setImage(new Blob());
  const result: PcResultDetail | undefined = await editor.getResult();
  const applied: PcApplyDetail | undefined = await editor.apply();
  await editor.reset();
  // @ts-expect-error: setImage needs an image.
  await editor.setImage();
  void [result, applied];
}
void methods;

// document.querySelector knows the element.
const found: HTMLPcEditorElement | null = document.querySelector('pc-editor');
void found;
