# Import a web page

Rebuild a web page in Figma as a design system: components with variants and text properties, color variables, text and effect styles, and auto layout on every frame.

```bash
export FIGWRIGHT_FILE="<link>"
npx figwright capture ./landing https://example.com
npx figwright outline ./landing
npx figwright run ./landing
npx figwright parity ./landing
```

`FIGWRIGHT_FILE` names the Figma file for every command that opens one, so none of them needs `--file`.

1. `capture` renders a URL or a local HTML file at 1440x900 into `snapshot.json`, images, `ref/page.png`, and a starter `index.ts` if there is none. Each line that starts with `!` names something the importer cannot carry over.
2. `outline` prints the page as a tree of tags and classes, with icon paths and color tokens.
3. Write the spec in `./landing/index.ts`. See [Write the spec](#write-the-spec).
4. `run` builds the design, audits it, and exports every screen to `./landing/out/screens/`. It exits 0 only when the build is clean and takes the place of earlier output. Otherwise it names the fallbacks, dropped blocks, audit problems, or reason it refused.
5. `parity` writes the source, the rebuild, and their diff for each section to `./landing/out/parity/`. It compares the build the last `run` left, its draft included, and refuses another file than the one that run built in. Open every image, since a low mismatch can hide a block that moved. Text-heavy sections bottom out at 1 to 2%, because Figma draws glyphs slightly wider than Chrome.

`--page` names the page to build on. Without a source, `capture` takes the Figma Make embed in the open file. `build` writes a console script and a development plugin, for use without the debugging browser.

## Design something new

Write the design as an HTML page that follows [Prepare the page](#prepare-the-page). Then import it as above, with the HTML file as the source: `npx figwright capture ./new ./new.html`. The Lumen example's `source/index.html` is a complete page to start from.

## Write the spec

The importer infers layout, styles, and tokens. The spec holds the calls only a designer can make: which elements are sections, which are components, what their variants are, and what the icons are called.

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

- **`name`** owns the output. See [What a rerun does](#what-a-rerun-does). It must not be blank, and no two components or sections may share a name.
- **Sections** are the page's top-level parts, in order. With `screens: true`, each one becomes its own frame.
- **Components.** Every element a rule matches becomes an instance. Elements with one variant value may differ in text, icons, colors, borders, corners, and shadows, but not in structure or layer sizes. Otherwise the run reports a fallback that names the element. Give it its own variant value, or narrow the match.
- **Text properties.** Each text layer in a component becomes a text property named after its BEM element: `card__title` gives `Title`. Give each a placeholder in `text`, or editing the main's text rewrites every instance that shows the same text.
- **Icons** are keyed by a fragment of the path data that `outline` prints.
- **`font`** is the page's font family. Figma must offer it, as it offers Google Fonts.

The `ImportSpec` type in `figwright`'s `index.d.ts` documents every option, including `spacing`, `radii`, `grid`, and `links`. Your editor shows it on hover.

## Prepare the page

When you write the source page, these choices decide the quality of the result:

- **Use BEM class names.** `card__media` names its frame `Media`, and `button--ghost` gives a rule its variant.
- **Declare colors as `:root` custom properties, and set them with `var(--token)`.** Each one becomes a color variable. A color the page never names stays a raw paint, and the audit counts it.
- **Lay out with flex and grid.** They become auto layout. Replace negative margins with padding or absolute positioning, since auto layout has no negative padding.
- **Give each element at most one outer shadow.** The importer drops inset shadows and shadows with several layers.
- **Give a link its own element** when it must navigate in the prototype.
- **Lay several screens side by side in one view**, one element per screen, and set `screens: true`.

## What a rerun does

A run builds on a page of its own, then checks the output of the same `name` on the target page:

1. It refuses when that name has output on another page, when someone edited the output, or when a layer, variable, style, or prototype link elsewhere uses a part that the build has no namesake for or that figwright cannot move. `--force` skips these refusals. Ask the person first, since it discards their edits.
2. It replaces the output when the build is clean: no fallbacks, unknown text placeholders, dropped blocks, lost text or images, or audit problems, and every part that something elsewhere uses has exactly one namesake in the old output and in the build. It moves the outside uses to the new parts, then removes the old output.
3. Otherwise it leaves the page as it was and puts the build on a page named `<name> (figwright draft)`. `--force` never replaces with a build that has problems.

Before it builds, a run removes the draft an earlier run of the name left, unless someone edited it or uses its parts. Then the draft becomes `<name> (edited draft)`, and figwright lets go of it. When `--page` names a page the file does not have, the build page becomes that page, and the file gets no page when the build stays a draft.

A failure reports `outcome: "failed"`, lists each change that stayed in `committed`, and says in `reason` where the new build is. A replace that fails before it removes the old output undoes its own changes. A run never leaves an empty page behind.

## Limits

- The importer ignores CSS transforms other than `translateY` and rotation. It approximates background blur.
- `capture` converts SVG, WebP, AVIF, and GIF images to PNG, and leaves out an image it cannot read, with a warning.
- Colors in `lab()`, `lch()` or `color()` are dropped, and `capture` names them. Colors outside sRGB are clipped to it, as Chromium paints them.
- Translucent token colors stay raw paints, since Figma draws a variable-bound paint at full opacity inside instances.
- A text field's value or placeholder comes through as text.
- A spec resolves bare imports from `node_modules`. Under Yarn Plug'n'Play, a spec can import only `figwright` and its own files.
