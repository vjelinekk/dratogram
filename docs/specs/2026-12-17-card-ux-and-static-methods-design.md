---
date: 2026-12-17
git_branch: main
---

# Vylepšení karet tříd, `static` metod a oprava hover highlightu

## 1. Záměr

Usnadnit každodenní práci s vygenerovaným HTML diagramem při návrhu a code-review (včetně rychlého předávání názvů do AI chatu):

1. Jedním kliknutím zkopírovat čistý název třídy, metody, vlastnosti, souboru nebo stránky/routy.
2. Na první pohled poznat statické metody (`static`).
3. Přečíst všechny parametry i u dlouhých metod, které se nevejdou do šířky karty.
4. Odstranit zasekávání lokálního hover zvýraznění po sjetí myší z prvku.

## 2. Cíle, necíle a omezení

### Cíle

- **Kopírování názvů:** Hover ikonka na kartách zkopíruje samotný název prvku s vizuálním potvrzením (fajfka + toast) bez zásahu do výběru hran či tahání karet.
- **Statické metody end-to-end:** Extrakce v PHP i TypeScript analyzátoru, detekce změny v diffu, podpora v `.dg` syntaxi i serializaci a jasné vizuální označení v kartě.
- **Plné parametry metod:** Generátor přestane ořezávat parametry na 80 znaků; viewer u zkrácených metod zobrazí plnou signaturu v čitelném plovoucím popoveru.
- **Spolehlivý hover highlight:** Po opuštění jakéhokoliv prvku (uzel, metoda, skupina, hrana) nebo při zoomu/panu/skrytí uzlu se lokální highlight vždy spolehlivě vypne.

### Necíle

- Kopírování složených/kvalifikovaných cest (`Trida::metoda`) nebo hromadný export názvů.
- `static` modifikátor u vlastností (`props`) — řešíme pouze metody (model lze v budoucnu snadno rozšířit).
- Zalamování dlouhých signatur přímo uvnitř karet.

### Omezení

- 100% offline provoz nad `file://` (kopírování přes `navigator.clipboard` s `execCommand('copy')` fallbackem).
- Zpětná kompatibilita existujících `.dg` souborů a `.dg.layout.json` (výšky karet se u dlouhých metod nemění).
- `src/core/` zůstává browser-safe bez `node:*` importů; logika ve vieweru patří do hooků a `state/` / `geometry/`, nikoliv do JSX komponent.

## 3. Zvažované přístupy

### Zobrazení dlouhých signatur metod

1. **Popover ve vrstvě nad plátnem mimo `scale()` (zvoleno):** Plná signatura se vykreslí ve fixní vrstvě nad viewportem v 1:1 velikosti písma a s ohlídáním okrajů okna. Text zůstane čitelný i při oddáleném diagramu a sousední karty v DOM ho nikdy nepřekryjí. Vyžaduje lehký výpočet pozice přes `getBoundingClientRect()` a hlídání přechodu myši na popover.
2. **Lokální CSS popover uvnitř `MethodRow` (zamítnuto):** Jednodušší implementace jako u tooltipu poznámky, ale škáluje se spolu se zoomem plátna a pozdější karty v DOM ho mohou překrýt.

### Ostatní části (jedna přirozená cesta)

- **Hover highlight:** Jednotný stav `HoveredTarget | null` delegovaný na `.dg-canvas-viewport` (`onMouseOver` + `onMouseLeave` + reset při panu, zoomu, `blur`, skrytí uzlu a sbalení skupiny). Záplatování jednotlivých `onMouseLeave` by nadále selhávalo u SVG `<g>` hran, odmontovaných karet a transformací plátna.
- **DSL syntaxe pro `static`:** Prefix `+ static nazev(...)` místo atributu `[static: true]`, protože je kratší a odpovídá běžnému zápisu v PHP/TS. Parser použije lookahead (klíčové slovo `static` je modifikátor jen před dalším identifikátorem), takže metoda pojmenovaná `static()` zůstane validní.
- **Kopírování:** Sdílená funkce `copyTextToClipboard` pro `persistence.ts` i karty, bez duplikace fallbacku pro `file://`.

## 4. Návrh jednotlivých částí

### 4.1 Kopírování názvů jedním kliknutím

- Vytáhnout `copyTextToClipboard(text: string)` do sdíleného modulu (např. `viewer/src/state/clipboard.ts`) a použít ji v `persistence.ts` i v novém hooku pro kopírování na kartách.
- Na prvky doplnit nenápadnou copy ikonku zobrazovanou při hoveru řádku/hlavičky (a `:focus-visible`), která na `pointerDown`, `click` a `doubleClick` volá `stopPropagation()`, aby nespouštěla drag, výběr ani lightbox:
    - `ClassCard`: název třídy (`node.title`), cesta k souboru / namespace (`node.file ?? node.namespace`), název vlastnosti (`prop.name`), název metody (`method.name`).
    - `PageCard`: název stránky (`page.title`), route (`page.route ?? page.id`).
- Po úspěšném zkopírování krátce zobrazit fajfku na ikonce (~1,2 s) a toast `Zkopírováno: <text>`.

### 4.2 Statické metody (`static`)

- **Model (`src/core/model/types.ts`):** `ClassMethod.isStatic?: boolean`.
- **DSL (`src/core/dsl/`):**
    - `parser.ts`: v `parseMethod()` po přečtení viditelnosti zkontrolovat, zda aktuální token je `ident` s hodnotou `'static'` a následující token (`peek(1)`) je `ident`. Pokud ano, zkonzumovat ho a nastavit `method.isStatic = true`.
    - `serializer.ts`: při `method.isStatic` vypsat `static ` mezi viditelnost a jméno metody.
    - `docs/syntax.md`: doplnit zápis `[visibility] [static] name(params)...`.
- **Analyzátory (`src/node/analyzers/`):**
    - `types.ts`: `AnalyzedMethod.isStatic?: boolean`.
    - `typescript/extractDeclarations.ts`: nastavit `isStatic: true` na základě existujícího `hasStaticModifier(member)`.
    - `php/extractDeclarations.ts`: detekovat child uzel `static_modifier` na `method_declaration` a nastavit `isStatic: true`.
    - `graphToDiagram.ts`: přenést `isStatic: true` na `ClassMethod`.
    - `diffGraph.ts`: zahrnout `Boolean(base.isStatic) !== Boolean(head.isStatic)` do `isMethodChanged`.
- **Viewer & sizing:**
    - `MethodRow.tsx` + `class-card.css`: u `method.isStatic` vykreslit zřetelný štítek `static` (kontrastní monospace pill v light i dark motivu) hned před jménem metody, viditelný v úrovni detailu `Vše` i `Metody`.
    - `sizing.ts`: připočítat délku štítku `static` do odhadu šířky třídní karty.

### 4.3 Plné parametry dlouhých metod

- **Generátor (`src/node/analyzers/graphToDiagram.ts`):** V `buildClassMethods` ukládat celý sanitizovaný řetězec parametrů (`sanitizeDslText(method.params)`) bez zkracování na `DEFAULT_PARAM_MAX_LENGTH` (80 znaků).
- **Viewer (`Canvas` + `MethodSignaturePopover`):**
    - Řádek metody v kartě zůstává jednořádkový s `text-overflow: ellipsis`.
    - Při najetí na řádek metody v detailu `Vše`, kde element `.dg-method-sig` přetéká (`scrollWidth > clientWidth`), se po krátké prodlevě (~200 ms) otevře `MethodSignaturePopover` renderovaný v overlay vrstvě `Canvas` mimo `.dg-canvas-world`.
    - Popover zobrazí v 1:1 čitelném písmu: viditelnost, případný štítek `static`, název metody, parametry rozdělené na samostatné řádky (top-level čárky s respektem k `()`, `<>`, `[]`, `{}` a uvozovkám), návratový typ a tlačítko pro zkopírování názvu metody.
    - Pozice se spočítá z `getBoundingClientRect()` řádku a ořízne se do viditelného okna (viewport clamping). Přechod myši z řádku do popoveru ponechá popover otevřený i highlight aktivní; pan, zoom, kliknutí mimo nebo `Esc` popover okamžitě zavřou.

### 4.4 Oprava zaseklého hover highlightu

- V `useCanvasSelection.ts` nahradit trojici `hoveredNode`, `hoveredGroupId`, `hoveredEdgeKey` jedním typovaným stavem `HoveredTarget | null` (`node` | `group` | `edge`).
- Na `.dg-canvas-viewport` použít delegaci `onMouseOver` + `onMouseLeave`:
    - Pokud je kurzor uvnitř otevřeného `MethodSignaturePopover` (`[data-signature-popover]`), aktuální hover se ponechá.
    - Jinak se z `e.target` vyhodnotí nejbližší cíl v pořadí: `[data-method-id]` (v rámci `[data-node-id]`) → `[data-node-id]` → `.dg-group-header` / `.dg-group-collapsed` (s `[data-group-id]`) → `[data-edge-key]` → `null`.
    - `onMouseLeave` na `.dg-canvas-viewport` nastaví hover na `null`.
- Odstranit per-element `onMouseEnter`/`onMouseLeave` z `ClassCard`, `MethodRow`, `PageCard`, `GroupBox` a `EdgeItem`.
- Resetovat hover při `window` `blur`, zahájení dragu/panu, zoomu kolečkem, skrytí uzlu, sbalení/rozbalení skupiny a přepnutí pohledu.

## 5. Ponecháno na implementaci

- Přesná barevná paleta štítku `static` v `tokens.css` / `class-card.css` pro light i dark motiv.
- Přesné časy prodlev pro otevření/zavření `MethodSignaturePopover` a zobrazení fajfky u kopírování.
- Struktura unit testů (DSL parser/serializer, TS/PHP analyzátory, diff, split parametrů pro popover, hover/highlight logika, clipboard fallback).
