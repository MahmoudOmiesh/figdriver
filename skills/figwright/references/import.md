# Import a web page

```bash
export FIGWRIGHT_FILE="<link>"
npx figwright capture ./landing https://example.com
npx figwright outline ./landing
npx figwright run ./landing
npx figwright parity ./landing
```

1. `capture` renders a URL or local HTML file at `1440x900` into `snapshot.json`, images, `ref/page.png`, and a starter `index.ts` if none exists. When `figwright browser` is not running, `capture` launches an ephemeral headless Chromium automatically. Lines starting with `!` list CSS features the importer drops or cannot reproduce.
2. `outline` prints the captured page as an indented tree of tags, classes, icon path prefixes, and color tokens.
3. Write the spec in `./landing/index.ts`. See [Write the spec](#write-the-spec).
4. `run` builds the design in Figma, audits it, and exports every screen to `./landing/out/screens/`. It exits 0 only when the build is clean and replaces earlier output cleanly. Otherwise it lists fallbacks, dropped blocks, audit issues, or the reason it kept the build as a draft.
5. `parity` diffs each rebuilt section against `ref/page.png` and writes triptychs to `./landing/out/parity/`. It compares the build recorded by the last `run` (including drafts) and exits with an error if the open file differs from that build's file. Open every PNG because a low mismatch percentage can hide a shifted block. Text-heavy sections typically bottom out at 1 to 2% due to Figma glyph metrics.

Additional options:

- Pass `--page <name|id>` to `run` to target a specific page (created if missing).
- Run `capture <dir>` with no URL or file to capture a Figma Make embed from the open Figma file.
- Run `build <dir>` to generate an offline console script (`out/<folder>.js`) and development plugin (`out/plugin/`) without connecting to the browser.

## Design something new

Author the design as an HTML page following [Prepare the page](#prepare-the-page), then capture it locally with `npx figwright capture ./new ./new.html`. Start from `examples/lumen/source/index.html` (`npx figwright example ./lumen`) for a working template.

## Write the spec

The importer infers layout, styles, and tokens automatically. The spec defines the decisions the importer cannot infer: sections, reusable components, variants, and icon names.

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

- **`name`**: Give `name` a non-empty string, and give every component and section a unique name. Reruns match prior output by `name`.
- **`sections`**: Top-level parts of the page in order. Set `screens: true` to build each section as its own side-by-side frame.
- **`components`**: Every matched element becomes an instance. Elements sharing the same variant value may differ in text, icons, colors, borders, corners, and shadows, but must share structure and fixed layer sizes. Structural differences become plain fallback frames reported by `run`; split them into a variant or narrow the rule.
- **`text`**: Maps each component text property (derived from the layer's BEM element, such as `card__title` -> `Title`) to a placeholder default so instance labels stay independent of the main component.
- **`icons`**: Maps a substring of the SVG path data printed by `outline` to an icon name.
- **`font`**: Font family used for all text nodes and styles. The family must be available in Figma (including Google Fonts).

`ImportSpec` in `index.d.ts` documents the remaining options (`spacing`, `radii`, `grid`, and `links`).

## Prepare the page

When authoring source HTML, follow these conventions for the cleanest Figma output:

- **Use BEM class names.** `card__media` names its frame `Media`, and `button--ghost` cleanly drives variant rules.
- **Declare colors as `:root` custom properties and apply them with `var(--token)`.** Each opaque token becomes a Figma color variable; undeclared colors remain raw paints.
- **Use flex and grid for layout.** Both convert to Figma auto layout. Use padding or absolute positioning instead of negative margins.
- **Use at most one outer shadow per element.** The importer drops inset shadows and multi-layer shadows.
- **Give prototype links their own element** when targeting them via `links`.
- **Lay out multiple screens side by side** (one element per screen) and enable `screens: true`.

## What a rerun does

Every `run` builds on a temporary page first, then compares against existing output of the same `name` on the target page:

1. **Refusal**: `run` keeps the new build on `<name> (figwright draft)` and exits 1 if the same `name` already exists on another page, if someone edited the existing output, or if outside layers, variables, styles, or prototype links depend on a part the new build cannot migrate. Pass `--force` to override these refusals (ask the user first because `--force` discards human edits).
2. **Replacement**: If the build has no fallbacks, unknown text placeholders, dropped blocks, lost content, or audit problems, and every externally referenced part has a unique namesake in both builds, `run` migrates all external references to the new parts and deletes the old output.
3. **Drafting**: Any build with problems stays on `<name> (figwright draft)` and leaves existing output untouched. `--force` never replaces output with a build that has problems.

Before building, `run` deletes any earlier unedited, unused draft of the same `name`. If someone edited a draft or referenced its parts, `run` renames that draft to `<name> (edited draft)` and clears its figwright ownership. When `--page` names a page that does not exist yet, a successful build renames the temporary build page to that name.

A mid-run failure returns `outcome: "failed"`, lists every committed step in `committed`, and names where the build remains in `reason`. Failures before old-output deletion roll back automatically, and `run` never leaves an empty temporary page behind.

## Limits

- The importer supports `translateY` and rotation transforms only, and approximates `backdrop-filter` blur.
- `capture` converts SVG, WebP, AVIF, and GIF images to PNG, and warns about any image it cannot fetch.
- The importer drops `lab()`, `lch()`, and `color()` values (reported by `capture`), and clips out-of-gamut colors to sRGB.
- Translucent token colors remain raw paints because Figma renders variable-bound paints at 100% opacity inside instances.
- Input and textarea values or placeholders are captured as text.
- Specs resolve bare imports from `node_modules`. Under Yarn Plug'n'Play, specs may import only `figwright` and relative files.
