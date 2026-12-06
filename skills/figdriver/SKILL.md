---
name: figdriver
description: Drive Figma, FigJam, and Slides files from the terminal with npx figdriver. Use to inspect or find layers, sync design tokens, script Plugin API edits, export PNG/SVG/PDF screenshots, or import web pages and Figma Make embeds into Figma.
---

# figdriver

Run `npx figdriver` (or `pnpm exec`, `yarn`, `bunx`). Flags and examples live in `npx figdriver <command> --help`. Pass `--json` for one JSON object on stdout. Exit 0 means `"ok": true`.

## Connect

1. Run `npx figdriver browser open "<file URL>"`. Ask the user to sign in if prompted. Keep the window visible, since Figma returns 403 to headless browsers and Chromium throttles hidden tabs.
2. Export `FIGDRIVER_FILE="<file URL>"`. Write commands require it.
3. Run `npx figdriver doctor --json`. Ready when `ok` is `true`, `warnings` is empty, and `capabilities.write` is `true`. Ask the user before editing if `users` is non-empty. Pass `--wait` if `writing` is non-null.

## Read, sync tokens, or edit

1. Locate nodes with `find` before `inspect`. `find --component <name>` matches `INSTANCE` nodes only. Find definitions with `--type COMPONENT,COMPONENT_SET --name <name>`. Use `inspect` for the file inventory, `--node <id>` for raw layers, or `--node <id> --compact` for deduplicated, budget-aware Figma-to-code context (if it degrades to `section-plan`, inspect each listed section id with `--compact`).
2. When generating code from Figma, check the repo's existing tokens, components, and icons first before writing new styles or markup, and use `export <out-dir> <id> --images` to extract original uploaded image fills (unless `filtersApplied: true`, where composited `export` preserves color grading).
3. Sync variables with `tokens export` and `tokens import --dry-run`. Read the token rules in [references/recipes.md](references/recipes.md) first.
4. Before an edit, read [references/recipes.md](references/recipes.md) and [references/figma-api.md](references/figma-api.md). Each write command commits one `Cmd+Z` undo step automatically; save a version restore point with `npx figdriver eval -e 'figma.saveVersionHistoryAsync("Before figdriver")'` before large changes.
5. Edit with `npx figdriver eval <file.ts>` or `-e '<code>'`. Use the `fd` helpers listed in `eval --help`.
6. Export each changed node and its parent frame with `export`, then open every PNG. Done when each PNG shows the intended change and no sibling or parent moved. Use `parity <node-id> <ref.png>` to diff against a reference and `audit` to check a page.

## Rebuild a web page or Make embed

Follow [references/import.md](references/import.md). Done when `import run` and `import parity` exit 0 and you have opened every PNG in `<dir>/out/screens/` and `<dir>/out/parity/`.

## Guardrails

- Ask the user before `import run --force`. It overwrites human edits.
- Writes refuse duplicate tabs of one file. Close them with `browser close --duplicates`.
- Use `browser open <url> --new-window` when parallel agents work on different files.
- Use `browser screenshot <out.png>` to see a stuck or view-only tab.
- After a timeout, run `doctor` before retrying.
- After an `eval` throws, remove partial nodes from `figma.currentPage.children` before retrying.
