---
name: figdriver
description: Drive Figma, FigJam, and Slides files from the terminal with npx figdriver. Use to inspect or find layers, sync design tokens, edit text, properties or fills, verify changes, script Plugin API edits, export PNG/SVG/PDF screenshots, or import web pages and Figma Make embeds into Figma.
---

# figdriver

Run `npx figdriver` (or `pnpm exec`, `yarn`, `bunx`). Use `npx figdriver <command> --help` or `npx figdriver schema edit text` for JSON usage and flags. Pass `--json` for one JSON object on stdout and progress on stderr. Exit 0 means `"ok": true`. On exit 1, read `code`, `error` and `next`. `npx figdriver schema` explains every code. Pass each value flag once unless the schema marks it `multiple`. Pipe large reports to a file before selecting fields.

## Connect

1. Run `npx figdriver browser open "<file URL>"` with the full URL, including `https://`. Ask the user to sign in if prompted. Keep the window visible, since Figma returns 403 to headless browsers and Chromium throttles hidden tabs. For a new draft, open `https://www.figma.com/design/new` with `--new-window` and run `browser tabs` until the new file's key appears.
2. Run `export FIGDRIVER_FILE="<file URL>"` or pass `--file` to each command. Use layer URLs from the same file.
3. Run `npx figdriver doctor --json`. Ready when `ok` is `true`, `warnings` is empty, and `capabilities.write` is `true`. Ask the user before editing if `users` is non-empty. Pass `--wait` if `writing` is non-null.

## Edit and verify

Name layers by id (`1:20`), layer link, or a path of layer names on the current page such as `"Checkout / Summary"`. Paths go from outer to inner and may skip levels. If a literal name and a path match different layers, use an id. After a preview, write with the returned `node` id and the original `--expect` so a page switch cannot redirect the edit. Quote ids containing semicolons. Run writes to a file one at a time.

Copy the requested wording exactly, including punctuation and case. For several labels in one frame, use one batch. It checks every target first, writes in one undo step, checks the whole page and saves before and after PNGs. Use a new output directory. In Bash, quote the delimiter to keep `$` literal.

```sh
npx figdriver edit batch - --verify --out review --json <<'JSON'
{
  "under": "Checkout",
  "edits": [
    { "type": "text", "expect": "Pay now", "value": "Place order" },
    { "type": "text", "expect": "Ships in 3 days", "value": "Ships tomorrow" }
  ]
}
JSON
```

When a label repeats, give that edit `"node": "<id or path>"`, as in `{ "type": "text", "node": "Profile / Shipping / Link", "expect": "Edit", "value": "Change address" }`. An explicit `node` resolves independently of `under`. Omit `under` when every edit has a node. A preview can select the file from a layer link in the batch. Writes require an explicit file. If a replacement matches another scoped edit’s original label, give both edits ids.

For one label, run `npx figdriver edit text --under "Checkout" --expect 'Pay now' --value 'Place order' --verify --json`. `--expect` is the label's full current text. A missing scoped label returns `TARGET_NOT_FOUND`. A stale value on a specific node returns `STALE_VALUE`. For `--replace`, include `--expect` when the result would still contain the search text. Preview with `--dry-run` instead of `--verify`.

Read the JSON result.

- `ok: true` and `verified: true` mean the page matches the request. `outcome` is `applied`, or `unchanged` when the text was already right. Retry with the original id and full `--expect`. A path can change with the text. If a scoped retry returns `TARGET_NOT_FOUND`, inspect the candidate before assuming the edit succeeded.
- `verification.reflow` lists layers auto layout moved or resized because a label changed length, such as a parent chip growing. Fixed text dimensions must stay unchanged. Accepted shifts are bounded by the size changes on each axis. Check unexpected shifts visually, especially for wrapping or grids. Report movement when asked. Use `reflowCount` for the full count.
- `VERIFICATION_FAILED` (exit 1) means the edit stayed applied but something else changed. Read `verification.unexpected` and report it. Do not undo or retry.
- `AMBIGUOUS_TARGET` or `TARGET_NOT_FOUND` lists `candidates` with ids and paths. Pick one and retry with its id or a longer path.
- `BOUND_VALUE` means a fill or text uses a variable or style. Leave it and report the binding.
- With `applied: true` or `null` on an error, check the affected layers before retrying. Retry only missing changes.

When the user asks for screenshots, the `--out` directory holds `before.png` and `after.png` of the smallest layer that holds the batch scope and every edited layer. If the user asked about a larger frame, run `export` on that frame before and after the edit. Open both before starting the next edit.

| Task                             | Command after `npx figdriver`                                       |
| -------------------------------- | ------------------------------------------------------------------- |
| Keep surrounding text styles     | `edit text --under Plans --replace Monthly --value Weekly --verify` |
| Set instance properties together | `edit props --node 1:24 --set 'Label=Buy' --set 'Primary=true'`     |
| Recolor an unbound solid fill    | `edit fill --node "Header / Logo" --color "#635bff" --verify`       |
| Check before a fill edit         | `edit fill --node 1:25 --color "#635bff" --dry-run`                 |
| Preview variable changes         | `tokens import tokens.css --dry-run`                                |

For variant switches and custom edits, save `snapshot before.json` first and run `diff before.json` afterward. `verify before.json --only '<id>'` allows any change inside that subtree. Save separate snapshots for other pages in scope.

## Find and inspect layers

- For known text or names, use `find --under <layer> --type TEXT --limit 10` or filter by `--text` (what it reads), `--name` (its layer name) or `--component`. An empty result may carry a warning with the command that finds it by the other field. Choose one scope at most (`--page`, `--all-pages` or `--under`). For definitions use `find --type COMPONENT,COMPONENT_SET --name <name>`.
- For unfamiliar trees, start with `inspect --node <layer> --budget-kib 4 --json`. The budget limits `result` to 1–48 KiB and implies `--compact`. For a `section-plan`, inspect relevant IDs or repeat the same query with `--offset <nextOffset>`. Plain `--compact` allows 48 KiB. Use raw `inspect --node <id>` only for narrow targets. Use `inspect` alone for inventory.
- When generating code, reuse the repo's tokens, components and icons. Extract original fills with `export <out-dir> <id> --images`. For `filtersApplied: true`, export the composited node to preserve color grading.

Use the exact `Name#id` from `find` if property names collide. For custom edits with `eval`, read [recipes](references/recipes.md) and [Figma API notes](references/figma-api.md). Before large edits, save a restore point with `npx figdriver eval -e 'figma.saveVersionHistoryAsync("Before figdriver")'`.

Use `audit --ruleset authored` for page and navigation issues. With a reference PNG, run `parity <node-id> <ref.png> --json` and inspect the `hotspot` coordinates. Set `--max-local-mismatch <pct>` to limit differences in any 32×32 area.

## Rebuild a web page or Make embed

A URL and a Figma file are enough. Do not ask the user for a spec, a selector or a snapshot. Follow [the import guide](references/import.md).

1. If the user wants one part of the page, capture the page, find that part in `import outline`, and capture it again into a new folder with `--root`.
2. Run `import preview`. If elements that a person would edit together, such as metric cards, cannot share a component, capture again with a wider `--viewport`. Rename components in the starter `index.ts` after what they show, such as `Metric Card`, and preview again.
3. Run `import run`, `import audit` and `import parity`.
4. Open the screen exports and the comparison PNGs listed by this run. Check every button label and read `built.textMismatches`. Without thresholds, a successful parity command only confirms the comparison ran.

## Guardrails

- Ask the user before `import run --force`. It overwrites human edits.
- Writes refuse duplicate tabs of one file. Close them with `browser close --duplicates`.
- Use `browser open <url> --new-window` when parallel agents work on different files.
- Use `browser screenshot <out.png>` to see a stuck or view-only tab.
- A failed or timed-out write may have applied some edits. Treat `WRITE_UNCERTAIN` on `eval` the same way. Wait for `doctor --json` to show no active write. Inspect affected nodes and their parent, then retry only missing changes. Remove only nodes you can identify as created by the failed run.
