---
name: figwright
description: Drive Figma, FigJam, and Slides files from the terminal with npx figwright. Use to inspect or find layers, export or import design tokens, script Plugin API edits, take screenshots, or import web pages and Figma Make embeds into Figma.
---

# figwright

Invoke the CLI with `npx figwright` (or `pnpm exec figwright`, `yarn figwright`, `bunx figwright`). Run `npx figwright --help` for commands, flags, node-id formats, `eval` scoping/bundling, and environment variables. Commands listing `--json` print one JSON object on stdout (exit 0 means `"ok": true`) and stream logs to stderr; parse stdout directly.

## Connect

1. Run `npx figwright browser "<file URL>"` (supports `--json`; opens or focuses the URL when Chromium is already running). If Figma shows a login screen, ask the user to sign in once. Keep the window visible: Figma returns HTTP 403 to headless browsers and Chromium throttles hidden tabs.
2. Export `FIGWRIGHT_FILE="<file URL or key>"`. Write commands (`run`, and `eval` without `--read-only`) require it.
3. Run `npx figwright doctor --json`. Ready when `ok` is `true` and `warnings` is empty (`me` is this browser's account; `users` lists other active sessions). If `users` is non-empty, ask the user before editing. If `writing` is non-null, pass `--wait` or wait until `doctor` clears it. `capabilities` says what the editor allows (`write` is false in Dev Mode); a `pages` warning means `run` needs a spare page on Figma's Starter plan.

## Inspect or edit a file

1. Inspect the target first: `npx figwright inspect` (inventory), `npx figwright inspect --page <name|id> --depth 2`, `npx figwright inspect --node <id|url> --depth 3`, `npx figwright inspect --selection`, or `npx figwright inspect --css tokens.css`. Add `--include prototype,handoff,variables,text-runs,grids,vectors` (or `all`) for those fields and `--expand-instances` to descend into instances. Locate layers with `npx figwright find --name <text> --type TEXT,INSTANCE --text <text> --component <name> [--page <name|id|all>]`. Use `npx figwright eval --read-only` for custom queries.
   - Export variables with `npx figwright tokens export <file> --format css|tailwind|dtcg [--collection <name|id>] [--strict]`. Import with `npx figwright tokens import <file.css|file.json> --collection <name> --dry-run` first, then without `--dry-run` (a write: needs `FIGWRIGHT_FILE`).
2. Before any edit:
   - Read [references/figma-api.md](references/figma-api.md) for Plugin API traps and [references/recipes.md](references/recipes.md) for tested edit patterns and `--css` rules.
   - Save a restore point: `npx figwright eval -e 'figma.saveVersionHistoryAsync("Before figwright")'`.
3. Run edits with `npx figwright eval <script.js>`, `npx figwright eval -`, or `npx figwright eval -e '<code>'` (top-level `await`/`return` work directly in plain JS), or `npx figwright eval <script.ts>` with `export default async function () { ... }` when bundling local imports (errors point at the `.ts` file and line). Prefer the `fw` helpers ([references/recipes.md](references/recipes.md#fw-helpers)) for text, instance, slot, and color-binding edits.
4. Batch-export every modified node and its parent frame (`npx figwright shot out/check --node <id1> --node <id2>`, `npx figwright shot out/check --selection`, or `npx figwright shot out/check --page <name|id>`) and open every PNG (`shot --json` maps each node to its file in `screens`). `--bounds layout` clips exports to each node's box; `--format svg|pdf|jpg` changes the file type. Done when every PNG matches the intended change with no unintended sibling or parent shift.
   - To check a node against a reference image, run `npx figwright parity --node <id> --reference <ref.png> [--max-mismatch 2]` and open the triptych in `out/parity/`.
   - Run `npx figwright audit --page <name|id>` to check a hand-authored page for unstyled text, detached instances, raw token colors, and broken prototype links.

## Rebuild a web page or Make embed

Read [references/import.md](references/import.md) and follow its workflow. Done when both `run` and `parity` exit 0 and you have opened every PNG in `<dir>/out/screens/` and `<dir>/out/parity/` to confirm no section shifted.

## Guardrails

- Ask the user before running `run --force`, which overwrites human edits in Figma.
- Manage tabs with `tabs`, `open`, and `close --duplicates` (write commands refuse when the same file is open in multiple tabs). When several agents share the browser, open each file with `open <url> --new-window` so no tab hides and throttles another.
- One write runs per tab at a time. Pass `--wait` to queue behind another running figwright command, and run `doctor` before retrying after a timeout.
- After a throwing `eval`, inspect `figma.currentPage.children` and remove partial nodes before retrying.
