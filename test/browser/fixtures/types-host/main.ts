// A host written in TypeScript against the built package (dist/types), compiled by test/browser/plugin.test.mjs: the
// types of the public API of <pc-editor> resolve from `pixelclean` and `pixelclean/components/pc-editor.js`.
import { registerLocale } from 'pixelclean';
import type { PcApplyDetail, PcEditorMode, PcImageInput, PcLocale, PcMessages, PixelBuffer } from 'pixelclean';
import { defineCustomElement } from 'pixelclean/components/pc-editor.js';

defineCustomElement();
const editor = document.createElement('pc-editor');
const mode: PcEditorMode = 'plugin';
editor.mode = mode;
const messages: PcMessages = { 'editor.apply': 'Anwenden' };
registerLocale('de', messages);
const locale: PcLocale = 'de';
editor.locale = locale;
const image: PcImageInput = new ImageData(8, 8);
editor.image = image;
editor.hostPalette = ['#000000', { id: 'white', rgb: [255, 255, 255] }];
editor.addEventListener('pcApply', event => {
  const detail: PcApplyDetail = event.detail;
  const buffer: PixelBuffer = detail.image;
  return buffer.width + detail.palette.length;
});
export async function run(): Promise<number | undefined> {
  const applied = await editor.apply();
  return applied?.width;
}
