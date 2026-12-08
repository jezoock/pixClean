// The plugin demo, built by Vite: the host defines the dot-stash elements of its own page (ds-modal, ds-trigger) and
// PixelClean, from their custom elements, on the one @stencil/core runtime of the host, then runs the host page.
import { defineCustomElement as defineModal } from 'dot-stash/components/ds-modal.js';
import { defineCustomElement as defineTrigger } from 'dot-stash/components/ds-trigger.js';
import 'dot-stash/dist/css/default.css';
import { defineCustomElement as defineEditor } from 'pixelclean/components/pc-editor.js';
import './host.css';

defineModal();
defineTrigger();
defineEditor();

await import('./host-app.js');
