# PixelClean

Nettoyage de pixel art généré par IA (détection de grille, échantillonnage anti-mixels, réduction de palette), distribué comme **composant web réutilisable** : `<pc-editor>`, une bibliothèque **Stencil 4** construite sur les composants et le moteur SCSS de [**dot-stash**](https://github.com/jezoock/dot-stash). Elle s'intègre comme un plugin dans d'autres applications (application web d'édition pixel art, application Tauri 2).

> État : `<pc-editor>` pose la mise en page (en-tête et actions, barre latérale à trois panneaux, zone de vue) et le thème. La zone de vue affiche l'image dans `<pc-viewport>` (tâche U-2) : image importée, nettoyée par le moteur sur la grille détectée. Les panneaux « Grille & anti-mixels » et « Export » (tâche U-3) et l'import (bouton, collage, glisser-déposer) sont en place, et la palette (`<pc-palette>`, tâche U-4) remplit le panneau « Palette ». L'éditeur s'intègre comme **filtre** dans un éditeur hôte (`mode="plugin"`, tâche U-6) : l'hôte donne l'image et sa palette, et récupère le résultat (`pcApply`) ; le moteur tourne dans un Web Worker. **Guide d'intégration : [docs/integration.md](docs/integration.md).**

## Architecture

```text
src/
  components/pc-editor/   <pc-editor> : pc-editor.tsx, sa feuille de structure (pc-editor.scss) et son readme (généré) ;
                          les types de son API publique (editor-api.ts), la lecture des images de l'hôte (image-input.ts)
                          et ses options de départ (editor-state.ts, testé par Vitest)
  components/pc-viewport/ <pc-viewport> : la vue de l'image (voir plus bas), ses utilitaires purs (viewport-math.ts, testés par Vitest)
  components/pc-palette/  <pc-palette> : l'inspecteur de palette (voir plus bas), sa logique pure (palette-model.ts, testée par Vitest)
  themes/pixelclean/      le thème PixelClean, construit avec le moteur SCSS de dot-stash
    _tokens.scss          le moteur dot-stash configuré (palette sombre, polices, tailles)
    _base.scss            styles de base, limités à pc-editor (box model, focus, mouvement réduit…)
    components/           les habillages : de l'éditeur (_editor) et des ds-* qu'il affiche
    index.scss            point d'entrée : 2e feuille de style de <pc-editor>
  engine/                 le moteur de traitement (TypeScript pur), testé par Vitest ; sans texte d'interface
  i18n/                   la traduction de l'interface : module sans dépendance (i18n.ts), catalogue de référence
                          (messages/en.ts) et packs (messages/fr.ts) ; voir « Langues »
  components.d.ts         typages des composants (généré par Stencil)
  index.html              démo autonome (www/index.html)
  host.html               démo d'intégration : un hôte simulé qui ouvre l'éditeur en mode plugin (www/host.html)
  worker/                 le moteur hors du fil principal : EngineClient (client.ts), point d'entrée du worker (engine.worker.ts)
  index.ts                entrée du paquet (types, EngineClient)
demo/                     l'application de démo : l'hôte simulé (host-app.js, partagé avec www/host.html) et les deux pages,
                          construites par Vite depuis les éléments autonomes (npm run demo, npm run demo:build)
docs/integration.md       guide d'intégration : installation, enregistrement, thème, API, worker, Tauri
scripts/build-worker.mjs  empaquette le worker : dist/worker/engine.worker.js
test/browser/             tests navigateur du build de production (Playwright)
test/types/               tests de types de l'API publique (vérifiés par npm run typecheck)
stencil.config.ts         sorties dist, dist-custom-elements, docs-readme et www
```

### Sorties du build (`npm run build`)

| Chemin                              | Contenu                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| `dist/components/pc-editor.js`      | Élément autonome (`dist-custom-elements`) : `defineCustomElement()` et la classe, avec ses types |
| `loader/`, `dist/esm/`, `dist/cjs/` | Chargeur paresseux (`defineCustomElements()`) et le code chargé à la demande                     |
| `dist/collection/`                  | Collection Stencil, pour une autre bibliothèque Stencil                                          |
| `dist/types/`                       | Déclarations de types (`HTMLPcEditorElement`, `JSX.PcEditor`…)                                   |
| `www/`                              | Démos (`src/index.html`, `src/host.html`), servies par `npm start` et utilisées par les tests    |

`exports` du `package.json` : `pixelclean` (types), `pixelclean/loader`, `pixelclean/components` (utilitaires du runtime : `setNonce`, `setAssetPath`…), `pixelclean/components/pc-<nom>.js`, `pixelclean/engine` (le moteur, sans DOM), `pixelclean/worker` (le worker du moteur) et `pixelclean/themes/pixelclean` (le thème SCSS, à importer dans l'hôte avec dot-stash installé).

### Light DOM

`<pc-editor>` est rendu **sans shadow DOM** (`shadow: false`), comme les composants dot-stash qu'il affiche :

- l'apparence des `ds-*` vient de règles de feuille de style sur leurs classes (`.ds-button.--stl-1`, `.ds-panel__title`…), écrites par le thème : dans un shadow root, il faudrait y réinjecter tout le thème et ses jetons ;
- leurs `<slot>` sont émulés par Stencil dans le light DOM, et certains trouvent leurs éléments par des requêtes sur `document` (`ds-trigger target="…"`, `<label for>` de `ds-field`) ou lisent les jetons sur la page (`tokens.getBreakpoints()`), ce que la frontière d'un shadow root casserait ;
- l'hôte peut adapter le composant avec du CSS ordinaire.

L'isolation est assurée autrement : **toutes les règles sont préfixées par `pc-editor`**, les jetons sont des custom properties **déclarées sur l'élément `pc-editor`** (jamais sur `:root`, `html` ou `body`), le composant ne rend aucun `id` propre et n'écoute pas `window` ni `document`. En contrepartie, des règles très générales de l'hôte (`button { … }`) peuvent atteindre l'intérieur de l'éditeur ; les règles du thème, plus spécifiques (`pc-editor .ds-button`), l'emportent sur les sélecteurs de type de l'hôte.

### dot-stash

dot-stash est une **peerDependency** (`^0.3.0`) : l'hôte installe dot-stash une fois, dans la version qu'il choisit, et PixelClean l'utilise (il est aussi en devDependency, pour le build).

Les `ds-*` affichés par l'éditeur sont importés selon la méthode du README de dot-stash pour une **autre bibliothèque Stencil** : un import à effet de bord du module de chaque balise, dans le fichier du composant qui la rend (`import 'dot-stash/components/ds-panel.js';`). Stencil compile alors ces composants depuis la collection dot-stash dans le build de PixelClean (`excludeUnusedDependencies` : seulement ceux que l'éditeur rend : `ds-badge`, `ds-field`, `ds-loader`, `ds-panel`, `ds-range`, `ds-select`, `ds-toaster`, `ds-toggle`, `ds-toggle-group`, `ds-tooltip` et `ds-trigger`), et le `defineCustomElement()` de `<pc-editor>` (ou le chargeur) les définit avec lui.

Pas de double enregistrement : chaque définition commence par `customElements.get(tag)`. Si l'hôte a déjà défini un `ds-*` (avec `dot-stash/components/<tag>.js`), c'est sa définition qui sert, et PixelClean ne redéfinit que les balises manquantes. Gardez un seul `@stencil/core` dans l'hôte (même plage de versions, dédupliquée) : les éléments de dot-stash et de PixelClean partagent alors son runtime.

## Installer et monter le composant dans un hôte

PixelClean et dot-stash ne sont pas publiés sur npm : on installe les archives `.tgz` des releases GitHub, **dot-stash d'abord** (npm chercherait sinon la peerDependency sur le registre, où elle n'existe pas).

```bash
npm install https://github.com/jezoock/dot-stash/releases/download/v0.3.0/dot-stash-0.3.0.tgz
npm install @stencil/core@^4.45.2
npm install https://github.com/jezoock/pixClean/releases/download/v2.1.0/pixelclean-2.1.0.tgz
```

L'archive se construit avec `npm pack` (qui lance `npm run build`), puis se joint à la release GitHub du tag `v<version>`. Tant que le dépôt est privé, téléchargez-la d'abord (`gh release download v2.1.0 -R jezoock/pixClean -p '*.tgz'`) et installez le fichier.

### Avec un bundler (Vite, application Tauri 2…) — recommandé

```ts
import { defineCustomElement } from 'pixelclean/components/pc-editor.js';

defineCustomElement(); // définit <pc-editor>, et les ds-* qu'il affiche si l'hôte ne les a pas déjà définis
```

```html
<pc-editor heading-level="2"></pc-editor>
```

Aucune feuille de style à ajouter : le thème est une feuille du composant, injectée par Stencil à sa première connexion. L'éditeur occupe la hauteur de son conteneur (`--pc-editor-height`, `100%` par défaut, `--pc-editor-min-height` `30rem`) ; sa mise en page suit **sa propre largeur** (requêtes de conteneur), pas celle de la fenêtre.

Les styles sont injectés dans des éléments `<style>` : sous une CSP stricte (Tauri), autorisez `style-src 'unsafe-inline'` ou donnez un nonce, `import { setNonce } from 'pixelclean/components'; setNonce(nonce);`, avant `defineCustomElement()`.

### Avec le chargeur paresseux

```ts
import { defineCustomElements } from 'pixelclean/loader';

defineCustomElements();
```

Comme pour dot-stash : avec Vite, **en développement seulement** (`vite build` ne copie pas les fichiers `*.entry.js` chargés à la demande). Sans bundler, servez `dist/pixelclean/` (ou `www/build/`) et chargez `pixelclean.esm.js` par une balise `<script type="module">`.

### Depuis une autre bibliothèque Stencil

```tsx
import 'pixelclean/components/pc-editor.js'; // <pc-editor> devient un composant de la bibliothèque
```

### L'API : propriétés, événements, méthodes

Résumé ; le détail, les types et un exemple complet sont dans le [guide d'intégration](docs/integration.md#lapi-de-pc-editor).

| Propriétés                       | Rôle                                                                                                                                          |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `image`                          | L'image à nettoyer : `PixelBuffer`, `ImageData`, `HTMLImageElement`, canvas, `ImageBitmap`, `Blob`/`File` ou URL (normalisée)                 |
| `hostPalette`                    | La palette de l'hôte, palette par défaut du filtre (`'#ff0000'`, `[r, g, b]`, `{ id?, rgb }`) ; ses `id` reviennent                           |
| `options`                        | `EngineOptionsInput` de départ, bidirectionnelle avec `pcChange` (les mêmes options rendues ne changent rien)                                 |
| `mode` (`mode`)                  | `standalone` (Importer, Exporter PNG) ou `plugin` (Annuler, Appliquer)                                                                        |
| `workerUrl`, `workerFactory`     | Le worker du moteur (URL du script, ou fabrique)                                                                                              |
| `headingLevel` (`heading-level`) | Niveau des titres des panneaux (`aria-level`), à accorder au plan de la page de l'hôte (`2`)                                                  |
| `persist`, `storage`             | Mémorise les réglages et les préréglages perso (`localStorage` ou `{ get, set }` de l'hôte) ; voir « Historique, préréglages et persistance » |
| `locale` (`locale`), `messages`  | Langue de l'interface (`'auto'`, `'fr'`, `'en'` ou une langue enregistrée ; réactive) et messages remplacés ; voir « Langues »                |

| Événements                                        | Méthodes                                                              |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `pcChange` (`EngineOptions`)                      | `setImage(image)` : résolue au premier résultat, rejetée si illisible |
| `pcResult` (résultat et image, anti-rebond)       | `getResult()` : le résultat, une fois le calcul en cours terminé      |
| `pcApply` (image, indices, palette, options)      | `apply()` : comme « Appliquer », renvoie le `detail` de `pcApply`     |
| `pcCancel`, `pcError` (`{ kind, code, message }`) | `reset()` : retour aux `options` et à la `hostPalette` de l'hôte      |
| `pcExport` (annulable, du panneau Export)         |                                                                       |

Le détail (propriétés, custom properties, dépendances) est dans [src/components/pc-editor/readme.md](src/components/pc-editor/readme.md), généré à chaque build.

## Langues

L'interface existe en français et en anglais (langue de repli). `locale="auto"` (défaut) suit `navigator.languages` ; `locale="fr"` ou `"en"` l'impose, et la changer réaffiche tout l'éditeur. Un hôte ajoute une langue ou corrige des messages avec `registerLocale(code, messages)` (exporté par `pixelclean`), ou pour un seul éditeur avec la propriété `messages`. Détail : [guide d'intégration](docs/integration.md#langues).

**Ajouter un texte à l'interface** (pour les contributeurs) :

1. Ajouter la clé dans `src/i18n/messages/en.ts`, le catalogue de référence (clé `<composant>.<nom>`, `{nom}` pour une valeur, un objet `{ one, other }` avec `{count}` pour un pluriel).
2. L'ajouter dans `src/i18n/messages/fr.ts` : `npm run typecheck` échoue tant qu'elle y manque, et un test (`src/i18n/i18n.spec.ts`) vérifie que les deux packs ont les mêmes `{noms}`.
3. Dans le composant : `this.tr.t('cle', { nom: valeur })` (le getter `tr` de chaque composant ; les paramètres sont vérifiés par le type de la clé), `this.tr.rich(…)` pour mettre une valeur en forme (`<strong>`).

Le moteur (`src/engine`) ne produit pas de texte d'interface : il renvoie des codes (comme `PaletteImportError.code`), que l'interface traduit. Le composant passe `locale` et `messages` à ses sous-composants.

## Les réglages : `<pc-grid-settings>` et `<pc-export-settings>`

`<pc-editor>` détient les options du moteur (`EngineOptions`, via `normalizeOptions`) : les panneaux les reçoivent en propriétés et signalent les changements par des événements. Un changement de grille ne touche jamais `options.palette` (les retouches de palette sont conservées) ; le moteur est relancé après un court délai (anti-rebond de 150 ms), tout de suite après un import ou une détection. Le moteur tourne dans un Web Worker (voir « Moteur hors du fil principal ») : le dernier calcul demandé gagne, un `ds-loader` s'affiche pendant le calcul, et une erreur s'affiche dans un toast (`ds-toaster`) et part en `pcError`.

| Composant              | Propriétés                                                                     | Événements                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `<pc-grid-settings>`   | `options`, `detection`, `result`, `disabled`, `presets`, `presetId`, `picking` | `pcGridChange` (`GridPatch`), `pcAutoDetect`, `pcPresetApply`, `pcPresetSave`, `pcPresetRename`, `pcPresetDelete`, `pcBackgroundPick` |
| `<pc-export-settings>` | `result`, `output`, `basename`                                                 | `pcExport` (annulable : `ExportFile`), `pcExportSettingsChange`, `pcOutputChange` ; méthode `exportFile(kind)`                        |
| `<pc-palette>`         | `settings`, `result`, `basename` (voir « La palette »)                         | `pcPaletteChange`, `pcPaletteHighlight`, `pcExport` (annulable : `ExportFile`, le fichier de palette) ; méthode `selectPicked(pick)`  |
| `<pc-editor>`          | voir « L'API »                                                                 | `pcChange` (`EngineOptions` normalisées ; `pcOptionsChange`, son ancien nom, est émis avec)                                           |

L'export (échelle entière 1 à 32, PNG indexé ou RGBA, palette `.gpl`, `.hex` ou `.pal`) utilise les encodeurs de `src/engine/export` : le panneau « Export » exporte le PNG, le panneau « Palette » exporte la palette (sous « Annuler toutes les modifications »). Les deux émettent le même `pcExport`. Par défaut, la démo autonome télécharge le fichier (Blob et lien) ; un hôte appelle `preventDefault()` sur `pcExport` pour le récupérer lui-même (`detail.blob`, `detail.data`, `detail.filename`).

En mode autonome, l'import passe par le bouton « Importer », le collage (`paste`) et le dépôt de fichiers (`drop`) (en mode plugin, l'image vient de l'hôte : `image`, `setImage()`) : les écouteurs sont posés sur l'élément `pc-editor` (jamais sur `window` ni `document`) et retirés à la déconnexion. Une nouvelle image remet à zéro les retouches de palette, qui portaient sur les couleurs de l'ancienne.

### Pixel entier et grille multi-passes

- **Pixel entier** (`grid.wholePixels`, désactivé par défaut) : la taille de pixel et les décalages restent des nombres entiers. Les champs passent au pas de 1, une valeur saisie est arrondie, les valeurs fractionnaires en cours sont arrondies à l'activation et le résultat d'une détection l'est aussi tant que l'interrupteur est actif. L'arrondi est fait par `normalizeOptions` (options du moteur v7) : il vaut aussi pour les options données par l'hôte et pour un préréglage.
- **Recalcul de la grille** (`grid.recompute`) : « Uniforme » (toutes les cellules ont la taille de pixel, comportement par défaut) ou « Multi-passes » (les bords des cellules se placent sur les transitions de couleur de la source, pour les sprites dont les pixels n'ont pas tous la même taille). En multi-passes, le panneau affiche l'adaptation (« Grille irrégulière » = `lines`, « Cellules libres » = `cells`), la tolérance de propreté (50 à 100 %), le nombre maximal de passes (1 à 32) et le traitement des pixels en trop (« Tout garder » = `keep-all`, « Conserver le ratio » = `preserve-ratio`), chacun avec une aide (`ds-tooltip`), puis l'état du dernier résultat : passes effectuées, cellules encore mélangées, taille de la grille, colonnes et lignes insérées.
- **Dans la vue** : avec une grille multi-passes, chaque cellule du résultat est posée sur sa vraie étendue de la source (`result.grid.xs` × `ys`, ou son rectangle pour les cellules libres), la grille affichée (bouton « Grille ») suit ces vraies cellules et teinte les colonnes et lignes insérées (`--pc-viewport-grid-inserted-color`), et le survol comme la pipette retrouvent la cellule par recherche dichotomique dans `xs`/`ys`.

### Fond, distance des couleurs et taille de sortie

Le panneau « Grille & anti-mixels » expose aussi le nettoyage **pixel-perfect** (`cleanup.pixelPerfect`, dans les préréglages) et : la **distance des couleurs** (`metric` : redmean ou OKLab) et la **suppression du fond** (`background` : mode, tolérance, fond relié aux bords ou toutes les cellules correspondantes, liste de couleurs en hexadécimal, ou point choisi avec la **pipette** : le bouton affiche la vue « Source » jusqu'au clic sur l'image, Échap annule). Le panneau « Export » expose la **taille de l'image rendue** (`output` : une cellule par pixel, agrandi par blocs, taille de la source). La vue reste à la résolution des cellules quelle que soit la taille de sortie.

## Historique, préréglages et persistance

- **Annuler / rétablir** : chaque changement des options (réglages, palette) est une étape ; une rafale de changements du même réglage (glissement d'un curseur) n'en fait qu'une. Boutons « Défaire » / « Rétablir » dans l'en-tête, Ctrl/Cmd+Z, Ctrl/Cmd+Maj+Z et Ctrl+Y, écoutés sur l'élément `pc-editor` seulement et ignorés dans un champ de saisie. Une nouvelle image (ou une palette d'hôte qui change) repart d'un historique vide. Logique pure : `src/components/history/history.ts`.
- **Préréglages** : des préréglages intégrés (« Capture d'écran upscalée », « Sprite IA flou », « Fidèle ») et des préréglages perso (enregistrer, renommer, supprimer), dans le panneau « Grille & anti-mixels » : trois boutons à icône (enregistrer sous, renommer, supprimer, avec nom accessible et infobulle) à côté du menu ; chacun ouvre une boîte de dialogue (`ds-modal`) : nom du préréglage (Entrée valide, Échap annule, les refus — nom vide ou déjà pris — s'affichent dans la boîte) ou confirmation de la suppression. Renommer et supprimer sont inactifs pour un préréglage intégré. Un préréglage est un JSON d'`EngineOptions` **sans** ce qui dépend de l'image ou de l'hôte : taille de pixel et décalages, retouches de palette, couleurs de l'hôte, point de fond. L'appliquer garde ces éléments. Le groupe `grid` (recalcul uniforme ou multi-passes et ses réglages, pixel entier) en fait partie ; un préréglage enregistré avant (options v6 ou plus anciennes) reçoit ses valeurs par défaut (grille uniforme, pixel entier désactivé), le comportement qu'il avait. Logique pure : `src/components/presets/presets.ts`.
- **Persistance** (`persist`) : les derniers réglages (ceux d'un préréglage) et les préréglages perso sont écrits sous `pixelclean:settings` et `pixelclean:presets`, dans une enveloppe `{ version, data }` ; à la lecture, les données passent par `normalizeOptions` (migrations des versions d'options) et une enveloppe d'une version inconnue est ignorée. Tout accès est protégé par `try/catch` : un stockage absent, plein ou corrompu ne casse pas l'éditeur. Logique : `src/components/persistence/persistence.ts`.

## La vue : `<pc-viewport>`

`<pc-viewport>` affiche la source et le résultat du moteur dans la région de vue de l'éditeur. Les deux images vivent dans **le même plan, celui de la source** : le résultat est posé à l'emplacement de sa grille (`grid` : pixels source par pixel logique et phase), si bien que l'avant et l'après coïncident, et que le zoom et le déplacement sont communs à tous les modes. Les canvas sont dessinés au plus proche voisin, à la densité de pixels de l'écran : les pixels restent nets à tout zoom.

| Propriété        | Rôle                                                                                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`         | `PixelBuffer` de l'image à nettoyer                                                                                                                                  |
| `result`         | `ProcessResult` du moteur (sans lui, seule la source s'affiche)                                                                                                      |
| `grid`           | `GridParams` : place le résultat sur la source et dessine la grille (grille uniforme ; une grille multi-passes suit `result.grid`)                                   |
| `mode`           | `split` (séparateur avant/après), `side` (côte à côte, zoom et déplacement synchronisés), `result` ou `source`                                                       |
| `showGrid`       | Grille des cellules détectées sur la source, des pixels de sortie sur le résultat                                                                                    |
| `highlightIndex` | Indice, dans `result.palette`, d'une couleur à mettre en évidence : ses pixels du résultat restent tels quels, les autres sont assombris (`--pc-viewport-dim-color`) |

Événements : `pcPickColor` (`{ x, y, rgb, alpha, paletteIndex?, cell?, target }`, au clic ou sur Entrée ; `x`/`y` en pixels source, ou en pixels logiques pour le résultat ; `cell` : pour un pixel de la source, la cellule du résultat où il tombe, sur la vraie grille) et `pcViewChange` (`{ mode, zoom, showGrid }`). Méthodes : `fit()`, `actualSize()`, `zoomIn()`, `zoomOut()`.

Interactions : molette et pincement zooment **autour du curseur** ; glisser, glisser avec Espace ou avec le bouton du milieu déplace l'image ; boutons −, +, Ajuster et 1:1 (1:1 est bien 100 % : un pixel source par pixel CSS). Au clavier (l'image prend le focus) : les flèches déplacent le curseur de pixel, Maj + flèches déplacent la vue, Entrée prélève la couleur, `+`, `-`, `0` (ajuster) et `1` (100 %) zooment ; le séparateur est un curseur (`role="slider"`, flèches, Début, Fin).

Le composant ne garde aucun écouteur global après sa déconnexion : son `ResizeObserver` est déconnecté, et les écouteurs `keydown`/`keyup` du document (suivre la touche Espace), posés seulement tant que le pointeur est sur l'image, sont retirés. Les calculs (zoom, déplacement, ajustement, grille) sont des fonctions pures (`viewport-math.ts`).

Il se met en forme avec le thème de `<pc-editor>` (jetons `--pc-viewport-*` déclarés par le thème) : il se monte dans l'éditeur.

## La palette : `<pc-palette>`

`<pc-palette>` remplit le panneau « Palette » de la barre latérale (`data-region="palette"`). Il ne garde aucun état du moteur : l'éditeur lui donne les options de palette qu'il possède (`settings` : budget de couleurs, source, couleurs de l'hôte, modifications, c'est-à-dire `maxColors` et `palette` des options du moteur) et le `result` qui en découle, et applique les nouveaux réglages que le composant envoie (`pcPaletteChange`). La logique (réglages, modifications, ce que montrent les pastilles) est du TypeScript pur, dans `palette-model.ts`, testée par Vitest.

- **Source** (`ds-select`) : _Automatique_ (K-Means d'après l'image), _Palette fournie_ (la palette de l'hôte telle quelle) ou _Palette fournie, ajustée_ (ses couleurs les plus utilisées servent de point de départ). Avec `hostPalette`, la palette de l'hôte est la source par défaut ; sans palette, ces deux choix sont désactivés. « Importer une palette… » lit un fichier `.gpl`, `.hex` ou `.pal` (`parsePalette` du moteur) et en fait la palette fournie ; un fichier illisible, vide ou d'un autre format est refusé avec un message. Sur une palette fournie telle quelle, le nombre de couleurs ne compte que si « Limiter aux couleurs les plus utilisées » est activé.
- **Nombre de couleurs** (`ds-range`) : le budget `maxColors`, appliqué pendant le glissement.
- **Pastilles** : une par couleur, avec sa part de l'image (pourcentage, barre d'usage relative à la couleur la plus utilisée ; le nombre de pixels est dans l'infobulle `ds-tooltip`) et son état : cadenas (verrouillée), crayon (modifiée), plus (ajoutée). Une couleur supprimée ou fusionnée quitte la grille et apparaît sous « Couleurs retirées », d'où « Rétablir » la ramène.
- **Inspecteur** de la couleur sélectionnée : Modifier… (une boîte de dialogue avec le champ hexadécimal, `#RRGGBB`, et le sélecteur de couleur natif, qui se suivent), Verrouiller / Déverrouiller, Réinitialiser, Fusionner dans… (on choisit ensuite la pastille de destination ; Échap ou Annuler abandonne) et Supprimer. Réinitialiser et Supprimer demandent une confirmation. « Ajouter une couleur » ouvre la même boîte de dialogue, qui propose la couleur du pixel prélevé dans la source (sinon une copie de la couleur sélectionnée) ; confirmée, elle ajoute une couleur fixe et monte le budget d'un cran ; la supprimer le rend. « Annuler toutes les modifications » (après confirmation) oublie toutes les modifications ; elles sont aussi oubliées quand on ouvre une autre image.
- **Export de la palette** : sous « Annuler toutes les modifications », le format (`.gpl`, `.hex` ou `.pal`) et « Exporter la palette ». Le fichier est construit avec les couleurs de la palette éditée et émis par `pcExport` (annulable, `detail: ExportFile`, qui remonte jusqu'à `<pc-editor>`) ; sans `preventDefault()`, il est téléchargé. `basename` donne le nom du fichier (`pixelclean` par défaut).
- **Boîtes de dialogue** : les questions du panneau (la couleur à ajouter ou à modifier, la confirmation d'une suppression ou d'une réinitialisation) passent par `ds-modal`, comme celles des préréglages, avec l'assistant partagé `src/components/dialog/dialog.tsx` (`Dialog`, `focusDialog`) : titre et description reliés à la boîte (`aria-labelledby`, `aria-describedby`), focus dans la boîte, Tab et Maj+Tab qui y restent, Échap ou clic sur le fond qui annule, retour du focus au bouton d'origine ; Entrée valide depuis un champ. Il n'y a plus de `window.prompt()` ni de `window.confirm()`.
- **Avec la vue** : survoler ou focaliser une pastille met ses pixels en évidence dans le résultat (`highlightIndex` de `<pc-viewport>`, via l'événement `pcPaletteHighlight`) ; la pipette de la vue (`pcPickColor`) sélectionne la pastille du pixel prélevé (celle de son indice de palette, ou la plus proche en couleur pour un pixel de la source).
- **Clavier et lecteurs d'écran** : une seule pastille dans l'ordre de tabulation ; flèches, Début et Fin les parcourent, Entrée ou Espace sélectionne, Échap abandonne une fusion (le premier Échap ne fait que fermer l'infobulle si elle est affichée). Chaque pastille se nomme par sa couleur et ses états (« #DC1E1E, verrouillée »), et chaque action est annoncée dans une région `status`. Tous les textes sont traduits (voir « Langues »).

![Le panneau Palette d'<pc-editor> : source, nombre de couleurs, pastilles, inspecteur, et les pixels de la couleur survolée mis en évidence dans la vue](docs/pc-palette.png)

Il se met en forme avec le thème de `<pc-editor>` (jetons `--pc-palette-*` déclarés par le thème) et se monte dans l'éditeur.

## Moteur hors du fil principal : `EngineClient`

`createEngineClient()` (exporté par `pixelclean`) exécute `autoDetectGrid` et `processPixelArt` dans un Web Worker. L'API est à base de promesses ; les tampons du résultat sont **transférés** (pas copiés).

```ts
import { createEngineClient, isAbortError } from 'pixelclean';

const engine = createEngineClient();
try {
  const grid = await engine.detectGrid(imageData);
  const result = await engine.process(imageData, { pixelSize: grid.pixelSize, maxColors: 12 }, { previousPalette });
} catch (error) {
  if (!isAbortError(error)) throw error; // requête remplacée ou annulée : ignorer
}
engine.terminate(); // au démontage
```

- **Le dernier gagne**, par type de requête : un nouvel appel à `process` (ou `detectGrid`) remplace celui en attente, dont la promesse est rejetée par une `AbortError` (`isAbortError(error)`), et sa réponse tardive est ignorée. `process` et `detectGrid` ne s'annulent pas entre eux.
- `engine.processDebounced(source, options, context, { delay })` attend `delay` ms (150 par défaut) un appel plus récent avant d'envoyer ; les appels écartés sont rejetés par une `AbortError`.
- Chaque méthode accepte `{ signal }` (`AbortSignal`) ; `terminate()` rejette les requêtes en attente et libère le worker.
- La source est **copiée** vers le worker (l'appelant garde son tampon) ; `transferSource: true` la transfère à la place (le tampon de l'appelant est alors détaché).
- **Repli** : sans `Worker` (tests, SSR, hôte qui l'interdit), ou si le worker ne se charge pas, le calcul se fait dans le fil courant avec la même API et les mêmes résultats (`engine.mode` vaut `'worker'` ou `'in-thread'`). `createEngineClient({ inThread: true })` force ce mode. Le calcul en fil courant reste asynchrone, mais bloque le fil pendant son exécution.
- L'annulation est **coopérative côté client seulement** : un calcul déjà commencé dans le worker va à son terme (son résultat est jeté), le suivant attend la fin du précédent.

### Fournir son propre worker

Le worker par défaut est `engine.worker.js`, cherché à côté du module du client (`new URL('./worker/engine.worker.js', import.meta.url)`) : le build le copie à côté de `dist/esm/`, `dist/components/` et `dist/pixelclean/`, et le publie aussi sous `pixelclean/worker`. Un hôte qui ne peut pas s'en contenter (bundler qui ne réécrit pas l'URL, Tauri, CSP) donne le sien :

```ts
import workerUrl from 'pixelclean/worker?url'; // Vite : URL du worker empaqueté

createEngineClient({ workerUrl });
// ou, avec une fabrique (worker de l'hôte, Blob…) : tout objet qui a postMessage, terminate, onmessage et onerror
createEngineClient({ createWorker: () => new Worker(new URL('./my-worker.ts', import.meta.url), { type: 'module' }) });
```

Un worker maison reprend `src/worker/engine.worker.ts` : il reçoit `{ id, type: 'detect' | 'process', source, options, context }` et répond `runRequest(request)` (voir `src/worker/run.ts`). Sous une CSP stricte, autorisez `worker-src` pour l'origine du script.

## Thème

Le thème PixelClean (`src/themes/pixelclean/`) suit « Creating a theme » du README de dot-stash : `_tokens.scss` configure le moteur du paquet (`@forward 'dot-stash/scss/engine' with (…)`, résolu par le chemin de chargement `node_modules` de `stencil.config.ts`), et les habillages des `ds-*` utilisés sont repris du thème `default` et adaptés aux jetons sombres. Les familles de couleurs propres au thème sont nommées par rôle : `surface` (fonds), `text`, `border`, `highlight`, `toast`, `logo`.

Le moteur écrit les jetons en custom properties **sur l'élément `pc-editor`**, sous `:where(pc-editor)` (spécificité nulle) : une règle de l'hôte sur `pc-editor` l'emporte quel que soit l'ordre des feuilles de style.

```css
pc-editor {
  /* Jetons du moteur dot-stash : tout ce qui en dépend suit (boutons, focus, champs…). */
  --ds-color-primary-base: #0d9488;
  --ds-color-surface-canvas: #0b0b0f;
  --ds-font-family-default: 'IBM Plex Sans', sans-serif;

  /* Custom properties de l'éditeur (voir son readme). */
  --pc-editor-sidebar-width: 24rem;
  --pc-editor-height: 100vh;
}
```

Les custom properties des `ds-*` (`--ds-field-*`, `--ds-panel-*`…) se surchargent sur leurs éléments : `pc-editor ds-field { --ds-field-background: … }`. Le thème `default` de dot-stash que l'hôte charge éventuellement pour ses propres pages n'atteint pas l'intérieur de l'éditeur : ses jetons sur `:root` sont redéclarés par ceux de `pc-editor`, et ses habillages sont moins spécifiques.

## Développement

Node 22 (`.nvmrc`).

```bash
npm install
npm start          # build de développement : démo autonome sur http://localhost:3333, hôte simulé sur /host.html
```

| Script                 | Rôle                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm start`            | `stencil build --dev --watch --serve` (écrit un build de développement dans `dist/`)                 |
| `npm run build`        | Build de production : `dist/`, `loader/`, `www/`, readme des composants et `src/components.d.ts`     |
| `npm run typecheck`    | `tsc --noEmit` (composants, moteur, tests)                                                           |
| `npm run lint`         | ESLint                                                                                               |
| `npm run format:check` | Prettier (`npm run format` pour corriger)                                                            |
| `npm test`             | Tests unitaires (Vitest) : moteur et calculs de la vue                                               |
| `npm run test:browser` | Tests navigateur du build de production (Playwright/Chromium) : lancer `npm run build` avant         |
| `npm pack`             | Archive `pixelclean-<version>.tgz` (reconstruit le build de production)                              |
| `npm run demo`         | Démo (autonome et hôte simulé) servie par Vite depuis les éléments autonomes : `npm run build` avant |
| `npm run demo:build`   | La même démo construite par Vite dans `demo-dist/`, à servir telle quelle                            |

`test/browser/plugin.test.mjs` vérifie l'API de `<pc-editor>` en plugin : chaque type d'image, `options` bidirectionnelle, le dernier calcul qui gagne et `pcResult` avec anti-rebond, Appliquer/Annuler et les méthodes, les erreurs (toast, `pcError`), le `ds-loader` et le repli sans worker, la démo de l'hôte (dans `www/host.html` et dans la démo construite par Vite), et compile un hôte TypeScript contre les types du build. `npm run test:browser` vérifie aussi, dans Chromium, que `<pc-editor>` et ses `ds-*` s'hydratent sans erreur ni requête en échec, avec le chargeur paresseux (`www/`) et avec les éléments autonomes regroupés par **Vite** dans un hôte qui définit lui-même certains `ds-*` ; que le thème reste dans l'éditeur (rien sur `html`, `body`, `:root`) et cède aux surcharges de l'hôte ; et qu'un `ds-field` est lisible sur le thème sombre (contrastes WCAG). `test/browser/worker.test.mjs` vérifie qu'un vrai worker renvoie un résultat, depuis le build servi tel quel et depuis un hôte Vite (worker par défaut et `pixelclean/worker?url`). `test/browser/viewport.test.mjs` pilote `<pc-viewport>` dans le build (modes, zoom sur le curseur, molette et pincement, déplacement, séparateur, grille, pipette, clavier, nettoyage à la déconnexion). `test/browser/palette.test.mjs` pilote `<pc-palette>` (source, palette de l'hôte et fichier importé, nombre de couleurs, modifications, fusion, ajout, mise en évidence dans la vue, pipette, clavier). Chromium s'installe avec `npx playwright install chromium`.

La CI (`.github/workflows/ci.yml`) lance typecheck, lint, format, tests unitaires, build, vérification des fichiers générés, tests navigateur et `npm run check:package` (points d'entrée de `exports` présents, aucun test, fixture ni source hors du thème dans l'archive).

## Release

Une version se publie comme dot-stash : `npm pack` produit `pixelclean-<version>.tgz`, et le workflow `.github/workflows/release.yml` l'attache à une release GitHub. Il se déclenche sur un tag `v<version>` et ne publie rien si le tag ne correspond pas à la version de `package.json`, ou si `CHANGELOG.md` n'a pas de section `## [<version>]` (ses notes deviennent le corps de la release).

1. Dans `CHANGELOG.md`, renommez `## [Unreleased]` en `## [2.1.0] - AAAA-MM-JJ` et ajoutez une section `## [Unreleased]` vide au-dessus.
2. Mettez la version à jour dans `package.json` et `package-lock.json`, sans créer de tag : `npm version 2.1.0 --no-git-tag-version`.
3. Vérifiez l'archive : `npm run build`, puis `npm run check:package`.
4. Commitez sur une branche, ouvrez une PR et faites-la merger dans `main`.
5. Taguez le commit de `main` qui porte la version, puis poussez le tag : le workflow construit l'archive et crée la release.

Les commandes suivantes fonctionnent dans PowerShell (Windows) comme dans un shell POSIX. Windows PowerShell 5.1 n'accepte pas `&&` : une commande par ligne.

```powershell
# Étapes 1 à 3 : sur une branche dédiée
git switch -c release/v2.1.0
npm version 2.1.0 --no-git-tag-version
npm run build
npm run check:package
git add package.json package-lock.json CHANGELOG.md
git commit -m "chore(release): v2.1.0"
git push -u origin release/v2.1.0

# Étape 4 : après le merge de la PR dans main
git switch main
git pull

# Étape 5 : tag et publication
git tag v2.1.0
git push origin v2.1.0
```

Si le workflow échoue après le push du tag, supprimez le tag, corrigez, puis repoussez-le :

```powershell
git push origin --delete v2.1.0
git tag --delete v2.1.0
```
