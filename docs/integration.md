# Intégrer PixelClean dans une application

Ce guide s’adresse aux applications qui embarquent `<pc-editor>` comme **filtre** : un éditeur de pixel art (application web, ou application de bureau Tauri 2) lui donne une image et sa palette, l’utilisateur règle le nettoyage, et l’application récupère le résultat. Le même composant sert aussi de démo autonome.

- [Installer](#installer)
- [Enregistrer les composants](#enregistrer-les-composants)
- [dot-stash et le thème](#dot-stash-et-le-thème)
- [L’API de `<pc-editor>`](#lapi-de-pc-editor) : [propriétés](#propriétés), [événements](#événements), [méthodes](#méthodes), [types](#types)
- [Exemple : un filtre dans une boîte de dialogue](#exemple--un-filtre-dans-une-boîte-de-dialogue)
- [Le moteur dans un worker](#le-moteur-dans-un-worker)
- [Tauri 2](#tauri-2)
- [La démo](#la-démo)

## Installer

PixelClean et dot-stash ne sont pas publiés sur npm : installez les archives `.tgz` des releases GitHub, **dot-stash d’abord** (sinon npm chercherait la peerDependency sur le registre, où elle n’existe pas), puis `@stencil/core` (le runtime partagé des composants), puis PixelClean.

```bash
npm install https://github.com/jezoock/dot-stash/releases/download/v0.3.0/dot-stash-0.3.0.tgz
npm install @stencil/core@^4.45.2
npm install https://github.com/jezoock/pixClean/releases/download/v2.1.0/pixelclean-2.1.0.tgz
```

Tant que le dépôt est privé, téléchargez l’archive puis installez le fichier :

```bash
gh release download v2.1.0 -R jezoock/pixClean -p '*.tgz'
npm install ./pixelclean-2.1.0.tgz
```

L’archive se construit avec `npm pack` (qui lance `npm run build`) et se joint à la release du tag `v<version>`.

## Enregistrer les composants

### Avec un bundler (Vite, application Tauri) — recommandé

```ts
import { defineCustomElement } from 'pixelclean/components/pc-editor.js';

defineCustomElement(); // <pc-editor>, ses sous-composants et les ds-* qu’il affiche (sauf ceux que l’hôte a déjà définis)
```

Les éléments autonomes (`dist-custom-elements`) importent `@stencil/core` : l’hôte n’en a qu’un exemplaire, partagé avec dot-stash. Gardez une seule version de `@stencil/core` dans l’arbre (`npm ls @stencil/core`).

### Avec le chargeur paresseux

```ts
import { defineCustomElements } from 'pixelclean/loader';

defineCustomElements();
```

Avec Vite, le chargeur ne fonctionne **qu’en développement** : `vite build` ne copie pas les fichiers `*.entry.js` chargés à la demande. Sans bundler, servez `dist/pixelclean/` et chargez-le par une balise :

```html
<script type="module" src="/pixelclean/pixelclean.esm.js"></script>
```

### Depuis une autre bibliothèque Stencil

```tsx
import 'pixelclean/components/pc-editor.js';
```

### Plusieurs bibliothèques de composants sur la page

Chaque définition commence par `customElements.get(tag)` : si l’hôte a déjà défini un `ds-*` (avec `dot-stash/components/<tag>.js` ou le chargeur de dot-stash), c’est sa définition qui sert. La démo `www/host.html` charge ainsi le chargeur de PixelClean **puis** celui de dot-stash (pour le `ds-modal` de l’hôte) : les deux cohabitent.

## dot-stash et le thème

dot-stash est une **peerDependency** (`^0.3.0`) : l’hôte l’installe une fois, et PixelClean en compile les composants qu’il affiche (`ds-panel`, `ds-trigger`, `ds-field`, `ds-range`, `ds-select`, `ds-toggle`, `ds-toggle-group`, `ds-tooltip`, `ds-badge`, `ds-loader`, `ds-toaster`).

**Le thème est dans le composant** : aucune feuille de style à ajouter. Stencil injecte, à la première connexion de `<pc-editor>`, sa feuille de structure et le thème PixelClean (sombre), dont **toutes les règles sont préfixées par `pc-editor`** et dont les jetons sont des custom properties **déclarées sur l’élément** (sous `:where(pc-editor)`, spécificité nulle). Conséquences :

- le thème de l’hôte (par exemple le thème `default` de dot-stash, `dot-stash/dist/css/default.css`) n’atteint pas l’intérieur de l’éditeur, et le thème de l’éditeur n’atteint pas la page ;
- l’hôte adapte l’éditeur par des règles sur `pc-editor`, qui l’emportent quel que soit l’ordre des feuilles :

```css
pc-editor {
  --ds-color-primary-base: #0d9488; /* jetons du moteur dot-stash */
  --ds-font-family-default: 'IBM Plex Sans', sans-serif;
  --pc-editor-height: 100%; /* hauteur de l’éditeur (100 % de son conteneur par défaut) */
  --pc-editor-min-height: 30rem;
  --pc-editor-sidebar-width: 24rem;
}
```

L’éditeur est rendu **sans shadow DOM** (comme les composants dot-stash) : ses `ds-*` sont stylés par des règles de feuille de style. Sa mise en page suit **sa propre largeur** (requêtes de conteneur) : il s’adapte à une boîte de dialogue comme à une page entière.

## L’API de `<pc-editor>`

Les objets se donnent par **propriétés** JavaScript (pas par attributs) : `editor.image = …`. Les attributs ne servent qu’aux valeurs simples (`mode`, `heading-level`, `worker-url`). Les types sont exportés par `pixelclean` (voir [Types](#types)), et `document.createElement('pc-editor')` est un `HTMLPcEditorElement` typé.

### Propriétés

| Propriété       | Attribut        | Type                         | Défaut         | Rôle                                                                                                                                                                                                                                          |
| --------------- | --------------- | ---------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image`         | —               | `PcImageInput`               | —              | L’image à nettoyer (voir ci-dessous). Elle est copiée ou décodée, puis sa grille est détectée, sauf si `options` en donne une. Comme `setImage()`.                                                                                            |
| `hostPalette`   | —               | `HostPaletteInput[]`         | —              | La palette de l’hôte, palette par défaut du filtre : `'#ff0000'`, `[r, g, b]` ou `{ id?, rgb \| hex }`. L’`id` de chaque couleur revient dans le résultat (`palette[i].id`) ; sans `id`, une couleur est `host-<position>`.                   |
| `options`       | —               | `EngineOptionsInput`         | —              | Options du moteur de départ (n’importe quel sous-ensemble, normalisé), par exemple les `options` d’un `pcApply` précédent. **Bidirectionnelle** : l’éditeur envoie ses options par `pcChange` ; les lui rendre ne change rien. Voir plus bas. |
| `mode`          | `mode`          | `'standalone' \| 'plugin'`   | `'standalone'` | `standalone` : la démo (Importer, Exporter PNG, coller et déposer une image). `plugin` : ces actions sont remplacées par **Annuler** (`pcCancel`) et **Appliquer** (`pcApply`) ; coller et déposer sont ignorés. Reflété en attribut.         |
| `workerUrl`     | `worker-url`    | `string`                     | —              | URL du script du worker du moteur (voir [Le moteur dans un worker](#le-moteur-dans-un-worker)).                                                                                                                                               |
| `workerFactory` | —               | `() => Worker \| WorkerLike` | —              | Fabrique du worker (l’emporte sur `workerUrl`).                                                                                                                                                                                               |
| `headingLevel`  | `heading-level` | `number`                     | `2`            | Niveau des titres des panneaux (`aria-level`), à accorder au plan de la page de l’hôte.                                                                                                                                                       |
| `locale`        | `locale`        | `PcLocale`                   | `'auto'`       | Langue de l’interface : `'auto'` (la première langue du navigateur que l’éditeur connaît), `'fr'`, `'en'` ou une langue enregistrée. Réactive. Voir [Langues](#langues).                                                                      |
| `messages`      | —               | `PcMessages`                 | —              | Messages qui remplacent ceux de la langue, pour cet éditeur seulement. Voir [Langues](#langues).                                                                                                                                              |

**Images acceptées** (`PcImageInput`) : `PixelBuffer` ou `ImageData` (`{ width, height, data }`, RGBA non prémultiplié, copié), `HTMLImageElement` (attendu s’il charge encore), `HTMLCanvasElement`, `OffscreenCanvas`, `ImageBitmap`, `Blob` / `File` (décodé), ou une URL (`string` ou `URL` : `data:`, `blob:`, `http(s):`, ou le protocole d’assets de Tauri ; lue par `fetch`). Une image d’une autre origine doit être servie avec CORS, sinon le canvas est « teinté » et la lecture échoue (`pcError`).

**`options` et la grille.** Sans `options.palette`, la palette de l’hôte est la source de la palette (`source: 'host'`) ; avec (des options enregistrées), sa source et ses retouches sont gardées et seules les couleurs viennent de `hostPalette`. Un `pixelSize` dans `options` (avec `offsetX`, `offsetY`) s’applique à **l’image suivante** à la place de la détection : donnez les `options` d’un `pcApply` avant l’`image` pour retrouver exactement les mêmes réglages. Un hôte qui recopie `pcChange` dans `options` (liaison bidirectionnelle d’un framework) ne relance rien : les options identiques, une fois normalisées, sont ignorées. L’éditeur n’émet pas `pcChange` pour un changement venu de l’hôte.

**Grille multi-passes et pixel entier (options v7).** Le groupe `grid` des options règle le placement des cellules : `grid.recompute` (`'uniform'` par défaut, ou `'multipass'` avec `grid.multipass` : `adapt`, `tolerance`, `maxPasses`, `extra`) et `grid.wholePixels` (`false` par défaut ; `true` arrondit `pixelSize`, `offsetX` et `offsetY` à l’entier). Des options enregistrées avec une version antérieure (v6 et avant) sont migrées par `normalizeOptions` : `wholePixels: false`, et `recompute: 'uniform'` si le groupe manque, soit le comportement d’alors. Le groupe `grid` est conservé dans les options de `pcChange` et de `pcApply` et fait partie des préréglages et des réglages mémorisés (`persist`). Avec une grille multi-passes, `result.grid` (`xs`, `ys`, `cells`, colonnes et lignes insérées) dit où chaque cellule se trouve dans la source : c’est lui qu’il faut suivre pour reporter un pixel de la source sur une cellule, pas `pixelSize`.

### Événements

Tous bouillonnent (`bubbles`) et traversent les frontières de shadow root (`composed`).

| Événement         | `detail`         | Quand                                                                                                                                                                                                                                   |
| ----------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pcChange`        | `EngineOptions`  | Les options changent du fait de l’utilisateur ou de l’éditeur : réglages, palette, nouvelle image (grille détectée), `reset()`.                                                                                                         |
| `pcResult`        | `PcResultDetail` | Un nouveau résultat du moteur, **avec anti-rebond** (200 ms : le dernier d’une rafale). `{ result: ProcessResult, image: PixelBuffer, options }`. Pour un aperçu en direct chez l’hôte.                                                 |
| `pcApply`         | `PcApplyDetail`  | « Appliquer » ou `apply()`. `{ image, indices, width, height, palette, options, result }` : l’image nettoyée (RGBA), les indices de palette (`Int16Array`, -1 = transparent), la palette.                                               |
| `pcCancel`        | —                | « Annuler » : l’hôte ferme le filtre.                                                                                                                                                                                                   |
| `pcError`         | `PcErrorDetail`  | Une image illisible (`kind: 'image'`) ou une erreur du moteur (`kind: 'engine'`). `{ kind, code, message, error }` : `code` (`PcErrorCode`) dit quoi ; le message, dans la langue de l’éditeur, est aussi affiché dans un toast.        |
| `pcExport`        | `ExportFile`     | Un export du panneau « Export » (le PNG) ou du panneau « Palette » (le fichier `.gpl`, `.hex` ou `.pal`) : **annulable**. Sans `preventDefault()`, le fichier est téléchargé ; l’hôte peut l’annuler et prendre `detail.blob` lui-même. |
| `pcOptionsChange` | `EngineOptions`  | Ancien nom de `pcChange`, émis avec lui (compatibilité).                                                                                                                                                                                |

`pcExport` vient de `<pc-export-settings>` (PNG) et de `<pc-palette>` (palette), dans l’éditeur : écoutez-le sur `pc-editor` et typez-le `CustomEvent<ExportFile>` ; `detail.kind` dit ce qui est exporté (`'png'`, `'gpl'`, `'hex'` ou `'pal'`). L’export de la palette a quitté le panneau « Export » pour le panneau « Palette » : `<pc-export-settings>` n’exporte plus que le PNG (sa méthode `exportFile(kind)` accepte toujours les formats de palette) et `pcExportSettingsChange` n’a plus `paletteFormat`.

### Méthodes

Comme toutes les méthodes d’un composant Stencil, elles sont asynchrones.

| Méthode                         | Rôle                                                                                                                                                                        |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setImage(image: PcImageInput)` | Comme la propriété `image`, mais attendable : résolue une fois le premier résultat calculé ; **rejetée** si l’image est illisible (après `pcError`).                        |
| `getResult()`                   | Le résultat courant (`PcResultDetail`) **une fois le travail en cours terminé**, ou `undefined` sans image.                                                                 |
| `apply()`                       | Comme le bouton « Appliquer » : attend le travail en cours, émet `pcApply` et renvoie son `detail` (`undefined` sans image : rien n’est émis).                              |
| `reset()`                       | Revient aux réglages de départ : `options` et `hostPalette` de l’hôte (les retouches de palette sont oubliées), grille de `options` ou nouvelle détection. Émet `pcChange`. |

### Types

```ts
import type {
  PcImageInput, // ce que prennent `image` et `setImage()`
  PcEditorMode, // 'standalone' | 'plugin'
  PcResultDetail, // detail de pcResult
  PcApplyDetail, // detail de pcApply
  PcErrorDetail, // detail de pcError
  PcWorkerFactory, // type de workerFactory
  HostPaletteInput, // une couleur de hostPalette
  EngineOptions, // options normalisées (pcChange, PcApplyDetail.options)
  EngineOptionsInput, // ce que prend `options`
  PixelBuffer, // { width, height, data: Uint8ClampedArray } RGBA
  ProcessResult,
  PaletteEntry, // { index, id, rgb, hex, count, source, locked, edited, baseRgb }
  ExportFile, // detail de pcExport
  PcEditorCustomEvent, // l’événement typé d’un listener
  PcErrorCode, // PcErrorDetail.code : 'image-read' | 'not-an-image' | 'grid-detection' | 'processing' | 'preset-…'
  PcLocale, // ce que prend `locale`
  PcMessages, // ce que prennent `messages` et registerLocale()
  PcMessageKey, // les clés du catalogue
  Messages, // un pack complet (toutes les clés)
} from 'pixelclean';
```

## Langues

L’interface est traduite en **français** et en **anglais**. L’anglais est la langue de repli : d’une langue inconnue, et de tout message qu’une langue n’a pas.

```html
<pc-editor locale="fr"></pc-editor>
```

- `locale="auto"` (défaut) : la première langue de `navigator.languages` que l’éditeur connaît (`fr-CA` donne `fr`), sinon l’anglais. L’éditeur suit l’événement `languagechange` du navigateur.
- `locale="fr"`, `"en"`, `"en-GB"`… : une balise régionale prend sa langue de base. Une langue inconnue donne l’anglais.
- La propriété est **réactive** : la changer réaffiche tout l’éditeur (panneaux compris) dans la nouvelle langue, sans toucher aux réglages ni à l’image. Un hôte passe simplement sa propre langue : `editor.locale = app.language`.
- L’éditeur pose `lang` sur l’élément `pc-editor` (`lang="fr"`) : les technologies d’assistance lisent les textes dans la bonne langue, et les composants dot-stash y prennent leurs règles de pluriel.

**Ajouter une langue** (ou corriger une traduction) : `registerLocale(code, messages)`, exporté par `pixelclean`, enregistre des messages pour toute la page. Les messages absents viennent de la langue de base (`pt` pour `pt-BR`), puis de l’anglais. Les éditeurs déjà affichés se mettent à jour. `enMessages` (le catalogue de référence) sert de modèle :

```ts
import { enMessages, registerLocale } from 'pixelclean';
import type { Messages, PcMessages } from 'pixelclean';

// Une langue complète : le type `Messages` refuse une clé manquante ou en trop.
const de: Messages = { ...enMessages, 'editor.apply': 'Anwenden', 'editor.cancel': 'Abbrechen' /* … */ };
registerLocale('de', de);

// Ou quelques messages seulement (le reste vient de l’anglais, ou de la langue enregistrée).
const fixes: PcMessages = { 'editor.apply': 'Valider' };
registerLocale('fr', fixes);
editor.locale = 'de';
```

`unregisterLocale(code)` retire ce qui a été enregistré ; `availableLocales()` liste les langues connues ; `resolveLocale(locale)` dit laquelle sera affichée.

**Pour un seul éditeur**, la propriété `messages` prend le même objet `PcMessages`, par-dessus la langue courante (donnez un nouvel objet pour la changer) :

```ts
editor.messages = { 'editor.apply': 'Utiliser', 'palette.colorCount': { one: '{count} encre', other: '{count} encres' } };
```

**Format d’un message** : une chaîne avec des `{nom}` remplacés par leur valeur (les nombres sont formatés pour la langue, `1 234,5` en français), ou, pour un message avec un compte, une chaîne par catégorie de pluriel d’`Intl.PluralRules` (`zero`, `one`, `two`, `few`, `many`, `other` ; `other` est obligatoire et sert de repli) avec `{count}`. Les clés et leurs `{noms}` sont ceux de `enMessages`. Les erreurs de `pcError` ont un `code` stable (`PcErrorCode`) pour un hôte qui affiche ses propres messages.

Le module de traduction est sans dépendance. Les enregistrements sont partagés par toutes les copies du module dans la page (le chargeur paresseux et les éléments autonomes sont deux builds) : `registerLocale()` importé de `pixelclean` vaut aussi pour `pixelclean/components/pc-editor.js`.

## Exemple : un filtre dans une boîte de dialogue

L’hôte crée un éditeur **par session** de filtre : un nouvel élément repart des `options` données, et l’ancien libère son worker en quittant la page. (Un éditeur réutilisé garde les réglages de la session précédente, même annulée : appelez alors `reset()`.)

```ts
import { defineCustomElement as defineModal } from 'dot-stash/components/ds-modal.js';
import { defineCustomElement as defineEditor } from 'pixelclean/components/pc-editor.js';
import type { EngineOptions, PcApplyDetail } from 'pixelclean';

defineModal();
defineEditor();

let lastOptions: EngineOptions | undefined;

export function openPixelClean(layer: ImageData, palette: { id: string; rgb: [number, number, number] }[]): Promise<PcApplyDetail | null> {
  const modal = document.querySelector('ds-modal')!;
  const editor = document.createElement('pc-editor');
  editor.mode = 'plugin';
  editor.headingLevel = 3;
  editor.hostPalette = palette;
  if (lastOptions) editor.options = lastOptions; // avant l'image : même grille, mêmes retouches
  editor.image = layer;

  return new Promise(resolve => {
    const close = (value: PcApplyDetail | null) => {
      editor.remove();
      modal.shown = false;
      resolve(value);
    };
    editor.addEventListener('pcApply', event => {
      lastOptions = event.detail.options;
      close(event.detail); // event.detail.image : PixelBuffer, event.detail.indices + palette : image indexée
    });
    editor.addEventListener('pcCancel', () => close(null));
    editor.addEventListener('pcError', event => console.warn(event.detail.message));
    modal.querySelector('.dialog-body')!.replaceChildren(editor);
    modal.shown = true;
  });
}
```

```css
ds-modal {
  --ds-modal-max-width: min(80rem, 96vw);
}
ds-modal pc-editor {
  --pc-editor-height: min(85vh, 48rem);
}
```

Le résultat se reporte dans le calque de l’hôte : `new ImageData(detail.image.data, detail.image.width, detail.image.height)` pour un canvas, ou `detail.indices` (une entrée par pixel logique, `width × height`) et `detail.palette` (avec les `id` de la palette de l’hôte) pour un calque indexé. Dans le mode de sortie par défaut (`grid`), l’image a un pixel par pixel logique.

Pour un aperçu en direct dans le document de l’hôte, écoutez `pcResult` (anti-rebond) ou appelez `getResult()`.

**Frameworks.** Donnez les objets par propriétés et écoutez les événements avec `addEventListener` : en React, par une `ref` (`ref.current.image = image`, `ref.current.addEventListener('pcApply', …)` dans un effet) ; en Vue, `:image.prop="image"` et `@pcApply="…"`, en déclarant les balises `pc-` comme custom elements (`compilerOptions.isCustomElement`).

**Échap.** Dans un `ds-modal`, Échap ferme la boîte, y compris quand le focus est dans l’éditeur (où il sert aussi à abandonner une fusion de couleurs) : traitez la fermeture comme une annulation (événement `modalClose`), comme la démo.

## Le moteur dans un worker

L’éditeur exécute le moteur dans un **Web Worker** (`createEngineClient`, voir le README) :

- **le dernier gagne** : un changement de réglage ou d’image remplace le calcul en attente, dont le résultat est ignoré ; l’interface ne se bloque pas pendant le calcul ;
- un `ds-loader` (« Traitement de l’image en cours ») s’affiche dans la vue pendant le calcul, et l’élément porte `aria-busy="true"` ;
- une erreur du moteur s’affiche dans un toast (`ds-toaster`) et part en `pcError` (`kind: 'engine'`) ;
- **repli** : sans `Worker` utilisable (le script ne se charge pas, CSP, fabrique qui échoue), le moteur tourne dans le fil principal, avec les mêmes résultats.

Le worker par défaut est `worker/engine.worker.js`, cherché à côté du module de l’éditeur (`new URL('./worker/engine.worker.js', import.meta.url)`) : le build le copie à côté de `dist/components/`, `dist/esm/` et `dist/pixelclean/`, et `vite build` le reconnaît et l’émet dans ses assets. Quand ce n’est pas possible (serveur de développement de Vite avec pré-bundling, autre bundler, CSP), donnez-le :

```ts
import workerUrl from 'pixelclean/worker?url'; // Vite : l'URL du worker du paquet, en développement comme en production

editor.workerUrl = workerUrl;
// ou une fabrique :
editor.workerFactory = () => new Worker(workerUrl, { type: 'module' });
```

C’est un **worker module** (`type: 'module'`), d’un seul fichier, sans import. Changer `workerUrl` ou `workerFactory` recrée le worker et relance le calcul.

## Tauri 2

Une application Tauri 2 est une application web servie par le WebView du système (WebView2 sous Windows, WKWebView sous macOS, WebKitGTK sous Linux) : intégrez l’éditeur comme avec Vite (éléments autonomes, [ci-dessus](#avec-un-bundler-vite-application-tauri--recommandé)). Points d’attention :

**URL du worker.** Les assets sont servis par le protocole de Tauri (`tauri://localhost`, ou `http://tauri.localhost` sous Windows) : le worker émis par `vite build` (via `new URL(…, import.meta.url)` ou `pixelclean/worker?url`) en fait partie et se charge de la même origine. Importez `pixelclean/worker?url` et passez-le en `workerUrl` : c’est le plus sûr, en développement (`tauri dev`, serveur de Vite) comme en production. Les workers modules sont pris en charge par les trois WebView (WebKitGTK récent requis sous Linux : sinon, le repli dans le fil principal prend le relais).

**CSP** (`app.security.csp` de `tauri.conf.json`). Tauri ajoute des hachages et nonces pour les scripts et styles **de ses fichiers**, mais pas pour les `<style>` que Stencil injecte à l’exécution. Autorisez :

```json
{
  "app": {
    "security": {
      "csp": {
        "default-src": "'self'",
        "script-src": "'self'",
        "style-src": "'self' 'unsafe-inline'",
        "worker-src": "'self' blob:",
        "img-src": "'self' data: blob: asset: http://asset.localhost",
        "connect-src": "'self' ipc: http://ipc.localhost asset: http://asset.localhost"
      }
    }
  }
}
```

Pour éviter `'unsafe-inline'` sur `style-src`, donnez un nonce à Stencil avant de définir les éléments (`import { setNonce } from 'pixelclean/components'; setNonce(nonce);`) et ajoutez-le à la CSP. `worker-src` doit autoriser l’origine du worker (`'self'`), et `blob:` si votre `workerFactory` crée le worker depuis un Blob.

**Images du disque.** Deux façons de donner un fichier local à l’éditeur :

- lire le fichier (`readFile` de `@tauri-apps/plugin-fs`) et passer `new Blob([bytes])` à `image` : aucune configuration de protocole ;
- ou l’URL du **protocole d’assets** : activez `app.security.assetProtocol` (`"enable": true`, avec un `scope` limité aux dossiers utiles), puis `editor.image = convertFileSrc(path)` (`@tauri-apps/api/core`). L’éditeur lit l’URL par `fetch` : `asset:` / `http://asset.localhost` doivent figurer dans `connect-src` (et `img-src`).

**Enregistrer le résultat.** En mode plugin, l’hôte reçoit le tampon par `pcApply`. Pour les exports du panneau « Export » (PNG, palettes), écoutez `pcExport`, appelez `preventDefault()` (le téléchargement par lien ne convient pas à un WebView) et écrivez `new Uint8Array(await event.detail.blob.arrayBuffer())` avec `writeFile` de `@tauri-apps/plugin-fs`, après un `save()` de `@tauri-apps/plugin-dialog`.

## La démo

Deux pages, dans deux builds :

| Page                 | Build                                                        | Commande                                                     |
| -------------------- | ------------------------------------------------------------ | ------------------------------------------------------------ |
| Démo autonome        | chargeur paresseux (`www/index.html`, depuis `src/`)         | `npm start` (http://localhost:3333)                          |
| Hôte simulé (plugin) | chargeur paresseux + chargeur de dot-stash (`www/host.html`) | `npm start`, puis http://localhost:3333/host.html            |
| Les deux, avec Vite  | éléments autonomes regroupés par Vite (`demo/`)              | `npm run build`, puis `npm run demo` ou `npm run demo:build` |

L’hôte simulé (`demo/host-app.js`) n’utilise que l’API publique : il ouvre l’éditeur en mode plugin dans un `ds-modal`, avec l’image d’un calque (un sprite agrandi, flou et bruité) et sa palette, reçoit `pcApply`, dessine le résultat et liste sa palette ; il redonne les `options` appliquées à l’ouverture suivante. « Annuler », Échap ou un clic hors de la boîte ferment sans appliquer. `test/browser/plugin.test.mjs` déroule ce scénario dans les deux builds.
