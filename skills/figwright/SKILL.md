---
name: figwright
description: Drive Figma and FigJam files from the terminal with figwright. Use to inspect layers, export CSS variables, script edits or screenshots with the Plugin API, or import a web page or Figma Make embed into Figma.
---

# figwright

Invoke figwright as `npx figwright` (`pnpm exec figwright`, `yarn figwright`, `bunx figwright`). Commands that list `--json` in `--help` print one JSON result object on stdout, where exit status 0 means `"ok": true`. Parse stdout directly under `--json` without merging `2>&1`.

## Connect

1. Run `npx figwright browser "<file URL>"`. If Figma asks for a login, ask the user to log in once in that window. Use `npx figwright open "<file URL>"` to open or focus a file without creating duplicate tabs, `npx figwright tabs` to inspect open tabs, `npx figwright close --duplicates` (or `close <url|key|tab-id>`) to close extra tabs, and `npx figwright browser stop` to close the browser.
2. Set `FIGWRIGHT_FILE="<file URL or key>"` in the environment of every command. `run` and `eval` write to the file and exit with an error when no file target is set (pass `--read-only` to `eval` for non-mutating queries).
3. Run `npx figwright doctor`. You are connected when `doctor` exits 0 (`"ok": true` with `--json`) with no `!` warning lines. If `! people` (other collaborators) or `! writing` (an active write) appears, tell the user before editing.

## Read or edit an existing file

1. Read [references/figma-api.md](references/figma-api.md) before writing any `eval` script.
2. Save a restore point: `npx figwright eval -e 'figma.saveVersionHistoryAsync("Before figwright")'`. Record existing top-level node bounds before editing a shared page.
3. Inspect the file with `npx figwright inspect` (pages, variables, styles, components) or `npx figwright inspect --node <id> --depth 3` (layer tree).
4. Run edits with `npx figwright eval <script.js|ts>`. Pass `--bundle` (automatic for `.ts`) to import shared helper modules in-process without concatenating files. See [references/recipes.md](references/recipes.md) for tested edit scripts and CSS variable export details.
5. Batch-export every changed node and its parent frame in one connection (`npx figwright shot out/check --node <id1> --node <id2>`, or `npx figwright export out/check --page <name>`) and open each PNG. You are done when every image shows the intended edit and no sibling or parent layout shifted.

## Rebuild a web page or Make embed in Figma

Follow [references/import.md](references/import.md). `capture <dir> <url|file>` runs headless automatically without `figwright browser`; capturing a Make embed requires the open Figma file. You are done when both `run` and `parity` exit 0 and you have opened every PNG in `<dir>/out/screens/` and `<dir>/out/parity/` to confirm no block shifted.

## Rules

- **Ask the user before `run --force`.** It overwrites human edits in Figma.
- **One writer per file and tab.** A second `run` or `eval` fails while one is active. Check `doctor` before retrying after a timeout.
- **Check for partial orphans after a throwing `eval`.** Inspect `figma.currentPage.children` and clean up partial nodes before re-running.
- **Keep the debugging browser window visible.** Figma blocks headless browsers with HTTP 403, and Chromium throttles hidden headed tabs.
