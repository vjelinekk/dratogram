# dratogram

Nástroj pro návrh softwarové architektury dopředu i pro přehlednější code-review. Z čitelného textového popisu (`.dg`) generuje samostatnou interaktivní offline HTML stránku bez potřeby lokálního serveru nebo rozšíření IDE.

## Co umí

- **Třídní diagramy** (`Diagram classes`) — třídy, rozhraní, traity, enumy, funkcionální moduly, React komponenty a hooky, skupiny (`Group`), architektonické vrstvy (`Layers`), barevné stavy (`unchanged`, `changed`, `new`, `proposed`, `removed`, `reference`), poznámky/legenda (`Note`) a vazby na úrovni uzlů i konkrétních metod.
- **Diagramy stránek / use-case** (`Diagram pages`) — náhledy stránek ze statického HTML + CSS (včetně zabalení lokálních stylů, fontů a obrázků do jednoho HTML souboru) nebo screenshotů a přechody mezi stránkami.
- **Oddělený layout** (`.dg.layout.json`) — ručně poskládané pozice, zlomy hran (`bendPoints`), pohledy (`views`) a viditelnost uzlů se ukládají zvlášť, takže úprava `.dg` souboru nerozbije rozložení.
- **Generování z kódu** (`dratogram generate`) — deterministická AST analýza pro **PHP 8.x** (`web-tree-sitter` WASM, bez lokální PHP binárky) a **TypeScript / TSX / React** (třídy, rozhraní, enumy, funkcionální moduly, komponenty, hooky), včetně diff režimu nad gitem (`--diff`).

## Požadavky a instalace

Vyžaduje **Node.js >= 22**.

```bash
npm install
npm run build
```

Pro globální používání příkazu `dratogram` z jakéhokoliv projektu:

```bash
npm link
```

## Použití CLI

### Sestavení offline HTML z `.dg`

```bash
dratogram build examples/orders.classes.dg
dratogram build examples/orders.pages.dg -o /tmp/orders-pages.html
dratogram build diagram.dg --layout diagram.dg.layout.json --watch
```

Výsledné `.html` stačí otevřít přímo v prohlížeči (`file://`). Upravené rozložení z prohlížeče uložíš přes tlačítko exportu (nebo `Cmd+S` / `Ctrl+S`) jako `<název>.dg.layout.json` vedle `.dg` souboru.

### Validace `.dg`

```bash
dratogram validate examples/orders.classes.dg
```

### Generování diagramu z existujícího kódu

```bash
# Celý modul / projekt (PHP i TypeScript)
dratogram generate src -o docs/architektura.dg --lang ts --build
dratogram generate app -o docs/architektura.dg --lang php --build

# Code-review diff proti větvi nebo commitu
dratogram generate src -o /tmp/review.dg --diff main --build
dratogram generate src -o /tmp/review.dg --diff main...HEAD --context-depth 1 --build

# Bez automatických vrstev
dratogram generate src -o docs/flat.dg --no-layers --build
```

`generate` nikdy nepřepisuje existující `.dg.layout.json`.

## Ukázky a dokumentace

- Ukázkový třídní diagram: [examples/orders.classes.dg](examples/orders.classes.dg)
- Ukázkový diagram stránek: [examples/orders.pages.dg](examples/orders.pages.dg)
- Tahák syntaxe `.dg`: [docs/syntax.md](docs/syntax.md)
- Architektura a pravidla repozitáře: [CLAUDE.md](CLAUDE.md)
- Specifikace v1: [docs/specs/2026-12-09-dratogram-design.md](docs/specs/2026-12-09-dratogram-design.md)

## Vývoj a kontroly

```bash
npm run build          # sestaví viewer i CLI do dist/
npm run check          # eslint + prettier check + typecheck (src i viewer) + vitest
npm run format         # přeformátuje repozitář Prettierem (4 mezery)
npm run lint:fix       # opraví automaticky opravitelné ESLint nálezy
```
