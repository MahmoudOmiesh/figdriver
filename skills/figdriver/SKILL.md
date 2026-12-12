---
name: figdriver
description: Drive Figma, FigJam, and Slides files from the terminal with npx figdriver. Use to inspect or find layers, sync design tokens, script Plugin API edits, export PNG/SVG/PDF screenshots, or import web pages and Figma Make embeds into Figma.
---

# figdriver

Run `npx figdriver` (or `pnpm exec`, `yarn`, `bunx`). Flags and examples live in `npx figdriver <command> --help`. Pass `--json` for one JSON object on stdout and progress on stderr. Exit 0 means `"ok": true`. Pipe large reports to a file before selecting fields.

## Connect

1. Run `npx figdriver browser open "<file URL>"`. Ask the user to sign in if prompted. Keep the window visible, since Figma returns 403 to headless browsers and Chromium throttles hidden tabs.
2. Export `FIGDRIVER_FILE="<file URL>"`. Write commands require it.
3. Run `npx figdriver doctor --json`. Ready when `ok` is `true`, `warnings` is empty, and `capabilities.write` is `true`. Ask the user before editing if `users` is non-empty. Pass `--wait` if `writing` is non-null.

## Find and inspect layers

- Use `inspect` for the file inventory. To find layers, pass at least one filter to `find` (`--name`, `--type`, `--text` or `--component`). Choose at most one scope (`--page`, `--all-pages` or `--under`).
- `find --component <name>` matches instances. For definitions, use `find --type COMPONENT,COMPONENT_SET --name <name>`.
- Use `inspect --node <id>` for raw layers. Add `--compact` for deduplicated context within 48 KiB. If you get a `section-plan`, inspect the relevant IDs. To list more sections, repeat the original query with `--offset <nextOffset>`.
- When generating code, reuse the repo's tokens, components and icons. Extract original fills with `export <out-dir> <id> --images`. For `filtersApplied: true`, export the composited node to preserve color grading.

## Edit and verify

1. Read [recipes](references/recipes.md) and the [Figma API notes](references/figma-api.md) before editing. For variables, use `tokens export` and preview changes with `tokens import --dry-run`.
2. Each write command creates one undo step. Before large edits, save a restore point with `npx figdriver eval -e 'figma.saveVersionHistoryAsync("Before figdriver")'`.
3. Edit with `npx figdriver eval <file.ts>` or `-e '<code>'`. See `eval --help` for the `fd` helpers.
4. Export each changed node and its parent frame. Open the PNGs and check labels, sibling positions and parent bounds. Use `audit --ruleset authored` to check the page and conditional navigation targets.
5. With a reference, run `parity <node-id> <ref.png> --json`. Use `hotspot` coordinates to locate the largest local difference in the comparison image. Set `--max-local-mismatch <pct>` to limit changes in any 32×32 area.

## Rebuild a web page or Make embed

Follow [the import guide](references/import.md). Run `import run`, `import audit` and `import parity`. Open the screen exports and the comparison PNGs listed by this run. Check every button label. Without thresholds, a successful parity command only confirms the comparison ran.

## Guardrails

- Ask the user before `import run --force`. It overwrites human edits.
- Writes refuse duplicate tabs of one file. Close them with `browser close --duplicates`.
- Use `browser open <url> --new-window` when parallel agents work on different files.
- Use `browser screenshot <out.png>` to see a stuck or view-only tab.
- After a timeout, run `doctor` before retrying.
- A failed `eval` may have applied some edits. Wait for `doctor --json` to show no active write. Inspect affected nodes and their parent, then retry only missing changes. Remove only nodes you can identify as created by the failed run.
