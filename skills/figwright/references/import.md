# Import a web page

```bash
export FIGWRIGHT_FILE="<link>"
npx figwright capture ./landing https://example.com
npx figwright outline ./landing
npx figwright run ./landing
npx figwright parity ./landing
```

1. `capture` renders a URL or local HTML file at `1440x900` into `snapshot.json`, images, `ref/page.png` (automatically tiled above 8,192px), and a starter `index.ts` when none exists. It launches an ephemeral headless Chromium when `figwright browser` is not open. Lines starting with `!` report CSS features the importer drops or falls back on.
   - **Figma Make embed:** Omit the source argument to capture the open file's Make embed (`CODE_INSTANCE`). Export `ref/page.png` for `parity` **before** the first `run` hides the embed:
     ```bash
     npx figwright eval --read-only -e 'figma.currentPage.findOne((n) => n.type === "CODE_INSTANCE").id'
     npx figwright shot ./landing/ref/page.png <id>
     ```
2. `outline` prints the captured tree of tags, classes, icon path prefixes, and color tokens.
3. Edit `./landing/index.ts` to declare sections, components, variants, and icons.
4. `run` builds the design in Figma, audits it, and exports screens to `./landing/out/screens/`. Pass `--page <name|id>` to target a specific page. Exits 0 only when the build is clean and replaces prior output cleanly. Use `audit` to re-check a built design and `build` to emit an offline development plugin.
5. `parity` diffs each rebuilt section against `ref/page.png` and writes triptychs to `./landing/out/parity/`. Open every PNG because low mismatch percentages can hide a shifted block. Text-heavy sections typically bottom out at 1–2% due to Figma glyph metrics.

To create a new design from scratch, author an HTML page following [Authoring rules](#authoring-rules) and capture it locally with `npx figwright capture ./new ./new.html`.

## Spec format

```ts
import { importDesign, type Match } from "figwright";
import { images } from "./assets.gen";
import snapshot from "./snapshot.json";

const has =
  (cls: string): Match =>
  (el) =>
    el.cls.includes(cls);

importDesign({
  name: "Acme",
  snapshot,
  images,
  sections: [
    { name: "Navbar", match: has("navbar") },
    { name: "Hero", match: has("hero") },
  ],
  components: [
    {
      name: "Button",
      match: has("button"),
      text: { Label: "Button" },
      variant: { property: "Style", value: (el) => (el.cls.includes("button--ghost") ? "Ghost" : "Primary") },
    },
    { name: "Feature Card", match: has("feature") },
  ],
  icons: { "M5 12h14": "Arrow Right" },
});
```

- `name`: non-empty string owning the output on reruns. Give every section and component a unique name.
- `sections`: top-level parts in order. Set `screens: true` to emit each section as a side-by-side frame.
- `components`: matched elements become instances. Elements sharing a variant value may differ in text, icons, colors, borders, corners, and shadows, and must share structure and fixed layer sizes. Structural mismatches fall back to plain frames reported by `run`; split into variants or narrow `match`.
- `text`: placeholder defaults for component `TEXT` properties (derived from BEM element names, e.g., `card__title` → `Title`) so instance labels stay independent of the main component.
- `icons`: maps a substring of SVG path data from `outline` to an icon name.
- `font`: font family available in Figma (including Google Fonts). Defaults to `Inter`.
- `spacing` / `radii`: `Record<string, number>` of dimension variables; matching paddings/gaps bind to `spacing` and corner radii bind to `radii`.
- `grid`: `{ count: number; gutter: number; margin: number }` column layout grid on each rebuilt page or screen.
- `links`: `Record<string, string>` prototype links mapping a CSS class to a destination screen name (requires `screens: true`).
- `replace`: boolean; places the rebuild over the captured Figma Make embed and hides the embed (defaults to `true` for Make captures).

## Authoring rules

- Use BEM class names (`card__media`, `button--ghost`) for layer naming and variant rules.
- Declare colors as `:root` custom properties and apply them with `var(--token)` so opaque colors become Figma color variables. Apply tokens to inline SVGs with `style="fill: var(--token)"` or `style="stroke: var(--token)"` rather than hex attributes.
- Load the same font family as `font` in your source HTML so `ref/page.png` and Figma render matching glyphs.
- Use flex and grid for layout. Use padding or absolute positioning in place of negative margins. Avoid overlapping CSS Grid items in the same cell (they fall back to absolute positioning).
- Put text in real elements rather than `::before`/`::after` `content`, which is dropped, and avoid painted inline backgrounds inside wrapped paragraphs (Figma text runs cannot carry background fills).
- Leave multi-line text containers auto-height rather than tight fixed heights so Figma's slightly wider glyph metrics do not overflow adjacent rows.
- Use at most one outer shadow per element; inset and multi-layer shadows are dropped.
- Give each prototype link target its own element when using `links`.
- Lay out multiple screens side by side and enable `screens: true`.

## Reruns

Each `run` builds on a temporary page first, then compares against existing output of the same `name`:

- **Replace**: clean build, unedited prior output on the same page, and every external instance, variable binding, style binding, and prototype link migrates unambiguously.
- **Refuse**: prior output exists on another page, was edited by a human, or holds an external reference that cannot migrate. The new build stays on `<name> (figwright draft)` and exits 1. `--force` overrides refusals after user approval, and never overrides a build with audit or fallback problems.
- **Draft**: any build with fallbacks, dropped blocks, lost content, or audit issues stays on `<name> (figwright draft)` and leaves prior output untouched.

Earlier unedited, unused drafts of the same `name` are removed before building. Edited or referenced drafts are renamed to `<name> (edited draft)` and disowned. Failures before old-output removal roll back automatically.

## Limits

- Supports `translateY` and rotation transforms only; approximates `backdrop-filter` blur.
- Converts SVG, WebP, AVIF, and GIF images to PNG.
- Drops `lab()`, `lch()`, and `color()` values; clips out-of-gamut colors to sRGB.
- Translucent color tokens stay raw paints because Figma renders variable-bound solid paints at 100% opacity inside instances.
- Under Yarn Plug'n'Play, specs may import only `figwright` and relative files.
