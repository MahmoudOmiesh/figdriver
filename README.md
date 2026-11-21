# design-to-figma

Code that builds a design in Figma through the Plugin API, the way a designer would set it up: real auto layout, components, variants, component properties, variables, and styles. It uses no Figma MCP calls, so it works on the free plan. The current design is a two-screen swim shop app recreated from `ref/source.png`.

![Screens](docs/screens.png)

## What it creates

- **Variables.** A `Color` collection (21 tokens, Light mode) and a `Dimension` collection (spacing scoped to gaps, radius scoped to corners). Paddings, gaps, and radii bind to these when the value matches a token.
- **Styles.** 15 Inter text styles, 3 gradient paint styles whose stops are bound to color variables, and 3 elevation effect styles.
- **🧩 Components page.** 18 Lucide icons plus Status Bar, Home Indicator, Avatar, Icon Button, Search Field, Segment Select, Chip, Button/Accent, Favorite, Pagination, Price Tag, Rating, Product Card, Category Tile, Promo Banner, Cart Bar, Tab Item, and Tab Bar. They use text, boolean, and instance-swap properties, variants, and exposed nested instances.
- **📱 Screens page.** `Home` and `Shop / Goggles`, built only from instances. Rows scroll horizontally, the product grid uses grid auto layout, and the tab bar and cart dock pin to the bottom.

Rerunning it is safe. It replaces its own pages, variable collections, and styles by name and leaves everything else in the file alone.

## Run it in Figma

Pick one of the two routes below.

**Browser console (any plan, no desktop app).** Run `bun install && bun run build`. Open a Figma design file you can edit, open DevTools, and type `figma` in the console to confirm the API is there. Then paste `dist/swim-shop.js` and press Enter.

**Development plugin (desktop app).** Run `bun run build`. Then go to Plugins › Development › Import plugin from manifest and pick `plugin/manifest.json`. The plugin runs whichever design was built last.

## Layout

- **`src/`** is the engine. It knows nothing about any one design.
  - `kit.ts` turns a `Theme` into variables and styles, and returns helpers bound to them: `box()` and `component()` for auto layout, `text()`, `instance()`, `variantSet()`, and `buildIcons()`.
  - `generate.ts` owns the run. It handles fonts, cleanup of earlier runs, the pages, laying out component sections, placing screens, and the summary.
  - `snapshot.ts` types a captured web page. `capture.ts` writes one inside the page, and `import.ts` rebuilds it in Figma.
  - `layout.ts` turns each captured element into an auto-layout spec. It has no Figma calls.
- **`designs/<name>/`** is one design.
  - `theme.ts` holds tokens, text styles, gradients, elevations, and the icon registry.
  - `content.ts` holds the screen data.
  - `components.ts` and `screens.ts` hold the builders.
  - `index.ts` passes all of it to `generate()`.
  - `assets/` holds images and SVGs. `ref/` holds the source screenshot, and `extract-assets.sh` crops the images out of it.
- **`scripts/`** holds the build, the asset bundler, and the tools that drive a live Figma tab.

## Add a design

1. Copy `designs/swim-shop` to `designs/<new>`. Replace `ref/source.png`, the assets, and the coordinates in `extract-assets.sh`.
2. Edit `theme.ts` and `content.ts`, then rewrite `components.ts` and `screens.ts`.
3. Run `bun run build <new>`, which writes `dist/<new>.js`.

## Import a Figma Make page

A Figma Make embed renders a live web page but has no layers. The importer turns that page into a design system next to it on the same page. It never creates pages.

1. Open the file with the embed in the debugging browser described below, so the Make preview runs as an iframe in the tab.
2. Run `bun run figma:capture <design>`. It serializes the rendered page into `designs/<design>/snapshot.json` and saves its images to `designs/<design>/assets/img/`.
3. Write `designs/<design>/index.ts`. It passes the snapshot to `importDesign()` with the designer's calls: which elements are sections, which are components and their variants, and what the icons are called. `designs/takamol` is the example.
4. Run `bun run build <design>` and `bun run figma:run <design>`.

The run creates a `Color` variable collection from the page's `:root` tokens, text styles named by role and size, and elevation effect styles from the shadows. It then builds three Figma sections:

- **Landing Page** is the rebuilt page, a stack of section instances. The first run puts it in the embed's place and hides the embed. Later runs keep it where it is, so the embed can be deleted.
- **Sections** sits to the right of everything else and holds one component per page section, built from component instances.
- **Components** comes after it and holds the icons and the components, with text and instance-swap properties and variants.

Flex and grid become auto layout and grid layout. Block stacks with uneven spacing become nested stacks. Pseudo-elements, gradients, background images, borders, shadows, and blur carry over. Every top-level node, collection, and style it creates is tagged, so a rerun replaces exactly its own output. A failed run removes what it made.

Check the result against a 1x PNG export of the embed, saved as `designs/<design>/ref/embed.png`:

```bash
bun run figma:parity        # diffs each section band of the rebuilt page against designs/<design>/ref/embed.png into out/parity/
bun run figma:audit-import  # flags frames without auto layout, unstyled text, raw fills, and detached instances
```

### Import any web page

The same importer rebuilds a page you serve yourself. `designs/creova` is the example: `source/index.html` holds two auth screens, and its `#capture` view lays them side by side at 1440x1024.

1. Serve the page and open it in the debugging browser, for example `python3 -m http.server 4873 -d designs/creova/source` and `http://localhost:4873/#capture`.
2. Run `bun run figma:capture creova localhost:4873`. The last argument picks the tab whose URL contains it.
3. Run `bun run build creova` and `bun run figma:run creova`.

Some spec options suit a set of screens rather than a Make embed:

- `font` sets the family. Weights map to that family's own style names.
- `screens: true` makes each section its own frame in a **Screens** section. Name sections `Flow/Screen` and each flow gets its own row.
- `replace: false` leaves the largest existing node visible and places the import to the right of everything on the page.
- `spacing` and `radii` create a `Dimension` variable collection. Paddings and gaps bind to the spacing variable of equal value, corners to the radius of equal value.
- `grid` puts a column layout grid on every screen.
- `links` maps a class to a screen name. Clicking that element in the prototype navigates to the screen, and the first screen starts a flow named after the spec.

Text inside a sentence, such as a link in a paragraph, merges into its paragraph and cannot carry a link. Shadows import only when they have a single layer.

Text fields capture their value or placeholder as text. Auto layout has no negative spacing, so lay out offsets with positive padding or absolute positioning rather than negative margins. A tab in the background is throttled, so keep the tab being captured or imported in front.

Token colors with transparency stay raw paints. Figma draws a variable-bound paint at full opacity inside instances, whatever opacity the main component sets.

## Rebuild

```bash
bun install
designs/swim-shop/extract-assets.sh   # only when the reference or crops change; needs ImageMagick
bun run typecheck
bun run build                         # or: bun run build <design>
```

## Verify against a live Figma tab

Start a Chromium-based browser with remote debugging on port 9333, using a non-default profile. Log in to Figma and open a design file.

```bash
helium-browser --user-data-dir=$HOME/.cache/design-to-figma-profile --remote-debugging-port=9333 https://www.figma.com/login
bun run build
bun run figma:run        # builds the design in the open file and prints a summary
bun run figma:audit      # flags frames without auto layout, unstyled text, raw fills, and detached instances
bun run figma:snapshot   # writes the full generated tree to out/snapshot.json for before/after diffs
bun run figma:export     # writes 2x PNGs of each screen to out/
```

For refactors, take a snapshot before and after and `cmp` the two files. The output is deterministic, so an unchanged design produces byte-identical snapshots.

## Plugin API pitfalls this code works around

- `isExposedInstance` throws unless the instance already sits inside its component.
- `layoutSizingHorizontal = "FILL"` only works once the node has an auto-layout parent. `box()` defers it until the node is appended.
- Grid tracks created while the grid hugs its content default to `HUG`. The columns are switched to `FLEX` once the grid fills its width.
- Setting `textTruncation` resets `maxLines` to 1, so set the truncation first.
- Setting `layoutMode` makes a new frame hug. Set the sizing mode before `resize()`, or the size is lost.
- Binding a TEXT or INSTANCE_SWAP property gives every variant the first variant's value. Overrides compare against the instance, not the source element.
