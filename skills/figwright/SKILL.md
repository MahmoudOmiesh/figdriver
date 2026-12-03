---
name: figwright
description: Drive Figma, FigJam, and Slides files from the terminal with npx figwright. Use to inspect or find layers, sync design tokens, script Plugin API edits, export PNG/SVG/PDF screenshots, or import web pages and Figma Make embeds into Figma.
---

# figwright

Run with `npx figwright` (or `pnpm exec figwright`, `yarn figwright`, `bunx figwright`). Run `npx figwright --help` for commands, flags, node-id formats, and environment variables. Commands listing `--json` print one JSON object on stdout (exit 0 means `"ok": true`) and stream logs to stderr.

## Connect

1. Run `npx figwright browser "<file URL>"` (opens or focuses the URL when running). Ask the user to sign in once if prompted. Keep the window visible: Figma returns 403 to headless browsers and Chromium throttles hidden tabs.
2. Export `FIGWRIGHT_FILE="<file URL or key>"` (required by write commands: `run`, `tokens import`, and `eval` without `--read-only`).
3. Run `npx figwright doctor --json`. Ready when `ok` is `true`, `warnings` is empty, and `capabilities.write` is `true` for edits (`users` lists other active sessions — ask before editing if non-empty; pass `--wait` if `writing` is non-null).

## Inspect, sync tokens, or edit a file

1. Locate targets with `find` first (`find --page <name|id|all> --name <text>` or `find --node <id> --type TEXT,INSTANCE` — prints compact ids, paths, and instance property keys without overflowing output). Use `inspect` for file inventory or narrow `--node <id>` detail (reserve `--include` and `--expand-instances` for specific target nodes, not whole screens).
   - Sync variables with `tokens export <file> --format css|tailwind|dtcg` (or `inspect --css`) and `tokens import <file> --collection <name> --dry-run` before writing.
2. Before any edit:
   - Read [references/recipes.md](references/recipes.md) for `fw` edit helpers and token rules, and [references/figma-api.md](references/figma-api.md) for Plugin API traps.
   - Save a restore point: `npx figwright eval -e 'figma.saveVersionHistoryAsync("Before figwright")'`.
3. Run edits with `npx figwright eval <file.js|file.ts | ->` or `-e '<code>'` (`.ts` files bundle imports and report `.ts` file/line stacks). Use the global `fw` helpers (`fw.find`, `fw.replaceText`, `fw.setProps`, `fw.setSlot`, `fw.placeInstance`, `fw.bindColor`, `fw.mainOf`) instead of hand-rolling raw Plugin API boilerplate.
4. Verify every edit visually: batch-export modified nodes and their parent frame with `shot` or `export` (`--bounds layout` clips shadows; `--format svg|pdf|jpg` changes format), and open every PNG. Done when every PNG matches the intended change with zero sibling or parent shift.
   - Diff any node against a reference PNG with `parity --node <id> --reference <ref.png> [--max-mismatch <pct>]`; audit a hand-authored page with `audit --page <name|id>`.

## Rebuild a web page or Make embed

Read [references/import.md](references/import.md) and follow its workflow. Done when `run` and `parity` exit 0 and every PNG in `<dir>/out/screens/` and `<dir>/out/parity/` has been opened to confirm no layout shift.

## Guardrails

- Ask the user before running `run --force`, which overwrites human edits.
- Manage tabs with `tabs`, `open`, and `close --duplicates` (writes refuse duplicate tabs of one file). Use `open <url> --new-window` when parallel agents work on different files so tabs never throttle each other.
- Pass `--wait` to queue behind another figwright command; run `doctor` before retrying after a timeout.
- After a throwing `eval`, inspect `figma.currentPage.children` and remove partial nodes before retrying.
