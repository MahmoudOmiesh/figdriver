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
