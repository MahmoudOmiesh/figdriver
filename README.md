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

**Browser console (any plan, no desktop app).** Run `bun install && bun run build`. Open a Figma design file you can edit, open DevTools, and type `figma` in the console to confirm the API is there. Then paste `dist/console.js` and press Enter.

**Development plugin (desktop app).** Run `bun run build`. Then go to Plugins › Development › Import plugin from manifest and pick `plugin/manifest.json`.

## Layout

- `src/design.ts` holds the domain data: color, spacing, and radius tokens, text styles, the icon registry, and the screen content (products, chips, categories, tabs). Edit this file to change the design.
- `src/main.ts` holds the builders. Foundations come first (variables and styles), then components, then screens. A small `box()` helper maps a declarative spec onto Figma auto layout and binds token variables.
- `assets/img` holds images cropped from the reference by `scripts/extract-assets.sh`, which needs ImageMagick. `assets/icons` holds Lucide SVGs. `bun run assets` bundles both into `src/assets.gen.ts`.
- `scripts/cdp.ts` drives a Figma tab over the Chrome DevTools Protocol. `scripts/audit.js` checks the generated file, and `scripts/export.js` renders the screens.

## Verify against a live Figma tab

Start a Chromium-based browser with remote debugging on port 9333, using a non-default profile. Log in to Figma and open a design file.

```bash
helium-browser --user-data-dir=$HOME/.cache/design-to-figma-profile --remote-debugging-port=9333 https://www.figma.com/login
bun run build
bun run figma:run      # builds the design and prints a summary
bun run figma:audit    # flags frames without auto layout, unstyled text, raw fills, and detached instances
bun run figma:export   # writes 2x PNGs of each screen to out/
```

## Plugin API pitfalls this code works around

- `isExposedInstance` throws unless the instance already sits inside its component.
- `layoutSizingHorizontal = "FILL"` only works once the node has an auto-layout parent. `box()` defers it until the node is appended.
- Grid tracks created while the grid hugs its content default to `HUG`. The columns are switched to `FLEX` once the grid fills its width.
- Setting `textTruncation` resets `maxLines` to 1, so set the truncation first.
