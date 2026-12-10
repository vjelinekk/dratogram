---
date: 2026-12-09
git_branch: main
---

# dratogram — Návrh a specifikace

## 1. Záměr a proč nástroj vzniká

**dratogram** je samostatný návrhový a dokumentační nástroj pro tvorbu interaktivních architektonických diagramů ze stručného textového zápisu. Slouží ve dvou fázích práce na softwarovém úkolu:

1. **Před implementací (návrh):** Autor nebo AI agent zapíše navrhovanou architekturu (třídy a jejich komunikaci, nebo tok obrazovek s HTML+CSS wireframy) v textovém formátu a zobrazí ji jako přehledný interaktivní diagram.
2. **Na konci úkolu (code-review):** Deterministický generátor přečte existující kód nebo git diff a vygeneruje třídní diagram zvýrazňující přidané a změněné třídy, metody a volání, takže recenzent pochopí strukturu změn bez procházení všech souborů.

Důvodem pro vlastní nástroj místo ohýbání existujících ERD nástrojů (např. dbdiagram) je potřeba:

- nezávislosti na konkrétním IDE (výstupem je soběstačná HTML stránka),
- nativní podpory tříd, signatur metod a směrových popsaných vazeb komunikace místo databázových kardinalit,
- podpory diagramu stránek se statickými HTML+CSS náhledy (případně screenshoty),
- zachování stejné úrovně čitelnosti a workflow s odděleným ukládáním pozic na plátně, aby opětovná úprava nebo přegenerování textového zdroje nezničilo ručně poskládané rozložení.

## 2. Cíle, necíle a anticíle

### Cíle

- **Text jako zdroj pravdy + oddělený layout:** Textový soubor `.dg` drží obsah diagramu; vedlejší `.dg.layout.json` drží pozice uzlů, body zlomu hran, sbalení skupin, pohledy a preferenci motivu.
- **Dva typy diagramů nad jedním plátnem:**
    - Třídní diagram (`classes`): třídy/rozhraní/traity/enumy, metody se signaturami, volitelně vlastnosti/závislosti, směrové vazby **metoda → metoda i třída → třída**.
    - Diagram stránek (`pages`): karty obrazovek se statickým izolovaným HTML+CSS náhledem nebo obrázkem a přechody **celá stránka → celá stránka**.
- **Soběstačný statický HTML výstup:** Jeden `.html` soubor bez externích CDN a bez běžícího serveru, který lze otevřít přímo z disku (`file://`) i přiložit k merge requestu, tiketu nebo dokumentaci.
- **Deterministické generování z kódu (v1):** Modulární analyzátory pro **PHP** a **TypeScript** nad zadanými cestami i nad `--diff <git-ref>` se zachováním existujícího layout souboru.
- **Vizuální čitelnost na úrovni dbdiagramu:** Plně barevné hlavičky stavů (styl Dark Slate + přepínač na světlý režim), skupiny se sbalováním, poznámky/legenda přímo na plátně, zvýraznění napojených vazeb při najetí myší, přepínání pohledů a úrovně detailu.

### Necíle (v1)

- Rozšíření do VS Code nebo jiného IDE.
- Lokální webový server s live-reloadem.
- Real-time kolaborace více uživatelů nad jedním plátnem.
- Automatické pořizování screenshotů běžící webové aplikace ani automatické generování HTML+CSS wireframů z kódu (deterministický generátor v1 vytváří třídní diagramy).
- Vazby v diagramu stránek vedoucí z konkrétních tlačítek uvnitř HTML náhledu (přechody vedou vždy mezi celými kartami stránek).
- Editace samotného textového obsahu diagramu (přidávání tříd/metod) v grafickém rozhraní — obsah se mění v `.dg`, v prohlížeči se mění jen rozložení, pohledy a zobrazení.

### Anticíle (čemu se musíme vyhnout)

- **Ztráta ručního rozložení:** Přegenerování `.dg` z kódu nebo úprava agentem nesmí zahodit ručně poskládané pozice nezměněných uzlů ani ruční zlomy hran.
- **Únik stylů v diagramu stránek:** CSS uvnitř HTML náhledu jedné stránky nesmí ovlivnit jinou kartu ani UI plátna.
- **Závislost HTML výstupu na síti nebo buildu u příjemce:** Kolega musí vygenerovaný `.html` otevřít dvojklikem offline bez Node.js a bez instalace čehokoli.
- **Křehké parsování moderního PHP/TS:** Analyzátor nesmí selhávat na moderní syntaxi (PHP 8.x atributy, enumy, readonly třídy, constructor promotion; TypeScript generika, JSX/TSX, dekorátory).

## 3. Omezení

- **Runtime pro CLI a build:** Node.js 22+ a TypeScript (jednotný jazyk pro CLI, parser, analyzátory i webový prohlížeč).
- **Bez lokálního serveru:** Prohlížení i ukládání změn rozložení musí fungovat při otevření statického `.html` z disku (`file://`).
- **Bez závislosti na lokální instalaci PHP:** PHP analyzátor běží přímo v Node procesu (přes `web-tree-sitter` + `tree-sitter-php`), aby celý nástroj vyžadoval jen Node.js.
- **Výkon na větších diagramech:** Plynulý pan/zoom a tahání karet minimálně pro 50 tříd a 150 hran (nebo 25 karet stránek).

## 4. Zvažované přístupy a zvolená varianta

| Přístup                                                        | Popis                                                                                                                                                                                                                  | Hlavní kompromis                                                                                                                                                                                                          |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. CLI + lokální live server + statický HTML export            | `open` pustí lokální HTTP/WS server s live-reloadem a přímým zápisem layoutu; `build` vygeneruje statický `.html`.                                                                                                     | Vyžaduje správu běžícího procesu a portu při každém prohlížení.                                                                                                                                                           |
| **2. Statický HTML generátor bez lokálního serveru (ZVOLENO)** | CLI pouze generuje `.dg` a staví soběstačný `.html`; ten se otevírá přímo z disku (`file://`) a upravený layout exportuje stažením `.dg.layout.json` nebo zkopírováním JSONu (plus best-effort `localStorage` záloha). | Po změně `.dg` je nutné znovu spustit `dratogram build` (může dělat agent nebo `--watch`) a obnovit záložku prohlížeče; uložení layoutu na `file://` jde přes stažení/kopírování souboru, ne tichý přímý přepis na disku. |
| 3. Desktopová aplikace (Tauri/Electron) + HTML export          | Nativní aplikace s přímým přístupem na disk bez CLI.                                                                                                                                                                   | Vysoká režie vývoje a distribuce binárek pro každý OS; pro sdílení stejně vyžaduje HTML export.                                                                                                                           |

**Proč vyhrál přístup 2:** Zvolil uživatel — jednoduchost bez běžících serverů, nulová vazba na IDE a stoprocentní shoda mezi tím, s čím pracuje autor při návrhu, a tím, co pošle kolegům v code-review.

## 5. Rozhodnuté části návrhu

> Poznámka: Níže jsou jasně odlišená přímá rozhodnutí uživatele a návrhy autora specifikace označené jako _(návrh autora)_.

### 5.1 Trojice souborů a jejich životní cyklus _(návrh autora vycházející z přístupu 2)_

Pro jeden diagram s bázovým názvem `<name>`:

1. `<name>.dg` — textový zdroj diagramu (píše člověk, agent nebo `dratogram generate`). Commituje se do repa.
2. `<name>.dg.layout.json` — oddělené rozložení a pohledy (pozice uzlů, body zlomu hran, sbalení skupin, aktivní pohled, `darkMode`, `detailLevel`). Commituje se do repa vedle `.dg`.
3. `<name>.html` — vygenerovaná soběstačná HTML stránka obsahující prohlížeč, parsovaný diagram, vložené assety stránek (externí HTML soubory a obrázky zbalené inline / data URI) a aktuální layout. Určeno k otevření v prohlížeči i ke sdílení.

### 5.2 Textový formát `.dg` _(návrh autora, schválený styl)_

Vlastní čitelný DBML-like DSL parsovaný deterministickým recursive-descent parserem s hlášením chyb včetně `řádek:sloupec`. Každý soubor definuje jeden diagram (`classes` nebo `pages`).

#### Společné konstrukty

- **Hlavička diagramu:**
    ```text
    Diagram classes "Název diagramu" {
      note: '''Volitelný popis diagramu.'''
    }
    ```
    (Pro diagram stránek: `Diagram pages "Název diagramu"`.)
- **Identita uzlů a kolize názvů _(návrh autora)_:** Každý uzel (`Class` i `Page`) má stabilní ID a volitelný zobrazovaný název. Při ručním zápisu stačí krátký tvar (`Class OrderFacade`), při kolizi názvů napříč namespacy nebo jazyky lze použít kvalifikované ID s volitelným titulkem (`Class App.Admin.OrderPresenter "OrderPresenter" [file: "..."]`). Deterministický generátor (`dratogram generate`) **vždy** vytváří kvalifikovaná ID odvozená z namespace / relativní cesty modulu, aby pozdější přidání stejnojmenné třídy v jiném modulu nikdy nerozbilo uložené pozice v `.dg.layout.json`.
- **Stavy a barvy hlaviček:** Vestavěné sémantické stavy mapované na výchozí paletu + možnost přepsat vlastní hex barvou (`color: #hex`):
    - `unchanged` (výchozí břidlicová `#2C364B`)
    - `changed` (oranžová `#B45309`)
    - `new` (zelená `#1E8E5A`)
    - `proposed` (fialová `#6D28D9`)
    - `removed` (červená `#B91C1C`)
    - `reference` (šedá `#475569` — číselníky / pomocné externí třídy)
- **Skupiny:**
    ```text
    Group obchod "Obchodní logika" [color: #3B4761] {
      OrderFacade
      OrderRepository
    }
    ```
- **Vrstvy (`Layers`) _(rozšíření schválené uživatelem)_:** Volitelný blok definující pořadí architektonických vrstev zleva doprava (např. `Presentery` → `Fasády` → `Repozitáře`) a atribut `[layer: <id>]` na `Class` / `Page`. V auto-layoutu tvoří vrstvy svislé sloupce (při kombinaci s `Group` 2D mřížku: sloupec = vrstva, řádek = modul), na plátně se vykreslují jemné vypínatelné svislé pruhy s hlavičkami a ve **Viditelnosti** lze skrývat celé vrstvy. `dratogram generate` vrstvy detekuje automaticky při výskytu alespoň 2 konvenčních vrstev (`--no-layers` pro vypnutí).
    ```text
    Layers {
      presenter "Presentery" [color: #3B82F6]
      facade "Fasády"
      repository "Repozitáře"
    }
    ```
- **Poznámky / legenda na plátně:**
    ```text
    Note legenda "Legenda" {
      '''
      **Stavy tříd**
      - oranžová: mění se
      - fialová: návrh nové třídy
      '''
    }
    ```
    Poznámky podporují jednoduchý podmnožinový Markdown (tučné, kurzíva, odrážky, inline kód).
- **Komentáře:** `// jednořádkový komentář`.

#### Třídní diagram (`Diagram classes`)

Rozhodnuto uživatelem: třídy, metody se signaturami, volitelně properties/závislosti, poznámky u tříd i řádků, vazby **metoda → metoda i třída → třída**, rozlišení typu čáry (plná / čárkovaná), popisky a barvy hran.

```text
Class OrderFacade [kind: service, status: changed, file: "src/Order/OrderFacade.php"] {
  props {
    - orderRepo: OrderRepository
    - notifier: NotifierInterface
  }

  + createOrder(dto: OrderDto): Order [status: new, tag: NOVÁ, note: "Zakládá objednávku včetně položek"]
  + cancelOrder(id: int): void [status: changed, tag: ZMĚNA]
  - validateStock(items: OrderItem[]): bool

  note: "Hlavní vstupní bod pro správu objednávek."
}

// Vazby: metoda -> metoda i třída -> třída (paralelní hrany jsou povolené)
OrderFacade.createOrder -> OrderRepository.save : "uloží objednávku" [status: new]
OrderFacade.createOrder ..> OrderCreatedEvent : "publikuje událost" [status: proposed]
OrderFacade -> NotifierInterface : "DI závislost" [style: dashed]
```

- **Klíčová slova uzlů:** `Class` (a volitelné zkratky `Interface`, `Trait`, `Enum` jako syntaktický cukr pro `Class ... [kind: interface|trait|enum]`).
- **Viditelnost členů:** `+` (public), `#` (protected), `-` (private), `~` (package/internal) nebo bez prefixu.
- **Operátory hran:**
    - `->` plná směrová šipka (volání / přímá komunikace),
    - `..>` čárkovaná směrová šipka (událost / asynchronní tok / implementace / dědičnost),
    - `-->` obousměrná nebo volitelný atribut `[id: ..., style: solid|dashed, kind: call|event|implements|extends|uses, status: ..., color: #hex]`.
- **Paralelní hrany _(návrh autora)_:** Mezi stejnou dvojicí koncových bodů může vést více hran (např. dvě různé akce mezi stránkami nebo DI závislost + volání). Router je kreslí s bočním odstupem bez překryvu.
- **Identita metod pro stabilitu layoutu a hran:** Metoda se adresuje jako `<NodeId>.<methodName>` (při přetížení v TS volitelně aliasem `[id: ...]`).

#### Diagram stránek (`Diagram pages`)

Rozhodnuto uživatelem: přechody vedou vždy z **celé karty stránky na jinou kartu stránky**; karta má barevnou hlavičku, routu, tlačítko `1:1 ↗`, izolovaný HTML+CSS náhled (inline nebo z externího souboru) nebo screenshot, a krátkou poznámku pod náhledem (varianta **A1**).

```text
Page order_list "Seznam objednávek" [route: "/orders", status: unchanged, viewport: desktop] {
  src: "./mockups/order-list.html"
  note: "Stávající přehled, přibyl sloupec stavu."
}

Page order_detail "Detail objednávky" [route: "/orders/:id", status: changed, viewport: desktop] {
  html: '''
    <style>
      body { font-family: system-ui; margin: 16px; }
      .bar { display: flex; justify-content: space-between; }
    </style>
    <div class="bar"><h1>Objednávka #104</h1><button>Stornovat</button></div>
  '''
  note: "Nová sekce souvisejících faktur."
}

Page invoice_preview "Náhled faktury" [route: "/invoices/:id", status: proposed] {
  image: "./screenshots/invoice.png"
}

order_list -> order_detail : "klik na řádek"
order_detail -> invoice_preview : "tlačítko Faktura" [status: new]
```

- **Zdroje náhledu (právě jeden na stránku):** `html: '''...'''`, `src: "relativni/cesta.html"` nebo `image: "relativni/cesta.png|jpg|webp|svg"`.
- **Tranzitivní zabalení lokálních assetů _(návrh autora)_:** Při `dratogram build` builder projde lokální relativní odkazy uvnitř `src:` a `html:` (`<link rel="stylesheet" href="...">`, `<img src="...">`, CSS `@import` a `url(...)`) a vloží je inline (CSS jako `<style>`, obrázky/fonty jako `data:` URI), takže vygenerované `.html` funguje plně offline i po přesunutí mimo repo. Externí `http(s)://` URL zůstanou beze změny a `dratogram validate` na ně upozorní varováním.
- **Viewporty _(návrh autora)_:** `desktop` (1280×800, výchozí), `tablet` (834×1112), `mobile` (390×844) — v kartě zmenšeno CSS transformací (`scale`) na jednotnou šířku karty při zachování poměru stran; tlačítko `1:1 ↗` otevře modal v plném rozlišení.

### 5.3 Oddělený formát rozložení `.dg.layout.json` _(návrh autora po vzoru `.dbdiagram`)_

Layout se ukládá jako čistý, lidsky čitelný a git-diff-friendly JSON (deterministické řazení klíčů, 2 mezery odsazení):

```json
{
    "version": "1.0",
    "darkMode": true,
    "showGrid": true,
    "currentView": "default",
    "views": {
        "default": {
            "label": "Výchozí",
            "detailLevel": "all",
            "edgeMode": "all",
            "viewport": { "x": 0, "y": 0, "zoom": 1 },
            "nodes": {
                "OrderFacade": { "x": 80, "y": 120 },
                "OrderRepository": { "x": 440, "y": 120 }
            },
            "notes": {
                "legenda": { "x": 820, "y": 80, "width": 250 }
            },
            "groups": {
                "obchod": { "collapsed": false }
            },
            "edges": {
                "OrderFacade.createOrder->OrderRepository.save": {
                    "bendPoints": [{ "x": 360, "y": 164 }]
                }
            },
            "hiddenNodes": []
        }
    }
}
```

#### Klíče hran a pravidla slučování při přestavění (`dratogram build`)

- **Klíč hrany _(návrh autora)_:** Pokud je mezi dvojicí koncových bodů jediná hrana, klíč je `"<source>-><target>"`. U paralelních hran se připojí sufix `#<edgeId>` (z explicitního atributu `[id: ...]`, jinak deterministický slug z `kind + label`, případně pořadové číslo).
- Existující uzly, poznámky, skupiny a hrany si **vždy zachovají své souřadnice a body zlomu** z `.dg.layout.json`.
- Nově přidané uzly (které v layoutu chybí) se automaticky umístí přes **ELK.js** mimo kolidující oblast stávajících uzlů (pokud layout neexistuje vůbec, ELK.js spočítá celé výchozí rozložení s respektováním skupin).
- **Nové uzly ve více pohledech _(návrh autora)_:** Nově přidaný uzel se zobrazí v `default` pohledu; do existujících vlastních pohledů se automaticky zařadí do `hiddenNodes` (aby nerozbil kurátorovaný výřez) a přepínač pohledů ukáže štítek např. `+2 nové` s možností je jedním klikem zobrazit.
- Smazané uzly/hrany (které už v `.dg` nejsou) se při vykreslení ignorují; do `.dg.layout.json` se odstraní až při explicitním uložení z prohlížeče (takže dočasné zakomentování uzlu v `.dg` nezničí jeho pozici).
- `detailLevel` (třídní diagram): `all` (hlavička + cesta + props + plné signatury metod + poznámky), `methods` (hlavička + jen názvy metod), `classes` (jen hlavičky tříd).
- `edgeMode`: `all` (všechny hrany), `focus` (jen hrany navázané na vybraný/najetý uzel), `none`.

### 5.4 Vizuální design a interakce prohlížeče

Rozhodnuto uživatelem: **Styl A (Technický výkres / Dark Slate)** pro plátno a třídní diagram + **varianta A1** pro karty stránek, s přepínačem tmavý/světlý režim.

- **Paleta (Dark Slate výchozí):**
    - Plátno `#131720` s jemnou tečkovanou mřížkou `#242B3B` (vypínatelná).
    - Karta `#1B2230`, okraj `#334059`, sekundární pruh souboru/routy `#161C28`.
    - Plně barevné hlavičky podle stavu (`changed` `#B45309`, `proposed` `#6D28D9`, `new` `#1E8E5A`, `removed` `#B91C1C`, `unchanged` `#2C364B`, `reference` `#475569`).
    - Světlý motiv přepínatelný v horní liště (zachovává stejnou barevnou sémantiku stavů i strukturu karet).
- **Horní lišta (36–40px):** Název diagramu, dropdown **Pohledy** (přepnutí, vytvoření, duplikace, přejmenování, smazání vlastního pohledu; `default` nelze smazat), popover **Viditelnost** (seznam uzlů/skupin s přepínáním `hiddenNodes` v aktivním pohledu + zobrazení nově přidaných uzlů), přepínač úrovně detailu (`Vše / Metody / Třídy` u tříd; měřítko u stránek), přepínač hran, rychlé hledání (`Cmd/Ctrl+K`), přepínač tématu, tlačítko **Auto-layout**, indikátor neuložených změn a tlačítko **Stáhnout layout (`Cmd/Ctrl+S`)** s rozbalovacím menu (_Kopírovat layout JSON_, _Načíst layout JSON_).
- **Karty tříd:** Plně barevná hlavička (název + `kind` štítek + akce _Skrýt v pohledu_ v kontextovém menu/ikoně), pod ní volitelný řádek s cestou k souboru / namespace (monospace), oddíl `props` (volitelný), řádky metod s viditelností, monospaced signaturou, stavovým štítkem (`NOVÁ`, `ZMĚNA`…) a ikonou/tooltipem poznámky. Na okrajích řádků metod kotvy pro hrany metoda → metoda.
- **Karty stránek (varianta A1):** Plně barevná hlavička s názvem, pod ní adresní řádek s routou + tlačítko `1:1 ↗`, uprostřed izolovaný `<iframe sandbox="" srcdoc="...">` (zakázané skripty, plná CSS izolace) nebo `<img>` s jednotnou šířkou a zachovaným poměrem stran, dole patička s krátkou poznámkou (pokud existuje). Kliknutí na `1:1 ↗` (nebo dvojklik na náhled) otevře lightbox modal v měřítku 1:1.
- **Skupiny a poznámky:** Skupiny jako čárkovaný rámeček s plovoucím názvem a počtem prvků, možností sbalit skupinu do kompaktní karty a přesunout celou skupinu táhnutím hlavičky. Poznámky (`Note`) jako přilepené karty (např. legenda) s měnitelnou šířkou a tažením po plátně.
- **Hrany:** Výchozí pravoúhlé (ortogonální) lomené čáry se šipkami a popiskem v kompaktní pilulce uprostřed; podpora ručního přidávání/přetahování bodů zlomu (`bendPoints`). Při najetí nebo kliknutí na třídu, metodu či stránku se zvýrazní všechny napojené hrany a ostatní se ztlumí (vzor dbdiagram).
- **Navigace plátna:** Pan (tažení prázdného plátna nebo mezerník + táhnutí), zoom kolečkem/trackpadem kolem kurzoru, `Fit to screen`, klávesové zkratky (`Cmd/Ctrl+K` hledání s přeskakováním na uzel, `Cmd/Ctrl+S` export layoutu, `Esc` zrušení výběru / zavření modalu).

### 5.5 Ukládání layoutu z čistého HTML bez serveru

Rozhodnuto uživatelem: vždy stačí jen samotné `.html` bez spouštění jakéhokoli lokálního serveru. Protože prohlížeče u `file://` z bezpečnostních důvodů blokují přímý tichý zápis do souborů na disku (File System Access API i `IndexedDB` vyhazují `SecurityError`), pracuje prohlížeč s následujícím spolehlivým mechanismem:

1. **Stažení layoutu (`Cmd/Ctrl+S` / tlačítko „Stáhnout layout“):** Spustí nativní stažení `<name>.dg.layout.json` přes `<a download>` (funguje ve všech prohlížečích na `file://`). Uživatel s povoleným _„Před stažením se zeptat, kam uložit“_ může přímo přepsat soubor v repu; jinak ho přesune ze složky Stažené soubory.
2. **Kopírovat a načíst layout JSON:** V menu vedle uložení je **Kopírovat layout JSON** (jednoklikové vložení do souboru nebo předání agentovi) a **Načíst layout JSON** (`<input type="file">` pro okamžité aplikování cizího/uloženého rozložení do otevřeného HTML).
3. **Best-effort záloha v `localStorage` _(návrh autora)_:** Obalená v `try/catch`; v prohlížečích, které na `file://` `localStorage` povolují, chrání neuložené přesuny proti náhodnému F5 (s bannerem _„Máš neuložené lokální úpravy — Obnovit / Zahodit“_). Kde je na `file://` zablokované, aplikace tiše funguje bez něj.
4. **Progresivní přímý zápis mimo `file://` _(návrh autora)_:** Pokud někdo tentýž `.html` náhodou otevře přes `http://localhost` nebo `https://` v podporovaném prohlížeči (`'showSaveFilePicker' in window && window.isSecureContext`), tlačítko nabídne i přímý přepis přes File System Access API. Na `file://` se toto API vůbec nevolá.

### 5.6 Deterministický generátor z existujícího kódu

Rozhodnuto uživatelem: deterministický nástroj, v1 modulární analyzátory pro **PHP** a **TypeScript**, vstupem jsou buď zadané cesty/složky, nebo `--diff <git-ref>` pro code-review.

#### Společné rozhraní analyzátorů _(návrh autora)_

Každý jazykový analyzátor implementuje jednotné rozhraní:

```ts
interface CodeAnalyzer {
    readonly id: string; // "php" | "typescript"
    readonly extensions: string[]; // [".php"] | [".ts", ".tsx"]
    analyze(files: SourceFile[], options: AnalyzeOptions): AnalyzedGraph;
}
```

`AnalyzedGraph` obsahuje normalizované třídy/rozhraní/traity/enumy (včetně cest, metod, parametrů, návratových typů, viditelnosti, vlastností/DI závislostí) a směrové hrany (dědičnost/implementace, DI závislost, přímé volání metody). Přidání dalšího jazyka v budoucnu znamená dopsat jeden analyzátor bez zásahu do zbytku nástroje.

#### PHP analyzátor (`web-tree-sitter` + `tree-sitter-php`)

- Extrahuje `class`, `interface`, `trait`, `enum`, `namespace`, `extends`, `implements`, `use` (traity i importy aliasů).
- Extrahuje metody (viditelnost, parametry s typy, návratové typy) a properties (včetně constructor property promotion).
- Rozpoznává vazby:
    1. Dědičnost a implementace (`extends`, `implements`, `use Trait`) → čárkovaná hrana.
    2. DI závislosti z parametrů `__construct(...)` a typovaných properties → hrana třída → třída (pokud cíl patří do vybrané množiny tříd).
    3. Přímá volání metod `$this->prop->method(...)` (při znalosti typu `prop` z deklarace/konstruktoru) a statická volání `TargetClass::method(...)` → hrana metoda → metoda.
- Dynamická volání (`$var->$method()`, magické `__call`, nezjištěný typ proměnné) se tiše přeskočí bez chyby — generátor má dávat čistý signál, ne falešné hrany.

#### TypeScript analyzátor (`typescript` Compiler API)

- Použije `ts.createProgram` (s respektem k nejbližšímu `tsconfig.json`, nebo se safe výchozí konfigurací).
- Extrahuje `class`, `interface`, `type` (pouze objektové/service tvary pokud relevantní, výchozí jen `class`/`interface`/`enum` + volitelně exportované funkce/moduly přes flag) včetně metod, viditelnosti, parametrů a návratových typů.
- Díky TypeCheckeru přesně resolvuje `extends`, `implements`, typy DI/properties i přímá volání metod `this.service.foo()` / `importedObj.bar()` na konkrétní cílovou metodu v rámci analyzované množiny.

#### Režim `--diff <git-ref>` pro code-review _(návrh autora)_

- Argument `<paths...>` je u `--diff` nepovinný (výchozí je kořen repa s ignorováním `.git`, `node_modules`, `vendor`, `dist`, `build`). Je-li `<paths...>` zadán, vymezuje hranici skenování jak pro změněné soubory, tak pro hledání navázaných volajících a volaných tříd v rámci `--context-depth`.
- Spustí `git diff --name-status <git-ref>` (a při necommitnutých změnách zahrne i working tree, nebo `--diff <base>..<head>`).
- Určí přidané (`new`), upravené (`changed`) a smazané (`removed`) soubory; porovnáním AST před změnou (`git show <base>:<path>`) a po změně označí na úrovni jednotlivých tříd a metod `status: new` / `status: changed` / `status: removed`.
- Volání a hrany se v v1 vyhodnocují nad aktuálním stavem `<head>` (nové hrany napojené na přidané metody nebo přibyly oproti `<base>` AST se označí `status: new`; odstraněné volací hrany ze smazaného kódu se v v1 nevykreslují, čímž se vyhneme nutnosti stavět virtuální git-backed TS `CompilerHost`).
- Volitelný flag `--context-depth <n>` (výchozí `1`): zahrne i bezprostředně navázané nezměněné třídy (se `status: unchanged`) v rámci skenované oblasti, aby recenzent viděl kontext, odkud se změněný kód volá a co volá on.
- Automaticky seskupí třídy do `Group` podle prvního společného podadresáře / namespace a přidá výchozí `Note legenda` s vysvětlením barev.
- Zapisuje výhradně `.dg` soubor (pokud cílový `.dg.layout.json` už existuje, vůbec do něj nesahá).

### 5.7 CLI rozhraní _(návrh autora)_

Jednotná binárka `dratogram`:

- `dratogram build <file.dg> [-o <out.html>] [--layout <path>] [--watch]` — validuje `.dg`, sloučí layout (nebo spočítá počáteční ELK rozložení), tranzitivně zabalí lokální HTML/CSS/obrázkové assety u stránek a vygeneruje jediný soběstačný `.html` soubor (při `--watch` hlídá `.dg`, `.dg.layout.json` i lokální assety stránek).
- `dratogram generate [paths...] -o <out.dg> [--lang php,ts] [--diff <git-ref>] [--context-depth 1] [--build]` — deterministicky vygeneruje `.dg` ze zdrojového kódu (s `--build` rovnou postaví i `.html`).
- `dratogram validate <file.dg>` — zkontroluje syntaxi, existenci odkazovaných uzlů/metod v hranách a existenci lokálních souborů `src:` / `image:` i jejich lokálních CSS/obrázkových odkazů; vrací nenulový exit code při chybě (varuje u externích `http(s)://` odkazů v náhledech stránek).

## 6. Struktura repozitáře a moduly _(návrh autora)_

Jeden TypeScript projekt (monolitický balík se zřetelně oddělenými moduly, bez zbytečné monorepo režie):

```text
src/
  core/           # 100% browser-safe jádro (nula node:* importů; smí importovat viewer/)
    model/        # Sdílené typy: Diagram, Layer, ClassNode, PageNode, Edge, Group, Note, Layout
    assets/       # Sdílený HTML/CSS skener odkazů (jediný zdroj pravdy pro validate i build)
    dsl/          # Lexer, parser, serializer (.dg <-> AST), čistý AST validátor
    layout/       # Schéma .dg.layout.json, sizing, ELK.js, 2D vrstvený layout, multi-view merge
  node/           # Node-only I/O adaptéry
    fsAssets.ts   # Validace a tranzitivní zabalení lokálních assetů nad core/assets/
    htmlBuilder.ts# Sestavení jednoho soběstačného .html (vložení viewer bundlu a escapovaných dat)
    git.ts        # Izolovaný git adaptér (ls-tree, cat-file --batch, diff)
    sourceScanner.ts # Sběr zdrojových souborů z disku
    analyzers/    # CodeAnalyzer seam, typescript/, php/, layers, graphToDiagram, čistý diffGraph
  cli/            # Tenké CLI příkazy: index, args, io, validate, build, watch, generate
viewer/src/       # React + Vite prohlížeč (state/, geometry/, shared hooks/, tenké components/ + lokální hooks/)
tests/            # Vitest testy (model, assets, DSL, layout, builder, viewer, PHP & TS analyzátory, diffGraph, gitDiff, CLI)
docs/specs/       # Specifikace projektu
```

Do `.gitignore` patří mimo jiné `node_modules/`, `dist/` a `.superpowers/`.

## 7. Co zůstává na implementátorovi

- Přesná gramatika okrajových případů DSL (escapování uvozovek uvnitř `'''...'''`, řazení atributů v `[...]`) při zachování ukázané čitelnosti.
- Přesné pixely typografie, rozestupů a výpočtu ortogonální trasy hran kolem karet (včetně vyhýbání se překryvu popisků hran).
- Výběr konkrétní knihovny pro CLI argumenty (např. `commander` nebo nativní `node:util` `parseArgs`) a přesná konfigurace Vite single-file bundlu.
- Konkrétní heuristika seskupování v `generate` při hluboce zanořených namespacech a limit maximální hloubky parametrů v generovaných signaturách (aby dlouhé signatury zbytečně neroztahovaly karty).
- Testovací fixtures (ukázkové PHP 8.4 a TypeScript projekty + ukázkové `.dg` soubory pro oba typy diagramů).
