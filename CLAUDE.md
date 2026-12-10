# dratogram — Architektura a pravidla repozitáře

## Architektonické vrstvy

Projekt drží funkcionální styl rozdělený na tři zřetelné vrstvy:

- **`src/core/` — 100% browser-safe čisté jádro (ZÁKAZ `node:*` importů)**
    - `model/` – sdílené typy (`Diagram`, `Layer`, `LayoutFile`, `ViewerPayload`), paleta stavů a deterministické klíče hran.
    - `assets/` – jediný zdroj pravdy pro skenování HTML/CSS referencí (`<link>`, `<img>`, `@import`, `url()`).
    - `dsl/` – lexer, parser, serializer a čistý AST validátor (`validateAst.ts`).
    - `layout/` – schéma `.dg.layout.json`, výpočet rozměrů (`sizing.ts`), ELK rozložení (`elkLayout.ts`), 2D vrstvené rozložení (`layeredLayout.ts`) a multi-view merge (`merge.ts`).
- **`src/node/` — Node-only I/O a adaptéry nad `src/core/`**
    - `types.ts`, `constants.ts`, `index.ts` – datové typy, doménové konstanty a čistý veřejný barrel modulu `src/node/`.
    - `fsAssets.ts` – kontrola i tranzitivní zabalení lokálních assetů stránek nad sdíleným `src/core/assets/`.
    - `htmlBuilder.ts` – sestavení jednoho offline `.html` (bezpečné escapování JSON payloadu do šablony prohlížeče).
    - `git.ts` – izolovaný git adaptér (`ls-tree`, `cat-file --batch`, `diff --name-status`).
    - `sourceScanner.ts` – sběr zdrojových souborů z disku a validace rozsahu cest.
    - `analyzers/` – jednotný seam `CodeAnalyzer`, `types.ts`, `constants.ts`, `index.ts`, modulární adaptéry `typescript/` (`typeScriptAnalyzer.ts`, `types.ts`) a `php/` (`phpAnalyzer.ts`, `types.ts` nad `web-tree-sitter` WASM), `layers.ts`, `sanitize.ts`, `graphToDiagram.ts` a čistý `diffGraph.ts` bez git I/O.
- **`src/cli/` — tenké CLI příkazy**
    - `index.ts` (binární vstup), `types.ts`, `args.ts`, `io.ts`, `validate.ts`, `build.ts`, `watch.ts`, `generate.ts`.
- **`viewer/src/` — React + Vite single-file prohlížeč (smí importovat jen z `src/core/`, nikdy ze `src/node/`)**
    - `state/` – čisté reducery a doménová logika bez Reactu (`viewsState`, `persistence`, `highlight`, `search`).
    - `geometry/` – čistá geometrie a formátování (`edgeRouter`, `bounds`, `markdown`).
    - `hooks/` – sdílené znovupoužitelné custom hooky (`useGlobalShortcuts`, `useClickOutside`, `useElementSize`, `useToast`).
    - `components/` – tenké deklarativní komponenty; logika specifická pro jednu komponentu patří do její podsložky `hooks/` (např. `Canvas/hooks/*`, `App/hooks/*`, `TopBar/hooks/*`, `EdgeLayer/hooks/*`).

## Pravidla pro kód

1. **Struktura modulů v `src/`** – sdílené typy patří do `types.ts`, doménové konstanty do `constants.ts` a veřejné rozhraní modulu vystavuje čistý `index.ts` bez implementačního kódu (výjimkou je binární entrypoint `src/cli/index.ts`). Napříč moduly se importuje přes jejich `index.js`.
2. **Délka funkcí ≤ 100 řádků** (výjimky jen s krátkým zdůvodněním v komentáři, kde by rozdělení zhoršilo čitelnost).
3. **React komponenty bez netriviální logiky** – stav, efekty, drag/viewport logika i klávesové zkratky patří do custom hooků nebo čistých funkcí v `state/` / `geometry/`.
4. **Žádný lokální server** – výsledné `.html` musí fungovat 100% offline přes `file://` bez externích CDN a bez volání `showSaveFilePicker` na `file:`.
5. **Zachování layoutu** – `generate` nikdy nesahá na `.dg.layout.json`, `build` ho na disku nemění.
6. **Dokumenty v repu:** Specifikace patří do `docs/specs/` (s frontmatterem `date` a `git_branch`), tahák syntaxe je v `docs/syntax.md`. Do repa nepatří odhady ani data zákazníků.

## Ověření před commitem

```bash
npm run lint
npm run format:check
npm run build
npm run typecheck
npx tsc -p viewer/tsconfig.json --noEmit
npx vitest run
```
