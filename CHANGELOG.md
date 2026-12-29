# Changelog

## Unreleased

## 1.1.1

- The figdriver skill now guides agents through designing a screen from scratch with variables, text styles and reusable components, then reviewing the exported screenshot.
- `import run` waits until every new image can be drawn before it exports the screens. Before, the exports left out images that Figma was still loading, and the run still reported success. It names any image that draws nothing.
- The command reference moved from the README to [docs/commands.md](docs/commands.md).

## 1.1.0

### Rebuild a page from its URL

- `import capture` writes a starter spec that already makes components of the repeated elements that can be instances, with variants and default labels. `import run` builds it unchanged.
- `import capture --root <selector>` captures one element of the page, with a reference image cropped to it.
- `import preview <dir>` lists the components, variants and default labels a spec makes, without Figma. It exits 1 with `PREVIEW_FAILED` when the spec would make `import run` leave the build on a draft page, such as when a matched element cannot be an instance, and gives the reason.
- `import run` reports `textMismatches`, the text that wraps differently from the page or sits more than 4 px from its place in its section.
- Specs can match an element by its `data-slot` attribute with `el.slot`.
- Regenerating `assets.gen.ts` replaces a symlink at that path and leaves its target untouched.

### Closer imports

- Capture checks another frame before treating a canvas as static. A looping animation could previously lose its video when two samples landed on the same frame.
- Capture always reads the light color scheme, since the page's `:root` tokens hold the light values. Before, a debugging browser set to dark gave colors the wrong tokens.
- Capture waits up to 5 seconds for late images and content, leaves out visually hidden elements, and draws CSS color filters into images. With several viewports, capture reads every page before it writes a file.
- Images import from pages whose content security policy blocks `blob:` URLs. Before, capture left them all out.
- Table rows with collapsed borders keep their height. Before, each row grew by its border and pushed the rows below it down.
- Grid columns keep the page's `fr` weights and `auto` sizing, and single-line text no longer wraps when Figma draws it wider.
- When each of two or more variants repeats a label of its own, such as `Done` and `In Process`, each gets its own text property and default. A link and a button drawn alike can share a component.
- Icons keep their opacity, and wrapped text no longer wraps onto an extra line when Figma draws it slightly wider.
- Layers without a BEM class are named after their `data-slot`, a descriptive class or their role, not a utility class such as `Flex`.

### Rerunning a 1.0 import

- A new capture leaves out visually hidden elements, such as a skip link. In a 1.0 starter spec, an `at(1, "main")` rule that counted one no longer matches. Lower its index, or match the section by class or tag.
- Icons on utility-class pages get new names, such as `Icon/Trending Up` instead of `Icon/Flex 3`. If layers outside the output use an icon whose name changed, `import run` leaves the build on a draft page and lists them. Map each old name to its new one in the spec's `renames`.
- After a new capture, text with a `data-slot` gets a text property named after it, such as `Card Title`. If a component's `text` uses only 1.0 names, such as `Label`, and one of them is gone, that component keeps its 1.0 names. Run `import preview` to see which text each name sets.

## 1.0.0

1.0 commits to a stable CLI, `--json` results and error codes. See [Stability](https://github.com/MahmoudOmiesh/figdriver/blob/main/docs/commands.md#stability). On eight held-out tasks with a new fixture and wording, GPT-6 Luna and Claude Haiku 5.5 left an exact final page on candidate `b82b9c0`, and GPT-6.1 Terra and Claude Sonnet 5.5 did on an earlier 1.0 candidate.

### Target layers

- Name layers by path in `inspect`, `find`, `edit`, `snapshot` and `export`, as in `edit text --under "Settings / Team"` or `inspect --node "Pricing / Pro"`. Paths match layer names on the current page from outer to inner and may skip levels. Lookup also considers literal layer names that contain path separators. An ambiguous path returns `AMBIGUOUS_TARGET` with candidate ids and paths. A missing one returns `TARGET_NOT_FOUND` with layers whose names or text are similar. As a scope for `--under`, a path that matches nested layers uses the outermost, and it may name the label itself.
- `--out` images show the smallest layer that holds the `--under` scope and every edited layer, so a batch whose edits name their own layers shows the frame around them.
- Read commands and `export` accept a layer link from the target file, and `export --json` reports the exported layer's id in `node` when you name it by path.
- When `find --text` matches nothing but layer names match, or the reverse, a warning gives the command that finds them. Search suggestions quote shell arguments and keep the selected file.
- `inspect --budget-kib 4` limits compact inspection to 1–48 KiB of result data. Continue section lists with `--offset`. Layer flags without `--node`, `--page` or `--selection` read the current page.

### Edit safely

- Retrying a text edit with `--expect` on a named layer (`--node` or a batch edit's `node`) whose result is already in place succeeds without writing. Edit results report `outcome` as `applied`, `unchanged` or `preview`. A scoped retry is refused with `TARGET_NOT_FOUND` and names the label that already reads the result, because figdriver cannot tell it from an unrelated label. A stale label error names the current text.
- `edit text --under <layer> --replace <part> --value <new>` edits the one label under the scope that contains `<part>`, without `--expect`. If the resulting label still contains `<part>`, even across the replacement boundary, supply the full original label with `--expect` to prevent a retry from changing it again. An empty `--expect ''` still guards the edit.
- Batch previews infer the file from any linked target. Writes with a link and no explicit file report `FILE_REQUIRED`. A batch whose edits span pages is refused with `EDIT_REFUSED` before anything is written. Batches also reject replacements that could become a scoped edit’s next match.
- Pipe JSON to `edit batch -` or use a file. A batch edit may name its own layer with `"node"`, so one batch can change labels that repeat. `under` is optional when every edit has a node. `schema edit batch` includes an editable `inputExample`. Invalid batches name the unsupported field and edit number.
- `--verify` accepts auto layout reflow caused by a resized label. Verification respects fixed text dimensions and bounds parent resizing and child movement on each axis using the size changes of all edited labels. `verification.reflow` lists up to 50 affected layers and `verification.reflowCount` counts them all. `--stable-layout` still rejects them. An absolutely positioned label never authorizes reflow.

### Errors

- Every result with `ok: false` has a `code`. `verify` reports `VERIFICATION_FAILED`, `parity` and `import parity` report `PARITY_FAILED`, `audit` and `import audit` report `AUDIT_FAILED`, and `import run` reports `IMPORT_INCOMPLETE`. `figdriver schema` lists every code under `codes` with what to do next.
- Errors raised inside the Figma tab carry a code, a recovery hint and candidates instead of a JavaScript stack trace. Edit errors raised before the write starts always report `applied: false`.
- TypeScript narrows a failed check to its command’s error code. Import and eval failures retain their original code and recovery hint. Interrupted eval writes report `WRITE_UNCERTAIN`.
- Invalid command arguments report `INVALID_ARGUMENT` with command help. Large JSON error responses finish writing to pipes before Node exits.

## 0.9.0

- Check text, instance properties and solid fills with `edit … --verify`. The check compares the target page with the requested result and reports unexpected changes, including changes inside the same instance. Use `--stable-layout` for strict geometry and `--out <new-dir>` for before and after PNGs.
- Update several unique labels under one frame with `edit batch edits.json`. Preview with `--dry-run`. All targets are checked before the first write. Text edits refuse replacements that would flatten mixed formatting.
- Discover public commands offline with `schema` or inspect one command with `schema edit text`. JSON errors include codes and recovery hints. Ambiguous label edits return candidate paths and IDs.
- Layer links now select the matching open file for reads. Inspection, search, exports, parity and Make embed capture reject links that conflict with the chosen file.
- Repeating a single-value flag such as `--file`, `--under` or `--value` now fails before connecting to Figma. The command schema marks repeatable flags with `multiple: true`.
- `browser open` rejects bare file keys and other invalid URLs before launching Chromium or opening a blank tab.

## 0.8.0

- Update labels, instance properties and solid fills with `edit text`, `edit props` and `edit fill`. Preview with `--dry-run`. Bound labels update their instance property and return the same verification target on retry.
- Save a page or subtree with `snapshot`. Use `diff` to list changes or `verify` to enforce expected changes with `--only` and `--stable-layout`.
- Edits, snapshots and verification reject layer links from another file. Text edits stop if the text changes while fonts load. Missing pages now suggest looking for a frame.

## 0.7.0

### Inspect and edit

- `inspect --compact` paginates large section plans within 48 KiB. Repeat the query with `--offset <nextOffset>` to continue.
- `inspect --include prototype`, authored audits and import reruns follow links inside conditional branches. Reruns preserve conditions and other actions when redirecting links.
- Failed `eval` writes warn about possible partial edits and explain how to check before retrying.
- Fixed truncated output when piping large reports under Bun.

### Compare designs

- `parity` and `import parity` report the most changed 32×32 area. Use `--max-local-mismatch <pct>` to catch small missing elements that pass an overall threshold.
- Both commands accept differences exactly at the limit. JSON identifies mismatch values as fractions and thresholds as percentages.
- Parity reports replace matching filenames, preserve unrelated files and refuse to overwrite the reference image.

### Import web pages

- Imports now prefer the captured primary font when available in Figma. Set `font: "Inter"` to keep the previous default. Balanced headings and individually positioned words retain their spacing more closely.
- Fixed collapsed overlapping grid items, backgrounds covering foreground content and reversed paint order. Reruns detect edits to stacking order.
- Added rounded `clip-path: inset()` masks. SVG text cutouts use a PNG fallback with a warning to preserve visible lettering.
- Fixed capture hangs on inactive scroll animations and missing images on sites that allow cross-origin images but restrict fetch.
- Starter section rules no longer match their own descendants. `import outline` suggests component text property names and samples repeated content. `import plugin` prints the script and manifest paths.

## 0.6.1

- `import capture` waits for every held animation to finish pausing before reading the page, so on a slow machine an infinite animation (such as a marquee) no longer drifts between `snapshot.json` and `ref/page.png`.
- `import capture` waits up to 60 seconds for headless Chromium cold startup (up from 30), which a fresh Windows machine can exceed.

## 0.6.0

- `import run` verifies every inferred auto layout against the browser: it solves where Figma would put each child and keeps auto layout only when that matches where the browser drew it. Otherwise the container's children are placed absolutely at their drawn positions, so layouts Figma cannot express (uneven gaps, negative margins, `space-around`, translated carousel tracks) come out right instead of shifted or failing with negative sizes/padding. `bun run geometry <design-dir>` lists the containers that fall back.
- Improved CSS layout fidelity so more containers keep auto layout: CSS `zoom` and ancestor `transform: scale()` scale captured styles to match drawn boxes; rotated elements keep their pre-rotation size and land in their drawn bounds; inline text and `inline-block`/`inline-flex` pills sharing a line group into horizontal `Line` rows; stacking contexts and escaping descendants keep their CSS paint order; non-filling equal-track grids stay `FIXED` tracks; `flex-grow` with `max-content` does not fill; form fields keep their drawn width; cross-axis margins on flex items wrap cleanly; `safe`/`unsafe`/`flow-start`/`flow-end`/`last baseline` alignment keywords import; `overflow: auto|scroll` clips content; and fixed/absolute top-level sections overlap flow sections instead of pushing the page down.
- `import capture` hides scrollbars, waits up to 5 seconds for entrance animations to finish, and freezes CSS animations, `requestAnimationFrame`, `ResizeObserver`, and `resize` events while reading the page, taking `ref/page.png` (settling breakpoint-restarted animations), and capturing static canvas stills, so `snapshot.json`, `ref/page.png`, and WebGL heroes stay in sync.
- Improved text fidelity: `import capture` records the platform font Chromium actually rendered (via `CSS.getPlatformFontsForNode`) and measures `line-height: normal` from the font instead of assuming 1.2; `import run` picks the nearest available Figma face per CSS font matching, keeps multi-run single-color text bound to its token, preserves spaces before inline elements, sits text fragments on full line-height boxes, keeps `text-wrap: balance`/`pretty` line widths, truncates overflow-clipped text with `maxLines`, and imports inline and absolutely positioned pseudo-element text (such as carets and quotes).
- CSS masks import as Figma masks: fades, gradient and image `mask-image` layers sized by `mask-size` and `mask-position`, every `mask-composite`, `mask-clip` with inset corner radii (so rounded gradient-border rings keep rounded corners), and `mask-mode`, across frames, component roots, and images. Unsupported masks warn and are left out.
- Gradient `border-image` imports as a gradient stroke, a solid `0 0 0 Npx` `box-shadow` ring on an unpainted box becomes an outside stroke, and remaining outer `box-shadow` glows on transparent frames render as masked outer shadow layers instead of halos on children.
- `::before` and `::after` backgrounds drawn with `url()` keep their image, SVGs inline `<use href="#…">` sprites, keep computed fills/strokes/opacity/visibility/transforms, extract `<foreignObject>` HTML layers, handle `<pattern>` fills and mixed stroke/fill icons without crashing, and keep SVG internal layers out of audit false positives.

## 0.5.0

- Renamed the package, CLI, and agent skill from `figwright` to `figdriver` (`FIGDRIVER_FILE`, `FIGDRIVER_BROWSER`, `~/.cache/figdriver-profile`, `fd` eval helpers, `figdriver` shared plugin data namespace, `com.figdriver` DTCG token extensions, and `skills/figdriver/`).
- Committed one Figma undo step (`figma.commitUndo()`) at the end of every write command (`eval`, `tokens import`, and `import run`) so each CLI write undoes cleanly as a single `Cmd+Z` step.
- Added `inspect --compact` for token-efficient Figma-to-code reads: expands each component's first instance once and deduplicates later repeats (preserving `textOverrides` and `styleDiffs`), deduplicates repeated fills, strokes, effects, and fonts into a deterministic content-hashed `styles` table, and degrades over-budget trees to `layout-only` or a drillable `section-plan`.
- Enriched `inspect` with CSS-accurate read details: Display P3 `colorProfile`, aspect-ratio-corrected linear gradient `angle`, `IMAGE`/`VIDEO` `scaleMode`, `CROP` CSS `crop` transforms, `filtersApplied` flags, progressive blur / `showBehind` / `blendMode` / `BACKGROUND_BLUR` `drawn: false` effect details, collapsed instance `textOverrides`, and single-component `propertyDefinitions` / `descriptionMarkdown` / `documentationLinks`.
- Added `export <out-dir> (<node-id> | --node <id>... | --selection | --page <name|id>) --images` to extract original uploaded `IMAGE` fill bytes (sniffed as PNG/JPG/GIF/WEBP/BIN and deduplicated by SHA-1).
- Made `tokens export` and `tokens import --dry-run` read variable collections directly instead of loading every page and scanning all components, and unified dry-run and live token import mode reconciliation so reordered plan modes map to matching existing modes without colliding.

## 0.4.0

- `<video>` and animated `<canvas>` elements, WebGL included, import as Figma video fills. A `<video>` keeps its original file when fetchable, else records while playing. A moving canvas records a 5-second WebM clip with reduced motion lifted, and canvases that only draw when motion is on now keep both their still frame and clip. `import capture` writes clips to `assets/video/`, reports them in `videos`, and exports `videos` and `VideoName` from `assets.gen.ts`. Figma adds video only to files in a paid team, so elsewhere the element keeps its still frame and `import run` warns. A still canvas or a paused stream whose file cannot be fetched imports as that still.
- Every CSS Color 4 color imports across fills, strokes, text, shadows, variables, and SVGs: `lab()`, `lch()`, `hwb()`, `oklab()`, `oklch()`, and `color()` in any predefined space, including `display-p3` and `rec2020`. Out-of-gamut colors clip to sRGB as Chromium draws them.
- Gradients blend the way the browser draws them. They honor `in <space>`, hue methods, `none` components, and layer `background-size` and `background-position`, default to oklab when a stop uses a modern color, blend alpha premultiplied, and follow color hints. Figwright adds as many Figma stops as it takes to stay within one 8-bit step, keeps hard-stop positions strictly increasing for Figma's renderer, and imports `repeating-*` gradients instead of dropping them.
- `import capture` hoists visible children out of `display: contents` wrappers instead of dropping them, and waits up to 30 seconds for headless Chromium cold startup.

## 0.3.0

### Grouped CLI and per-command help

- Grouped the CLI into 10 top-level commands, each with its own `--help`. Root `--help` shrank from 1,280 to about 206 words, and `eval --help` lists every `fw` helper signature.
  - `browser open|tabs|close|stop|screenshot` replaces `browser`, `open`, `tabs`, `close`, and tab screenshots from `shot`.
  - `export` replaces `shot`. It takes `export <out-file> <node-id>` or `export <out-dir> --node|--selection|--page|--screens`.
  - `import capture|outline|run|audit|parity|plugin` replaces top-level `capture`, `outline`, `run`, and `build`. Top-level `parity <node-id> <reference.png>` and `audit [--page]` now have one grammar each.
  - `tree` is hidden from `--help` and stays callable for `scripts/pin.ts`.
- Removed `inspect --css` in favor of `tokens export`. Bare `inspect` rejects `--depth`. Terminal `inspect` dumps over 16 KB print a summary that points to `find`.

### Inspect, search, and tokens

- Added `find`, which searches layers by `--name`, `--type`, `--text`, or `--component` across the current page, `--page`, `--all-pages`, or `--under <node-id>`. It prints compact paths and instance property keys.
- Added `inspect --include prototype,handoff,variables,text-runs,grids,vectors|all` and `--expand-instances`. They report prototype reactions and flows, Dev Mode data, variable modes, text runs, layout grids, constraints, vector paths, FigJam nodes, and Slides grids. Read commands no longer scan every page for owned roots.
- Added `tokens export` for CSS custom properties, Tailwind v4 `@theme`, and W3C DTCG JSON, with `--collection` and `--strict`. Added `tokens import` for CSS and DTCG, with `--dry-run`, mode creation, and alias binding.
- Accepted `/buzz/` and `/site/` file URLs. `doctor` reports `pageCount` and editor `capabilities`. `export --page` follows Slides grid order and FigJam sections.

### Eval, export, parity, audit, and browser

- Added global `fw` helpers to `eval`: `find`, `mainOf`, `replaceText`, `setProps`, `setSlot`, `placeInstance`, `bindColor`, and `page`. Bundled `.ts` errors map back to `.ts` files and lines.
- Added `export --format png|svg|pdf|jpg`, `--bounds render|layout`, and `--screens`.
- `import parity` exports sections at layout bounds, composites transparent areas over ancestor backdrops, warns on size mismatches, and fails past `--max-mismatch <pct>`. Top-level `parity` diffs any node against any PNG.
- Added top-level `audit [--page <name|id>] [--ruleset authored|run]`. `import audit <dir>` checks draft builds the way `import parity` does. Audits flag negative spacing, overlapping auto-layout siblings, and broken prototype links.
- Added multi-viewport `import capture --viewport`, `import capture --embed <node-id>`, and `browser open --new-window`.

### Web-to-Figma import engine

- Multi-color, gradient, text, and large SVGs import as full-color vector frames in place of monochrome icons. `import outline` prints an `icons` footer.
- Added radial and conic gradients, multi-layer, inset, and spread `box-shadow` effect styles, `filter: blur()`, `mix-blend-mode`, per-run font families, strikethrough, hyperlinks, and color modes from `[data-theme]`, `.dark`, and `prefers-color-scheme: dark`.
- Fixed negative gap inference in wrapped flex rows, `z-index` on grid wrapper frames, manual grid layer order, `outline` heading and paragraph folding, starter specs that shared `cls[0]`, and spurious `"background none"` warnings.
- Added `booleans`, `renames`, `annotations`, and `slides` to `ImportSpec`. Component fallbacks name the exact child difference, and refused reruns list the edited layers.

## 0.2.0

- Scoped plain JavaScript `eval` (`file.js`, stdin `-`, and `-e`) in an isolated async function parsed with `acorn`, so top-level declarations never leak across runs while top-level `await`, `return`, bare object literals, and trailing expressions work natively.
- Added `--wait` queueing across `run`, `eval`, `doctor`, `inspect`, `audit`, `export`, `parity`, `shot`, and `tree`, with bounded retry timeouts and idempotent write-lock recovery.
- Added `inspect --page <name|id>` (reporting the resolved target page in `--json`) and separated `me` from other active sessions (`users`) in `doctor`.
- Added CSS Grid cell-collision fallback to absolute positioning (with flex/grid `z-index` paint ordering), bound `Landing Page` backgrounds from `body` or white tokens on short pages, improved capture linting for grid clashes, painted inline text, and pseudo-element text, and fixed background-layer, CSS angle/shadow, SVG `viewBox`/dashed-stroke, and circular variable alias edge cases.
- Made `cli/result.ts` and `src/core/protocol.ts` pure types-only with `NodeNext`-compatible declaration imports, memoized the `inspect` bundle per session, added `NodeNext` smoke checks and release gates, and streamlined docs and skills.

## 0.1.1

### CLI and browser ergonomics

- Made `browser <url>` open or focus the requested URL when Chromium is already running instead of only listing tabs, and added `--json` output typed by `BrowserResult`.
- Normalized Figma layer URLs (`?node-id=1-23`) and dashed node IDs (`1-23`, `I1-23;4-56`) at the CLI boundary for `inspect --node` and `shot`.
- Added `screens` node-to-PNG mappings to `shot --json` (`ShotResult`) and added `shot <out-dir> --selection` to export the current Figma selection in one connection.
- Fixed `export --page` to reject ambiguous duplicate page names with the same ID-listing error as `run`/`eval`, report the resolved page in `ExportResult`, and rejected combining `--node` and `--selection` in `inspect`.
- Streamed `console.log`, `console.warn`, and `console.error` from `eval` and `run` to stderr (`[figma] ...`) without replaying prior console history, added `eval -` to read code from stdin, added `--timeout` to `eval` and `run` (extending the write lock lease accordingly), rejected combining `-e` with a script path, and clarified `--read-only` behavior in help text.

## 0.1.0

First release of figwright.

### CLI and browser automation

- Added `browser`, `tabs`, `open`, `close`, and `doctor` to manage an isolated Chromium profile at `~/.cache/figwright-profile`, detect system and Playwright Chromium builds, deduplicate tabs, and verify file edit access.
- Added `inspect` to read pages, variables, styles, components, and layer trees as JSON, and `--css` to export color and number variables as CSS custom properties.
- Added `eval` to run Plugin API code in the open file, with `--bundle` for multi-file TypeScript and JavaScript imports and `--read-only` for non-mutating queries.
- Added `shot`, `export`, `audit`, and `tree` to export nodes or pages as PNGs, audit builds, and print stable JSON trees.
- Enforced `--file` or `FIGWRIGHT_FILE` on write commands, a per-tab write lock, `chrome://version` profile verification, early view-only detection, and duplicate-tab rejection on writes.

### Web-to-Figma import

- Added `capture` to render a URL, local HTML file, or Figma Make embed into `snapshot.json`, images, `ref/page.png`, and a starter `index.ts`. Runs headless when `figwright browser` is not open.
- Added `outline`, `run`, `parity`, and `build` to inspect captured trees, build Figma components and tokens, compare rebuilt sections against `ref/page.png`, and bundle offline scripts or development plugins.
- Added safe reruns that replace prior output only when the build is clean, the existing output is unedited, and every external reference migrates unambiguously. Failed replacements roll back automatically before removing old output.

### Packaging and agent skill

- Shipped the agent skill in `skills/figwright/` for installation with `npx skills add MahmoudOmiesh/figwright`.
- Shipped TypeScript types in `index.d.ts` and JSON result types under `figwright/result` (`cli/result.ts`), targeting Node.js 22.1 or later across npm, pnpm, Yarn Plug'n'Play, and Bun.
