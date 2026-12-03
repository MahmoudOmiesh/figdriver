---
name: figwright
description: Drive Figma, FigJam, and Slides files from the terminal with npx figwright. Use to inspect or find layers, sync design tokens, script Plugin API edits, export PNG/SVG/PDF screenshots, or import web pages and Figma Make embeds into Figma.
---

# figwright

Run `npx figwright` (or `pnpm exec`, `yarn`, `bunx`). Flags and examples live in `npx figwright <command> --help`. Pass `--json` for one JSON object on stdout. Exit 0 means `"ok": true`.

## Connect

1. Run `npx figwright browser open "<file URL>"`. Ask the user to sign in if prompted. Keep the window visible, since Figma returns 403 to headless browsers and Chromium throttles hidden tabs.
2. Export `FIGWRIGHT_FILE="<file URL>"`. Write commands require it.
3. Run `npx figwright doctor --json`. Ready when `ok` is `true`, `warnings` is empty, and `capabilities.write` is `true`. Ask the user before editing if `users` is non-empty. Pass `--wait` if `writing` is non-null.

## Read, sync tokens, or edit

1. Locate nodes with `find` before `inspect`. `find --component <name>` matches `INSTANCE` nodes only. Find definitions with `--type COMPONENT,COMPONENT_SET --name <name>`. Use `inspect` for the file inventory or one `--node <id>`.
2. Sync variables with `tokens export` and `tokens import --dry-run`. Read the token rules in [references/recipes.md](references/recipes.md) first.
3. Before an edit, read [references/recipes.md](references/recipes.md) and [references/figma-api.md](references/figma-api.md). Save a restore point with `npx figwright eval -e 'figma.saveVersionHistoryAsync("Before figwright")'`.
4. Edit with `npx figwright eval <file.ts>` or `-e '<code>'`. Use the `fw` helpers listed in `eval --help`.
5. Export each changed node and its parent frame with `export`, then open every PNG. Done when each PNG shows the intended change and no sibling or parent moved. Use `parity <node-id> <ref.png>` to diff against a reference and `audit` to check a page.

## Rebuild a web page or Make embed

Follow [references/import.md](references/import.md). Done when `import run` and `import parity` exit 0 and you have opened every PNG in `<dir>/out/screens/` and `<dir>/out/parity/`.

## Guardrails

- Ask the user before `import run --force`. It overwrites human edits.
- Writes refuse duplicate tabs of one file. Close them with `browser close --duplicates`.
- Use `browser open <url> --new-window` when parallel agents work on different files.
- Use `browser screenshot <out.png>` to see a stuck or view-only tab.
- After a timeout, run `doctor` before retrying.
- After an `eval` throws, remove partial nodes from `figma.currentPage.children` before retrying.
