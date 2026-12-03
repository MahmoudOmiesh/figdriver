# Changelog

## Unreleased

## 0.3.0

### Grouped CLI, progressive help, and unified commands

- Reorganized the CLI into 10 orthogonal top-level commands with per-command and per-subcommand `--help` (shrinking root `--help` from 1,280 to ~206 words and documenting every global `fw.*` helper signature in `figwright eval --help`):
  - Grouped browser lifecycle under `browser open|tabs|close|stop|screenshot` (replacing `browser`, `open`, `tabs`, `close`, and bare `shot` tab screenshots).
  - Unified `shot` and `export` into a single `export` command (`export <out-file> <node-id>` or `export <out-dir> --node|--selection|--page|--screens`), removing duplicate export paths.
  - Grouped the web-to-Figma rebuild pipeline under `import capture|outline|run|audit|parity|plugin` (replacing top-level `capture`, `outline`, `run`, `build`, and dual-mode `audit`/`parity`), leaving top-level `parity <node-id> <reference.png>` and `audit [--page]` with clean single grammars.
  - Hid internal `tree` from public `--help` (kept callable for `scripts/pin.ts`).
- Removed duplicate `inspect --css` (use `tokens export`), rejected `--depth` on bare `inspect` inventory, and added a 16 KB terminal overflow guard on non-`--json` `inspect` layer dumps pointing to `find`.

### Inspect, search, tokens, and multi-product support

- Added `find` to search layers by `--name`, `--type`, `--text`, or `--component` across the current page, `--page`, `--all-pages`, or `--under <node-id>`, printing compact paths and instance property keys.
- Added `inspect --include prototype,handoff,variables,text-runs,grids,vectors|all` and `--expand-instances`, surfacing prototype reactions and flows, Dev Mode `devStatus`/annotations/dev resources/`codeSyntax`, explicit variable modes, styled text runs, layout grids, constraints, vector paths, FigJam stickies/connectors/diagrams/tables, and Slides grids. Routine read commands no longer scan every page for owned roots.
- Added `tokens export` (CSS custom properties, Tailwind v4 `@theme`, and W3C DTCG JSON with ID-safe alias resolution, WEB `codeSyntax`, `--collection`, and `--strict`) and `tokens import` (CSS and DTCG with `--dry-run`, mode creation, and alias binding).
- Accepted `/buzz/` and `/site/` file URLs, updated `doctor` to report `pageCount` and editor `capabilities`, and updated `export --page` for Figma Slides grid order and FigJam sections.

### Eval, export, parity, audit, and browser ops

- Added global `fw` helpers in `eval` (`find`, `mainOf`, `replaceText`, `setProps`, `setSlot`, `placeInstance`, `bindColor`, `page`) and mapped bundled `.ts` error stack traces back to original `.ts` files and lines.
- Added `--format png|svg|pdf|jpg` and `--bounds render|layout` to `export`, plus `--screens` for figwright-built screens.
- Upgraded `import parity` to export sections at layout bounds, composite transparent areas over ancestor backdrops, warn on size mismatches, and fail past `--max-mismatch <pct>`; added top-level `parity <node-id> <reference.png>` to diff any node against any PNG.
- Added top-level `audit [--page <name|id>] [--ruleset authored|run]`, made `import audit <dir>` inspect draft builds consistently with `import parity`, and added negative spacing, overlapping auto-layout sibling, and broken prototype link checks.
- Added comma-separated multi-viewport `import capture --viewport`, explicit `import capture --embed <node-id>` matching, and `browser open --new-window`.

### Web-to-Figma import engine

- Preserved multi-color, gradient, text, and large SVGs as full-color vector frames instead of flattening them into monochrome icons, and added an `icons` summary footer to `outline`.
- Added radial and conic gradients, multi-layer/inset/spread `box-shadow` effect styles, `filter: blur()` layer blurs, `mix-blend-mode`, per-run font families, strikethrough, hyperlinks, and multi-mode color variables from `[data-theme]`, `.dark`, and `prefers-color-scheme: dark`.
- Fixed wrapped flex-row negative gap inference (setting `counterAxisSpacing` and preventing false line-break stacks), preserved `z-index` on grid wrapper frames and manual grid layer ordering, fixed `outline` heading/paragraph folding, fixed starter specs sharing `cls[0]`, and removed spurious `"background none"` warnings.
- Added `booleans`, `renames`, Dev Mode `annotations`, and Figma `slides` to `ImportSpec`, made component fallback diagnostics name exact child differences, and made edit-refused reruns list specific edited layers.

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
