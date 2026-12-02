# PixelClean

Nettoyage de pixel art généré par IA (détection de grille, échantillonnage anti-mixels, réduction de palette), distribué comme **composant web réutilisable** : `<pc-editor>`, une bibliothèque **Stencil 4** construite sur les composants et le moteur SCSS de [**dot-stash**](https://github.com/jezoock/dot-stash). Elle s'intègre comme un plugin dans d'autres applications (application web d'édition pixel art, application Tauri 2).

> État : fondation (tâche U-1). `<pc-editor>` pose la mise en page (en-tête et actions, barre latérale à trois panneaux, zone de vue) et le thème ; les régions sont vides et le moteur (`src/engine/`) n'est pas encore branché : la vue, les panneaux et la palette arrivent avec les tâches U-2 à U-4.

## Architecture

```text
src/
  components/pc-editor/   <pc-editor> : pc-editor.tsx, sa feuille de structure (pc-editor.scss) et son readme (généré)
  themes/pixelclean/      le thème PixelClean, construit avec le moteur SCSS de dot-stash
    _tokens.scss          le moteur dot-stash configuré (palette sombre, polices, tailles)
    _base.scss            styles de base, limités à pc-editor (box model, focus, mouvement réduit…)
    components/           les habillages : de l'éditeur (_editor) et des ds-* qu'il affiche
    index.scss            point d'entrée : 2e feuille de style de <pc-editor>
  engine/                 le moteur de traitement (TypeScript pur), testé par Vitest
  components.d.ts         typages des composants (généré par Stencil)
  index.html              page de développement (www/)
  index.ts                entrée du paquet (types)
test/browser/             tests navigateur du build de production (Playwright)
stencil.config.ts         sorties dist, dist-custom-elements, docs-readme et www
```

### Sorties du build (`npm run build`)

| Chemin                              | Contenu                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| `dist/components/pc-editor.js`      | Élément autonome (`dist-custom-elements`) : `defineCustomElement()` et la classe, avec ses types |
| `loader/`, `dist/esm/`, `dist/cjs/` | Chargeur paresseux (`defineCustomElements()`) et le code chargé à la demande                     |
| `dist/collection/`                  | Collection Stencil, pour une autre bibliothèque Stencil                                          |
| `dist/types/`                       | Déclarations de types (`HTMLPcEditorElement`, `JSX.PcEditor`…)                                   |
| `www/`                              | Page de développement (`src/index.html`), servie par `npm start` et utilisée par les tests       |

`exports` du `package.json` : `pixelclean` (types), `pixelclean/loader`, `pixelclean/components` (utilitaires du runtime : `setNonce`, `setAssetPath`…) et `pixelclean/components/pc-<nom>.js`.

### Light DOM

`<pc-editor>` est rendu **sans shadow DOM** (`shadow: false`), comme les composants dot-stash qu'il affiche :

- l'apparence des `ds-*` vient de règles de feuille de style sur leurs classes (`.ds-button.--stl-1`, `.ds-panel__title`…), écrites par le thème : dans un shadow root, il faudrait y réinjecter tout le thème et ses jetons ;
- leurs `<slot>` sont émulés par Stencil dans le light DOM, et certains trouvent leurs éléments par des requêtes sur `document` (`ds-trigger target="…"`, `<label for>` de `ds-field`) ou lisent les jetons sur la page (`tokens.getBreakpoints()`), ce que la frontière d'un shadow root casserait ;
- l'hôte peut adapter le composant avec du CSS ordinaire.

L'isolation est assurée autrement : **toutes les règles sont préfixées par `pc-editor`**, les jetons sont des custom properties **déclarées sur l'élément `pc-editor`** (jamais sur `:root`, `html` ou `body`), le composant ne rend aucun `id` propre et n'écoute pas `window` ni `document`. En contrepartie, des règles très générales de l'hôte (`button { … }`) peuvent atteindre l'intérieur de l'éditeur ; les règles du thème, plus spécifiques (`pc-editor .ds-button`), l'emportent sur les sélecteurs de type de l'hôte.

### dot-stash

dot-stash est une **peerDependency** (`^0.3.0`) : l'hôte installe dot-stash une fois, dans la version qu'il choisit, et PixelClean l'utilise (il est aussi en devDependency, pour le build).

Les `ds-*` affichés par l'éditeur sont importés selon la méthode du README de dot-stash pour une **autre bibliothèque Stencil** : un import à effet de bord du module de chaque balise, dans le fichier du composant qui la rend (`import 'dot-stash/components/ds-panel.js';`). Stencil compile alors ces composants depuis la collection dot-stash dans le build de PixelClean (`excludeUnusedDependencies` : seulement ceux que l'éditeur rend, aujourd'hui `ds-panel` et `ds-trigger`), et le `defineCustomElement()` de `<pc-editor>` (ou le chargeur) les définit avec lui.

Pas de double enregistrement : chaque définition commence par `customElements.get(tag)`. Si l'hôte a déjà défini un `ds-*` (avec `dot-stash/components/<tag>.js`), c'est sa définition qui sert, et PixelClean ne redéfinit que les balises manquantes. Gardez un seul `@stencil/core` dans l'hôte (même plage de versions, dédupliquée) : les éléments de dot-stash et de PixelClean partagent alors son runtime.

## Installer et monter le composant dans un hôte

PixelClean et dot-stash ne sont pas publiés sur npm : on installe les archives `.tgz` des releases GitHub, **dot-stash d'abord** (npm chercherait sinon la peerDependency sur le registre, où elle n'existe pas).

```bash
npm install https://github.com/jezoock/dot-stash/releases/download/v0.3.0/dot-stash-0.3.0.tgz
npm install @stencil/core@^4.45.2
npm install https://github.com/jezoock/pixClean/releases/download/v0.1.0/pixelclean-0.1.0.tgz
```

L'archive se construit avec `npm pack` (qui lance `npm run build`), puis se joint à la release GitHub du tag `v<version>`. Tant que le dépôt est privé, téléchargez-la d'abord (`gh release download v0.1.0 -R jezoock/pixClean -p '*.tgz'`) et installez le fichier.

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

### Propriétés

| Attribut        | Propriété      | Défaut | Rôle                                                                                   |
| --------------- | -------------- | ------ | -------------------------------------------------------------------------------------- |
| `heading-level` | `headingLevel` | `2`    | Niveau des titres des panneaux (`aria-level`), à accorder au plan de la page de l'hôte |

Le détail (propriétés, custom properties, dépendances) est dans [src/components/pc-editor/readme.md](src/components/pc-editor/readme.md), généré à chaque build.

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
npm start          # build de développement, page src/index.html sur http://localhost:3333 (rechargement à chaud)
```

| Script                 | Rôle                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| `npm start`            | `stencil build --dev --watch --serve` (écrit un build de développement dans `dist/`)             |
| `npm run build`        | Build de production : `dist/`, `loader/`, `www/`, readme des composants et `src/components.d.ts` |
| `npm run typecheck`    | `tsc --noEmit` (composants, moteur, tests)                                                       |
| `npm run lint`         | ESLint                                                                                           |
| `npm run format:check` | Prettier (`npm run format` pour corriger)                                                        |
| `npm test`             | Tests unitaires du moteur (Vitest)                                                               |
| `npm run test:browser` | Tests navigateur du build de production (Playwright/Chromium) : lancer `npm run build` avant     |
| `npm pack`             | Archive `pixelclean-<version>.tgz` (reconstruit le build de production)                          |

`npm run test:browser` vérifie, dans Chromium, que `<pc-editor>` et ses `ds-*` s'hydratent sans erreur ni requête en échec, avec le chargeur paresseux (`www/`) et avec les éléments autonomes regroupés par **Vite** dans un hôte qui définit lui-même certains `ds-*` ; que le thème reste dans l'éditeur (rien sur `html`, `body`, `:root`) et cède aux surcharges de l'hôte ; et qu'un `ds-field` est lisible sur le thème sombre (contrastes WCAG). Chromium s'installe avec `npx playwright install chromium`.

La CI (`.github/workflows/ci.yml`) lance typecheck, lint, format, tests unitaires, build, vérification des fichiers générés, tests navigateur et `npm pack --dry-run`.
