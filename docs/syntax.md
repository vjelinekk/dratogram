---
date: 2026-12-09
git_branch: feat/dratogram-v1
---

# `.dg` Syntax Reference

`.dg` is a plain-text, UTF-8 DSL for describing **dratogram** architecture diagrams (`classes` and `pages`). Canvas positions, bend points, views, and UI state live separately in `<name>.dg.layout.json`.

## 1. Lexical Rules

- **Comments:** `// single-line comment` (runs to end of line).
- **Identifiers:** Unicode letters, `_`, `$`, digits (after first char), `-` followed by ident char, and `.` followed by ident start (e.g., `OrderFacade`, `App.Order.OrderFacade`, `di-link`).
- **Hex colors:** `#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA` (e.g., `#3B4761`).
- **Strings:**
    - Single-line: `"..."` or `'...'` supporting `\\`, `\"`, `\'`, `\n`, `\r`, `\t`.
    - Multiline / HTML: `'''...'''` normalizes line endings, trims one outer leading/trailing newline, dedents common leading indentation across non-empty lines, and supports `\'''` for literal `'''`.
- **Attribute lists:** `[key: value, ...]` — values may be identifiers, strings, hex colors, or numbers. Trailing commas are allowed.

## 2. Diagram Header

Every `.dg` file begins with exactly one `Diagram` header:

```dg
Diagram classes "Order Management" {
  note: '''Optional top-level description.'''
}
```

- **Kind:** `classes` or `pages` (required).
- **Title:** string literal (required).
- **Body:** optional `{ note: <string> }`.

## 3. Semantic Statuses & Colors

Used in `[status: <name>]` on classes, methods, pages, and edges:

| Status      | Meaning                      | Dark Header | Light Header |
| ----------- | ---------------------------- | ----------- | ------------ |
| `unchanged` | Default / existing element   | `#2C364B`   | `#334155`    |
| `changed`   | Modified in current change   | `#B45309`   | `#B45309`    |
| `new`       | Newly added element          | `#1E8E5A`   | `#1E8E5A`    |
| `proposed`  | Planned / design proposal    | `#6D28D9`   | `#6D28D9`    |
| `removed`   | Deleted / deprecated         | `#B91C1C`   | `#B91C1C`    |
| `reference` | External or reference helper | `#475569`   | `#64748B`    |

Override any node or edge color with `color: #RRGGBB`.

## 4. Class Diagrams (`Diagram classes`)

### Nodes (`Class`, `Interface`, `Trait`, `Enum`)

```dg
<Keyword> <Id> ["Display Title"] [<attrs>] [{ <body> }]
```

- **Keywords:**
    - `Class` (`kind` unset unless specified via `[kind: ...]`)
    - `Interface` (sets `kind: interface`)
    - `Trait` (sets `kind: trait`)
    - `Enum` (sets `kind: enum`)
- **Attributes (`[...]`):** `kind`, `status` (default `unchanged`), `color`, `file`, `namespace`, `note`.
- **Title:** optional string; defaults to `<Id>`. Use qualified IDs like `App.Order.OrderFacade "OrderFacade"` to avoid collisions across namespaces.

### Class Body

A class body may contain a `props { ... }` block, method signatures, and `note: <string>`:

- **Properties (`props { ... }`):**
  `[visibility] name[: Type]`
    - Visibility: `+` (public), `-` (private), `#` (protected), `~` (package/internal), or omitted.
    - Supports generics (`Map<string, Item[]>`), nullable (`?Order`), unions (`Order|null`), and multiline types.
- **Methods:**
  `[visibility] [static] name(params)[: ReturnType] [[id: <alias>, status: <status>, tag: <label>, note: <string>]]`
    - Optional `static` keyword marks a static method (a method literally named `static()` remains valid).
    - Method ID defaults to `name`; use `[id: <alias>]` to disambiguate overloads when targeting edges.
    - Balanced `(...)`, `<...>`, `[...]`, `{...}` in parameters and return types may span multiple lines.

## 5. Page Diagrams (`Diagram pages`)

### `Page` Nodes

```dg
Page <Id> ["Display Title"] [<attrs>] {
  <source-key>: <string>
  [note: <string>]
}
```

- **Attributes (`[...]`):**
    - `route`: URL pattern string (e.g., `"/orders/:id"`).
    - `status`: status name (default `unchanged`).
    - `color`: hex color override.
    - `viewport`: `desktop` (1280x800, default), `tablet` (834x1112), or `mobile` (390x844).
    - `note`: short caption shown below the preview.
- **Preview Source (exactly one required per `Page`):**
    - `src: "./relative/path.html"` — external HTML mockup file.
    - `html: '''...'''` — inline isolated HTML+CSS mockup.
    - `image: "./relative/path.png"` — static screenshot (`.png`, `.jpg`, `.webp`, `.svg`).
- **Asset Validation:** `validate` checks that `src:`, `image:`, and transitive local `<link rel="stylesheet" href>`, `<img src>`, CSS `@import`, and `url(...)` paths exist on disk (`error` if missing). External `http(s)://` URLs emit a `warning` because static `.html` exports work offline.

## 6. Edges

```dg
<from> <operator> <to> [: "label"] [[<attrs>]]
```

- **Operators:**
    - `->` — solid forward edge (`style: solid`, `direction: forward`)
    - `..>` — dashed forward edge (`style: dashed`, `direction: forward`)
    - `-->` — bidirectional edge (`style: solid`, `direction: bidirectional`; combine with `[style: dashed]` for dashed bidirectional)
- **Endpoints:**
    - In `classes` diagrams: `<NodeId>` or `<NodeId>.<methodId>`.
    - In `pages` diagrams: `<PageId>` only (member endpoints are invalid).
- **Attributes (`[...]`):** `id`, `style` (`solid` | `dashed`), `direction` (`forward` | `bidirectional`), `kind` (e.g., `call`, `event`, `implements`, `extends`, `uses`), `status`, `color`, `label`.
- **Parallel edges:** Multiple edges between the same endpoints are allowed; `[id: ...]` gives a stable layout key.

## 7. Groups and Notes

Available in both `classes` and `pages` diagrams:

```dg
Group <Id> ["Display Title"] [[color: #RRGGBB]] {
  NodeIdA
  NodeIdB
}

Note <Id> ["Title"] {
  '''
  Markdown subset: **bold**, *italic*, `code`, bullet lists.
  '''
}
```

All top-level identifiers across classes, pages, groups, and notes must be unique.

## 8. Complete Examples

### Class Diagram Example

```dg
Diagram classes "Order Processing" {
  note: '''Architecture overview for order creation.'''
}

Class App.Order.OrderFacade "OrderFacade" [kind: service, status: changed, file: "src/Order/OrderFacade.php"] {
  props {
    - repo: OrderRepository
    - notifier: NotifierInterface
  }

  + createOrder(dto: OrderDto): Order [status: new, tag: NEW, note: "Creates order and items"]
  + find(q: string): Order
  + find(q: string, limit: int): Order[] [id: findWithLimit]
  - validateStock(items: OrderItem[]): bool

  note: "Main entry point for order commands."
}

Interface OrderRepository [status: unchanged] {
  + save(order: Order): void
}

Interface NotifierInterface [status: reference] {
  + notify(event: OrderCreatedEvent): void
}

App.Order.OrderFacade.createOrder -> OrderRepository.save : "persists" [status: new]
App.Order.OrderFacade.createOrder ..> NotifierInterface.notify : "emits" [kind: event, status: proposed]
App.Order.OrderFacade ..> NotifierInterface : "DI" [id: di-notifier]

Group orders "Order Module" [color: #3B4761] {
  App.Order.OrderFacade
  OrderRepository
}

Note legend "Legend" {
  '''
  **Statuses**
  - orange: modified
  - green: added
  '''
}
```

### Layers

Declare ordered architectural layers left-to-right (e.g. Presenters → Facades → Repositories) and assign nodes via `[layer: <id>]`. When combined with `Group`, auto-layout arranges layers as vertical columns and groups as horizontal rows (2D grid).

```dg
Layers {
  presenter "Presentery" [color: #3B82F6]
  facade "Fasády"
  repository "Repozitáře"
}

Class OrderPresenter [layer: presenter] {
  + actionDefault(): void
}
```

### Page Diagram Example

```dg
Diagram pages "Checkout Flow"

Page p_list "Order List" [route: "/orders", status: unchanged, viewport: desktop] {
  src: "./mockups/order-list.html"
  note: "Existing table with added status badge."
}

Page p_detail "Order Detail" [route: "/orders/:id", status: changed, viewport: desktop] {
  html: '''
    <style>
      body { font-family: system-ui, sans-serif; margin: 16px; }
      .bar { display: flex; justify-content: space-between; align-items: center; }
    </style>
    <div class="bar">
      <h1>Order #104</h1>
      <button>Cancel</button>
    </div>
  '''
  note: "Added invoice preview action."
}

Page p_receipt "Receipt" [route: "/orders/:id/receipt", status: proposed, viewport: mobile] {
  image: "./screenshots/receipt-mobile.png"
}

p_list -> p_detail : "click row"
p_detail -> p_receipt : "View receipt" [status: new]
```
