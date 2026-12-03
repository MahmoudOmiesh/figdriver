# Import a web page

```bash
export FIGWRIGHT_FILE="<link>"
npx figwright import capture ./landing https://example.com
npx figwright import outline ./landing
npx figwright import run ./landing
npx figwright import parity ./landing
```

1. `import capture` renders a URL or local HTML file at `1440x900` into `snapshot.json`, images (`assets/` + `assets.gen.ts`), `ref/page.png` (tiled above 8,192px), and a starter `index.ts` (when missing). It runs headless when the debugging browser is not open, captures `[data-theme]`/`.dark`/`prefers-color-scheme: dark` overrides as color modes, and prints `!` lint warnings for dropped or approximated CSS.
   - **Multiple viewports:** `--viewport 1440x900,768x900,390x844` writes the first size to `./landing` and extra sizes to `./landing/<w>x<h>/`.
   - **Figma Make embed:** omit the source to capture the open file's `CODE_INSTANCE` (`--embed <node-id>` selects one when several exist). Export `ref/page.png` **before** the first `import run` hides it:
     ```bash
     npx figwright find --type CODE_INSTANCE
     npx figwright export ./landing/ref/page.png <id>
     ```
2. `import outline` prints the tree of tags, classes, tokens, and an `icons` footer listing every distinct simple icon's `icon="..."` fragment. SVGs tagged `vector, imported in its own colors` import as multi-color vector frames and need no `icons` entry.
3. Edit `./landing/index.ts` to define sections, components, variants, booleans, and icons.
4. `import run` builds on a temporary page, places three sections (`Screens`, `Sections`, `Components`) on `--page <name|id>` (or current page), runs `import audit`, and exports screens to `<dir>/out/screens/`. When editing post-import, edit instances inside `Screens` (or main components inside `Components`/`Sections`). Use `import audit ./landing` to re-check a build (including drafts) and `import plugin` for an offline plugin (`slides: true` targets Figma Slides too).
5. `import parity` exports rebuilt sections at layout bounds, composites transparent areas over their ancestor backdrop, and writes triptychs to `<dir>/out/parity/`. Open every PNG (text-heavy sections typically bottom out at 1–2% from glyph metrics). Pass `--max-mismatch <pct>` to fail above a threshold.

To design from scratch, author local HTML following [Authoring rules](#authoring-rules) and capture with `npx figwright import capture ./new ./new.html`.

## Spec format

Match predicates receive `(el: El, parent?: El) => boolean`, where `el` has `{ kind: "frame" | "text" | "image" | "svg", tag: string, cls: string[], box: [x, y, w, h], style, label? }`. Because `el.cls` is a `string[]`, `el.cls.includes("hero")` matches exact class names, not substrings.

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
    { name: "Pricing Card", match: has("plan"), booleans: { Badge: has("plan__badge") } },
  ],
  icons: { "M5 12h14": "Arrow Right" },
});
```

- `name`: unique owner string for reruns. Give every section and component a unique name.
- `sections`: top-level parts in order. Each becomes a `Section/<name>` component. `screens: true` emits side-by-side frames (`<name>.png`); otherwise one stacked `Landing Page` (`landing-page.png`) whose `Section/*` layers are `INSTANCE` nodes (edit the components, or `find --type INSTANCE`, not `FRAME`).
- `components`: elements sharing a variant value may differ in text, swapped icon, colors, borders, corners, and shadows, and must share child structure and fixed sizes (an icon present on one element and absent on another requires `booleans` or separate variants). Mismatches fall back to plain frames with the exact child/layout difference.
- `booleans`: `Record<string, Match>` of optional children toggled by a `BOOLEAN` component property. Match an optional icon with `(el) => el.kind === "svg"`. The first occurrence of each variant (the main) must contain the optional child; if it does not, split occurrences with that child into their own variant.
- `text`: placeholder defaults for `TEXT` properties (derived from BEM element names, e.g., `card__title` → `Title`).
- `icons`: substring of SVG markup from `outline` → icon name. Applies to small single-color SVGs (≤64px, no gradients/text/images); complex SVGs stay full-color vector frames.
- `font`: primary Figma font family (default `Inter`); secondary families (e.g. monospace `<code>`) keep their own text styles and warn if unavailable in Figma.
- `spacing` / `radii`: `Record<string, number>` dimension variables bound by equal value.
- `grid`: `{ count, gutter, margin }` column layout grid per page/screen.
- `links`: `Record<string, string>` CSS class → destination screen name (requires `screens: true`).
- `replace`: replaces/hides captured Make embed (default `true` for Make captures).
- `renames`: `Record<string, string>` old part key or name → new name so reruns migrate external references without refusing.
- `annotations`: attaches Dev Mode annotations with source selector and dropped/approximated CSS.
- `slides`: in Figma Slides, also places each section on its own slide.

## Authoring rules

- Use BEM class names (`card__media`, `button--ghost`) for layer naming and variant rules.
- Declare colors in `:root` custom properties and apply with `var(--token)` (including inline SVGs via `style="fill: var(--token)"`).
- Load the same font family as `font` so `ref/page.png` and Figma metrics match.
- Use flex and grid for layout; use padding or absolute positioning instead of negative margins. Avoid overlapping grid cells and `::before`/`::after` text `content`.
- Avoid painted inline backgrounds inside wrapped paragraphs (Figma text runs have no background fills), and leave multi-line text containers auto-height.
- Multi-layer, inset, and spread `box-shadow`s are supported; each distinct shadow becomes an effect style.
- Give each `links` target its own element; lay multiple screens side by side with `screens: true`.

## Reruns

Each `run` stages on a temporary page first, then compares against existing output of the same `name`:

- **Replace**: clean build, unedited prior output on the same page, and every external instance, variable, style, and prototype link migrates unambiguously (including via `renames`).
- **Refuse**: prior output is on another page, human-edited (message lists edited layers), or has an unmigratable reference. New build stays on `<name> (figwright draft)` and exits 1. `--force` overrides refusals after user approval, never audit/fallback problems.
- **Draft**: any fallback, dropped/lost content, or audit problem (including negative gaps or overlapping auto-layout children) stays on `<name> (figwright draft)`.

Unedited unused drafts of the same `name` are cleaned before building; edited/referenced drafts become `<name> (edited draft)` and are disowned. Failures roll back automatically.

## Limits

- Transforms: `translateY` and rotation only. Approximates `backdrop-filter`/`filter` blur and maps `mix-blend-mode`.
- Gradients: `linear-`, `radial-`, and `conic-gradient` (`repeating-*` dropped).
- Color modes: adds one mode per captured theme (`Dark`, etc.); Starter plan allows 1 mode so `run` warns and keeps light values.
- Rasterizes SVG/WebP/AVIF/GIF `<img>` assets to PNG; drops `lab()`/`lch()`/`color()` and clips out-of-gamut colors to sRGB.
- Translucent color tokens stay raw paints (Figma renders variable-bound solid paints at 100% opacity inside instances).
- Under Yarn Plug'n'Play, specs may import only `figwright` and relative files.
