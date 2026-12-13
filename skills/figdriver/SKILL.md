---
name: figdriver
description: Drive Figma, FigJam, and Slides files from the terminal with npx figdriver. Use to inspect or find layers, sync design tokens, edit text, properties or fills, verify changes, script Plugin API edits, export PNG/SVG/PDF screenshots, or import web pages and Figma Make embeds into Figma.
---

# figdriver

Run `npx figdriver` (or `pnpm exec`, `yarn`, `bunx`). Flags and examples live in `npx figdriver <command> --help`. Pass `--json` for one JSON object on stdout and progress on stderr. Exit 0 means `"ok": true`. Pipe large reports to a file before selecting fields.

## Connect

1. Run `npx figdriver browser open "<file URL>"`. Ask the user to sign in if prompted. Keep the window visible, since Figma returns 403 to headless browsers and Chromium throttles hidden tabs.
2. Run `export FIGDRIVER_FILE="<file URL>"` or pass `--file` to each command. Use layer URLs from the same file.
3. Run `npx figdriver doctor --json`. Ready when `ok` is `true`, `warnings` is empty, and `capabilities.write` is `true`. Ask the user before editing if `users` is non-empty. Pass `--wait` if `writing` is non-null.

## Find and inspect layers

- Use `inspect` for the file inventory. To find layers, pass at least one filter to `find` (`--name`, `--type`, `--text` or `--component`). Choose at most one scope (`--page`, `--all-pages` or `--under`).
- `find --component <name>` matches instances. For definitions, use `find --type COMPONENT,COMPONENT_SET --name <name>`.
- Use `inspect --node <id>` for raw layers. Add `--compact` for deduplicated context within 48 KiB. If you get a `section-plan`, inspect the relevant IDs. To list more sections, repeat the original query with `--offset <nextOffset>`.
- When generating code, reuse the repo's tokens, components and icons. Extract original fills with `export <out-dir> <id> --images`. For `filtersApplied: true`, export the composited node to preserve color grading.

## Edit and verify

Find the screen with `find --type FRAME --name "Landing Page"`. Substitute its frame ID for `1:20`. Run writes to the same file **one at a time**. Quote IDs containing semicolons.

```sh
npx figdriver snapshot before.json
npx figdriver export before.png 1:20
npx figdriver edit text --under 1:20 --expect '$29/mo' --value '$59/mo' --json
npx figdriver verify before.json --only 'I1:20;1:24'
npx figdriver export after.png 1:20
```

- **Scope.** `snapshot` covers the current page, including definitions on it. Use a separate `snapshot <new-path> --page <id>` for each other page in scope. Keep snapshots private.
- **Target.** `--under` requires one exact match. For duplicates, use `find --under 1:20 --text '$29/mo'` and pass one `--node`. Preview any edit with `--dry-run`.
- **Verify.** Replace `'I1:20;1:24'` with the quoted `target` from the edit, typically the owning instance for bound text. Repeat `--only` for each subtree that must change and remain present. Omit it to require no changes. Add `--stable-layout` only if even label resizing or recentering should fail.
- **Review.** `verify` includes the diff. Check each reported field, then open both PNGs to check labels, clipping and alignment. Use `diff` alone for a report without assertions.

| Task                             | Command after `npx figdriver`                                   |
| -------------------------------- | --------------------------------------------------------------- |
| Keep surrounding text styles     | `edit text --node 1:23 --replace Monthly --value Annual`        |
| Set instance properties together | `edit props --node 1:24 --set 'Price=$59' --set 'Popular=true'` |
| Recolor an unbound solid fill    | `edit fill --selection --color "#635bff"`                       |
| Preview variable changes         | `tokens import tokens.css --dry-run`                            |

Use the exact `Name#id` from `find` if property names collide. For custom edits with `eval`, read [recipes](references/recipes.md) and [Figma API notes](references/figma-api.md). Before large edits, save a restore point with `npx figdriver eval -e 'figma.saveVersionHistoryAsync("Before figdriver")'`.

Use `audit --ruleset authored` for page and navigation issues. With a reference PNG, run `parity <node-id> <ref.png> --json` and inspect the `hotspot` coordinates. Set `--max-local-mismatch <pct>` to limit differences in any 32×32 area.

## Rebuild a web page or Make embed

Follow [the import guide](references/import.md). Run `import run`, `import audit` and `import parity`. Open the screen exports and the comparison PNGs listed by this run. Check every button label. Without thresholds, a successful parity command only confirms the comparison ran.

## Guardrails

- Ask the user before `import run --force`. It overwrites human edits.
- Writes refuse duplicate tabs of one file. Close them with `browser close --duplicates`.
- Use `browser open <url> --new-window` when parallel agents work on different files.
- Use `browser screenshot <out.png>` to see a stuck or view-only tab.
- A failed or timed-out write may have applied some edits. Wait for `doctor --json` to show no active write. Inspect affected nodes and their parent, then retry only missing changes. Remove only nodes you can identify as created by the failed run.
