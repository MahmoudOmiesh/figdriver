# Import a web page

```bash
export FIGWRIGHT_FILE="<link>"
npx figwright import capture ./landing https://example.com
npx figwright import outline ./landing
npx figwright import run ./landing
npx figwright import parity ./landing
```

1. `import capture` writes `snapshot.json`, `assets/`, `assets.gen.ts`, `ref/page.png`, and a starter `index.ts`. Lines starting with `!` name CSS it dropped or approximated.
   - For a Figma Make embed, omit the source. Export `ref/page.png` before the first `import run`, because the run hides the embed:
     ```bash
     npx figwright find --type CODE_INSTANCE
     npx figwright export ./landing/ref/page.png <id>
     ```
2. `import outline` prints the tags, classes, tokens, and an `icons` footer of `icon="..."` fragments. SVGs tagged `vector, imported in its own colors` need no `icons` entry.
3. Edit `./landing/index.ts` with the [spec format](#spec-format).
4. `import run` places `Screens`, `Sections`, and `Components` on the target page. Edit main components in `Sections` and `Components`, and instances in `Screens`. Re-check a build with `import audit ./landing`. Build an offline plugin with `import plugin`.
5. `import parity` writes triptychs to `<dir>/out/parity/`. Open every PNG. Text-heavy sections bottom out at 1 to 2% mismatch from glyph metrics.

To design from scratch, write local HTML that follows the [authoring rules](#authoring-rules) and run `npx figwright import capture ./new ./new.html`.

## Spec format

Match predicates take `(el: El, parent?: El) => boolean`. `el` is `{ kind: "frame" | "text" | "image" | "svg", tag, cls: string[], box: [x, y, w, h], style, label? }`. `el.cls.includes("hero")` matches whole class names.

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

- `name` identifies the output across reruns. Give every section and component a unique name too.
- `sections` become `Section/<name>` components in order. Without `screens: true`, one stacked `Landing Page` holds them as `INSTANCE` nodes. Edit the components, or find the instances with `find --type INSTANCE`.
- `screens: true` lays sections out as side-by-side frames.
- `components` group elements by variant value. Elements in one variant may differ in text, icon, colors, borders, corners, and shadows. They must share child structure and fixed sizes. A mismatch falls back to a plain frame and names the difference.
- `booleans` maps a property name to a `Match` for an optional child. Match an optional icon with `(el) => el.kind === "svg"`. The first element of each variant must contain the optional child. Otherwise give elements with the child their own variant.
- `text` sets placeholder defaults for `TEXT` properties. BEM element names derive them, so `card__title` becomes `Title`.
- `icons` maps an SVG markup substring from `outline` to an icon name. It applies to single-color SVGs up to 64px.
- `font` sets the primary family (default `Inter`). Other families keep their own text styles.
- `spacing` and `radii` map names to numbers and bind dimension variables by equal value.
- `grid` is `{ count, gutter, margin }` for a column layout grid.
- `links` maps a CSS class to a destination screen name. It requires `screens: true`.
- `replace` hides the captured Make embed (default `true` for Make captures).
- `renames` maps an old part key or name to a new name, so a rerun migrates references instead of refusing.
- `annotations` adds Dev Mode annotations with the source selector and dropped CSS.
- `slides` also places each section on its own slide in Figma Slides.

## Authoring rules

- Use BEM class names (`card__media`, `button--ghost`). They become layer names and variant rules.
- Declare colors as `:root` custom properties and apply them with `var(--token)`, inline SVG fills included.
- Load the family named in `font` so `ref/page.png` and Figma metrics match.
- Lay out with flex and grid. Use padding or absolute positioning in place of negative margins.
- Keep grid cells from overlapping. Keep text out of `::before` and `::after` `content`.
- Keep painted inline backgrounds out of wrapped paragraphs, since Figma text runs have no fills.
- Leave multi-line text containers auto-height.
- Give each `links` target its own element.

## Reruns

`import run` builds on a temporary page, then compares against earlier output with the same `name`.

- It replaces the earlier output when the build is clean, the earlier output sits unedited on the same page, and every external reference migrates.
- It refuses when the earlier output is on another page, was edited, or has a reference it cannot migrate. The build stays on `<name> (figwright draft)` and the run exits 1. `--force` overrides a refusal after the user approves.
- A fallback, lost content, or audit problem always leaves the build on the draft page. `--force` does not override it.

## Limits

- Figma's Starter plan allows 3 pages per file, and `import run` needs one spare page for staging.
- Starter allows 1 mode per collection. `import run` warns and keeps light values.
- Transforms support `translateY` and rotation only. `repeating-*` gradients drop.
- SVG, WebP, AVIF, and GIF images rasterize to PNG. `lab()`, `lch()`, and `color()` drop, and out-of-gamut colors clip to sRGB.
- Translucent color tokens stay raw paints, because Figma renders bound solid paints at 100% opacity inside instances.
- Under Yarn Plug'n'Play, specs import only `figwright` and relative files.
