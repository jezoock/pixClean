// A host application built by Vite, as the apps that embed the editor: it uses dot-stash itself (its own ds-trigger and
// ds-field, defined first) and the custom elements of PixelClean, which define the ds-* tags the editor renders that the
// host did not define (ds-panel). Both use the one @stencil/core runtime of the host.
import { defineCustomElement as defineField } from 'dot-stash/components/ds-field.js';
import { defineCustomElement as defineTrigger } from 'dot-stash/components/ds-trigger.js';
import { defineCustomElement as defineEditor } from 'pixelclean/components/pc-editor.js';

defineTrigger();
defineField();
defineEditor();
