---
name: figwright
description: Drive Figma and FigJam files from the terminal with npx figwright. Use to inspect layers, export CSS variables, script Plugin API edits, take screenshots, or import web pages and Figma Make embeds into Figma.
---

# figwright

Invoke the CLI with `npx figwright` (or `pnpm exec figwright`, `yarn figwright`, `bunx figwright`). Run `npx figwright --help` for commands and flags. Commands listing `--json` print one JSON object on stdout where exit 0 means `"ok": true`; parse stdout directly without merging stderr.

## Connect

1. Run `npx figwright browser "<file URL>"` (supports `--json`; opens or focuses the URL when Chromium is already running). If Figma shows a login screen, ask the user to sign in once in that window. Keep the window visible; Figma returns HTTP 403 to headless browsers and Chromium throttles hidden tabs.
2. Export `FIGWRIGHT_FILE="<file URL or key>"` for every command. Write commands (`run`, `eval`) require it.
3. Run `npx figwright doctor --json`. Connection is ready when `ok` is `true` and `warnings` is empty. If `users` lists active collaborators or `writing` is non-null, ask the user before editing.

## Inspect or edit a file

1. Read [references/figma-api.md](references/figma-api.md) before writing any `eval` script.
2. Save a restore point with `npx figwright eval -e 'figma.saveVersionHistoryAsync("Before figwright")'`.
3. Inspect the target with `npx figwright inspect`, `npx figwright inspect --node <id|url> --depth 3`, or `npx figwright inspect --selection` (`--node` accepts `1:23`, `1-23`, or a Figma layer URL with `?node-id=...`; do not combine `--node` and `--selection`).
4. Run edits with `npx figwright eval <script.ts|js>` or pipe stdin via `npx figwright eval -` (`.ts` files and `--bundle` resolve local imports in-process; `--read-only` skips the write lock and `--file` requirement for non-mutating queries without sandboxing mutations; pass `--timeout <seconds>` for long scripts). `console.log` from `eval` and `run` streams to stderr. Consult [references/recipes.md](references/recipes.md) for tested edit patterns and `--css` token export rules.
5. Batch-export every modified node and its parent frame (`npx figwright shot out/check --node <id1> --node <id2>`, `npx figwright shot out/check --selection`, or `npx figwright export out/check --page <name|id>`) and open every PNG (`shot --json` includes `screens` mapping each node name and id to its PNG path). Done when every PNG shows the intended change and no sibling or parent layout shifted.

## Rebuild a web page or Make embed

Read [references/import.md](references/import.md) and follow its workflow. Done when both `run` and `parity` exit 0 and you have opened every PNG in `<dir>/out/screens/` and `<dir>/out/parity/` to confirm no section shifted.

## Guardrails

- Ask the user before running `run --force`, which overwrites human edits in Figma.
- One write runs per tab at a time. Run `doctor` before retrying after a timeout.
- After a throwing `eval`, inspect `figma.currentPage.children` and remove partial nodes before retrying.
