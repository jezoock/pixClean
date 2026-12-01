# PixelClean Studio (`dot-stash`)

Application web pour nettoyer les **mixels** et supprimer les **dégradés subtils** d'images pixel art générées par IA, construite avec **Vite + TypeScript + SCSS** et la bibliothèque de Web Components light-DOM **`dot-stash`**.

## Installation

`dot-stash` n'est pas publié sur npm : la dépendance pointe vers l'archive de la release GitHub (`package.json`).

```bash
npm install
npm run dev
```

Pour utiliser un clone local de `dot-stash` à la place (développement conjoint) :

```bash
cd ../dot-stash && npm install && npm run build:all
cd ../pixClean && npm install ../dot-stash
```

> L'installation via `npm install github:jezoock/dot-stash` ne fonctionne pas (le dépôt ne contient pas le build) ; utilisez l'archive de release.

## Scripts

`npm run typecheck`, `lint`, `lint:fix`, `format`, `format:check`, `test`, `test:watch`, `build`.

## Composants `dot-stash` utilisés

- **`ds-panel`** (`type="collapsible"`, `expanded`, `level="2"`) : sections repliables de la barre latérale (_Grille & Anti-Mixels_, _Palette & Aplats_, _Export PNG_).
- **`ds-range`** : curseurs de taille de pixel, décalage X/Y, nombre max de couleurs et seuil alpha (avec appels à `refresh()` lors des mises à jour programmatiques).
- **`ds-field`** : champs de formulaire avec label, aide et suffixe (`Largeur cible`, `Échantillonnage`, `Échelle d'export`).
- **`ds-toggle`** (`type="switch"`) : interrupteur accessible pour le filtre anti-pixels isolés (événement `toggle`).
- **`ds-trigger`** : boutons d'action (`type="button"`, modificateurs `stl-1`, `stl-2`, `stl-3`, `xs`, `sm`).
- **`ds-toaster`** (`position="bottom,right"`, `closing-delay="4000"`) : notifications non intrusives (auto-détection, import, réinitialisation, export PNG).
- **Thème par défaut** : `dot-stash/dist/css/default.css` surchargé via les variables CSS custom (`--ds-panel-*`, `--ds-range-*`, `--ds-field-*`, `--ds-toggle-*`, `--ds-trigger-*`, `--ds-toaster-*`) dans `src/styles/main.scss`.
