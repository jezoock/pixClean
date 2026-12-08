// Type tests of the public API of <pc-editor>, checked by `npm run typecheck` (never run): what a host writes compiles,
// and the mistakes below are refused (`@ts-expect-error` fails the check when there is no error).
import '../../src/components';
import type { EngineOptions, EngineOptionsInput, ExportFile, PcApplyDetail, PcEditorCustomEvent, PcErrorDetail, PcImageInput, PcResultDetail, PixelBuffer } from '../../src/index';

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
  const { kind, message }: PcErrorDetail = event.detail;
  // @ts-expect-error: only 'image' or 'engine'.
  const wrong: PcErrorDetail['kind'] = 'network';
  return [kind, message, wrong];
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
