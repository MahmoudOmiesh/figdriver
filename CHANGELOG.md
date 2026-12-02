# Changelog

## Unreleased

- Added a global `fw` to `eval` scripts: `find`, `mainOf`, `replaceText` (by substring, pattern, or range, keeping other styled spans), `setProps`, `setSlot`, `placeInstance`, `bindColor`, and `page`. Errors thrown by bundled `.ts` scripts now name the `.ts` file, line, and column.
- Added `--format png|svg|pdf|jpg` and `--bounds render|layout` to `shot` and `export`, and `shot --page`. `export --page` exports a Slides file's slides in grid order and FigJam sections without frames. `parity` exports sections at layout bounds, so drop shadows no longer count as differences.
- Added `parity --node <id> --reference <png>` to diff any node against any image, `--max-mismatch <pct>` to fail past a threshold, and size-mismatch warnings. Added `audit --page <name|id>` and `--ruleset run|authored`; `audit <dir>` audits the draft when the last run kept one.
- Added comma-separated `capture --viewport` sizes, each into its own folder, `capture --embed <node-id>` for pages with several Make embeds, and `browser`/`open --new-window`. The offline plugin from `build` runs in Figma Slides when the spec sets `slides: true`.

- Fixed `inspect --css` swapping aliases between variables that share a name across collections (a color aliasing a number of the same name), and pointing `var()` at a variable another one already exported as: aliases now follow the target's id. Variables export as the property their WEB code syntax names, and `--css` takes `--collection` and `--strict`.
- Added `tokens export` (CSS, Tailwind v4 `@theme`, or W3C DTCG JSON) and `tokens import` (CSS or DTCG, with `--dry-run`), which upserts variables into a collection, adds modes, and binds aliases.
- Added `find`, listing layers by name, type, text, or instance main component on the current page, a named page, every page, or under a node.
- Added `inspect --include prototype,handoff,variables,text-runs,grids,vectors|all` and `--expand-instances`, FigJam sticky, connector, shape, and table and Slides grid fields, variable code syntax, page prototype flows, and instance-swap preferred values. Read commands no longer load every page to list figwright output; only `doctor` does.
- Accepted `/buzz/` and `/site/` file URLs, and made `doctor` report the page count, what the editor can do (`capabilities`), and a warning when a Figma file has no spare page for `run` on the Starter plan.

- Imported multi-layer, inset, and spread `box-shadow`s as effect styles, `radial-gradient` and `conic-gradient` backgrounds, `filter: blur()` as a layer blur, and `mix-blend-mode` as Figma blend modes, and stopped warning about `background: none` layers.
- Captured each text run's font family, strikethrough, and link, building per-family text styles (with a fallback warning when Figma lacks a family), `STRIKETHROUGH` decorations, and hyperlinks, and captured `[data-theme]`, `.dark`, and `prefers-color-scheme: dark` token overrides as color variable modes, with a warning on plans limited to one mode. Color variables carry `var(--token)` WEB code syntax.
- Imported multi-color, large, gradient, or text SVGs as vector frames in their own colors instead of flattening them into one-color icon components, and listed every distinct icon in an `outline` footer.
- Fixed wrapped flex rows inferring a negative gap across line breaks (and splitting into stacks), set the row gap of wrapped auto layout, kept the `z-index` of children wrapped for margins or shifts, and ordered every grid child by paint order, so raised grid items paint above their neighbors.
- Added `booleans`, `renames`, `annotations`, and `slides` to the spec, named the exact difference in component fallbacks, named the edited layers when a rerun refuses, recorded each section's backdrop so `parity` composites clear areas over it, and added negative gap and overlapping auto layout children to the audit.
- Fixed `outline` folding a heading into the paragraph after it, `capture`'s starter spec merging siblings that share their first class, and lint warnings for valid multi-layer shadows, and added lint warnings for complex SVGs and negative margins on pseudo-elements.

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
