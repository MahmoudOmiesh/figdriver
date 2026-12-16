---
name: figdriver
description: Drive Figma, FigJam, and Slides files from the terminal with npx figdriver. Use to inspect or find layers, sync design tokens, edit text, properties or fills, verify changes, script Plugin API edits, export PNG/SVG/PDF screenshots, or import web pages and Figma Make embeds into Figma.
---

# figdriver

Run `npx figdriver` (or `pnpm exec`, `yarn`, `bunx`). Use `npx figdriver <command> --help` or `npx figdriver schema edit text` for JSON usage and flags. Pass `--json` for one JSON object on stdout and progress on stderr. Exit 0 means `"ok": true`. Pass each value flag once unless the schema marks it `multiple`. Pipe large reports to a file before selecting fields.

## Connect

1. Run `npx figdriver browser open "<file URL>"` with the full URL, including `https://`. Ask the user to sign in if prompted. Keep the window visible, since Figma returns 403 to headless browsers and Chromium throttles hidden tabs.
2. Run `export FIGDRIVER_FILE="<file URL>"` or pass `--file` to each command. Use layer URLs from the same file.
3. Run `npx figdriver doctor --json`. Ready when `ok` is `true`, `warnings` is empty, and `capabilities.write` is `true`. Ask the user before editing if `users` is non-empty. Pass `--wait` if `writing` is non-null.

## Edit and verify

After `doctor`, run `npx figdriver find --type FRAME --name "Landing Page" --json`. Check the page and path. If names repeat, narrow with `--page` or `--under`. Substitute the matching ID for `1:20`. Quote nested IDs containing semicolons. Run writes to a file one at a time.

For several exact labels, use one batch. This also checks the page and saves both PNGs. Use a new output directory. In Bash, quote the delimiter to preserve dollar signs.

```sh
npx figdriver edit batch - --verify --out review --json <<'JSON'
{
  "under": "1:20",
  "edits": [
    { "type": "text", "expect": "$29/mo", "value": "$59/mo" },
    { "type": "text", "expect": "Contact sales", "value": "Contact us" }
  ]
}
JSON
```

Alternatively save the JSON and run `npx figdriver edit batch edits.json --verify --out review --json`. Each original label must be unique within the frame. A replacement cannot match another edit’s original label.

For one label, preserve the full requested wording. For example, to change “On” to “Enabled for everyone” in the target frame, run

```sh
npx figdriver edit text --under 1:20 --expect 'On' --value 'Enabled for everyone' --verify --out review --json
```

For a preview, replace `--verify --out review` with `--dry-run`. If several labels match, choose a candidate by path and use `edit text --node '<id>'` with `--expect`. For mixed styles, use `--replace` within one style on an unbound label.

- **Check.** Compare the returned changes with the user’s exact wording. Require `verified: true` for a clean check and open both PNGs when requested. Check clipping and alignment. Verification covers inspected fields on the target page, including component links. Add `--stable-layout` to reject even label resizing or recentering.
- **Recover.** A failed verification leaves edits in place. Read `verification.unexpected`. If `applied` is true or null on failure, check the affected layers before retrying. Consult `code`, `next` and any `completed` operations.
- **Other workflows.** For variant switches and custom edits, save `snapshot before.json` first and run `diff before.json` afterward. `verify before.json --only '<id>'` allows any change inside that subtree and requires at least one. Review the fields yourself. Save separate private snapshots for other pages in scope.

| Task                             | Command after `npx figdriver`                                   |
| -------------------------------- | --------------------------------------------------------------- |
| Keep surrounding text styles     | `edit text --node 1:23 --replace Monthly --value Annual`        |
| Set instance properties together | `edit props --node 1:24 --set 'Price=$59' --set 'Popular=true'` |
| Recolor an unbound solid fill    | `edit fill --selection --color "#635bff"`                       |
| Preview variable changes         | `tokens import tokens.css --dry-run`                            |

## Find and inspect layers

- For known text or names, use `find --under <id> --type TEXT --limit 10` or filter by `--text`, `--name` or `--component`. Choose one scope at most (`--page`, `--all-pages` or `--under`). For definitions use `find --type COMPONENT,COMPONENT_SET --name <name>`.
- For unfamiliar trees, start with `inspect --node <id> --budget-kib 4 --json`. The budget limits `result` to 1–48 KiB and implies `--compact`. For a `section-plan`, inspect relevant IDs or repeat the same query with `--offset <nextOffset>`. Plain `--compact` allows 48 KiB. Use raw `inspect --node <id>` only for narrow targets. Use `inspect` alone for inventory.
- When generating code, reuse the repo's tokens, components and icons. Extract original fills with `export <out-dir> <id> --images`. For `filtersApplied: true`, export the composited node to preserve color grading.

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
