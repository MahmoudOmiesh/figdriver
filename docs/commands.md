# figdriver commands

Run `npx figdriver <command> --help` for examples and defaults. Use [the quick start](https://github.com/MahmoudOmiesh/figdriver#try-it) for your first import.

| Command    | What it does                                                                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `browser`  | Open, list, screenshot or close tabs and stop the browser                                                                                                |
| `doctor`   | Check file access, active editors and writes in progress                                                                                                 |
| `schema`   | Show commands, flags, examples and result codes as JSON, offline                                                                                         |
| `import`   | Capture a web page, preview components, build editable layers and check the result                                                                       |
| `find`     | Locate layers by name, type, text or component                                                                                                           |
| `inspect`  | Read the file inventory, a layer tree or compact design context                                                                                          |
| `tokens`   | Import or export variables as CSS, Tailwind `@theme` or DTCG JSON                                                                                        |
| `edit`     | Preview, apply and verify changes to labels, instance properties and solid fills                                                                         |
| `snapshot` | Save a page or subtree for comparison                                                                                                                    |
| `diff`     | List changed layers and fields since a snapshot                                                                                                          |
| `verify`   | Check for unexpected or missing changes since a snapshot                                                                                                 |
| `eval`     | Run Plugin API JavaScript or TypeScript with [`fd` helpers](https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/references/recipes.md) |
| `export`   | Save PNG, SVG, PDF or JPG files, or extract original image fills with `--images`                                                                         |
| `parity`   | Compare a rendered node with a reference PNG                                                                                                             |
| `audit`    | Check styles, color bindings, layout and navigation                                                                                                      |

## Connect to a file

Use Node.js 22.1 or later and a Chromium-based browser. Copy the full URL of a file you can edit, including `https://`.

```bash
export FIGDRIVER_FILE="<Figma file URL>"
npx figdriver browser open "$FIGDRIVER_FILE"
```

Sign in to Figma once in that window. Keep the file open and visible. Check access before writing.

```bash
npx figdriver doctor --json
```

Check that `capabilities.write` is true and `warnings` is empty. Coordinate with other editors if `users` lists anyone. Run one write at a time. If `writing` is set, wait for it to finish or pass `--wait`. Writes refuse duplicate tabs. Use `browser tabs` to list them and `browser close --duplicates` to close the extras.

For a new draft, run `npx figdriver browser open https://www.figma.com/design/new --new-window`. Use `npx figdriver browser tabs` to find the new file key and set `FIGDRIVER_FILE` to that key.

Once the file is open, `--file` and `FIGDRIVER_FILE` accept its URL or key. Layer links must belong to that file. Reads and edit previews can select an open file from a layer link, including one in a batch. Writes always require an explicit file.

You can also inspect, edit and verify FigJam and Slides files. Check `doctor` for the operations the current editor supports.

### Choose a layer

Use an ID like `1:23`, a layer link or a path of layer names on the current page like `"Settings / Team"`. Paths run from outer to inner and may skip levels. Quote nested IDs like `'I1:20;1:24'`.

- If a literal name and a path match different layers, use an ID. A name like `2024-12` reads as an ID, so include its parent in the path.
- Use IDs or layer links for `parity`, `verify --only` and `import capture --embed`. These don't accept paths.

### Flags and JSON

`npx figdriver schema` lists commands and explains each result code under `codes`. Run `npx figdriver schema edit text` for one command's flags. `npx figdriver schema edit batch` includes a sample object in `commands[0].inputExample`.

Pass each value flag once unless the schema marks it `multiple`. You can repeat `--node` on `inspect` and `export`, `--set` on `edit props` and `--only` on `verify`.

With `--json`, stdout contains one [typed result](https://github.com/MahmoudOmiesh/figdriver/blob/main/cli/result.ts) and stderr carries progress. Exit 0 means `"ok": true`. On exit 1, read `code`, `error` and `next` when present.

## Import a web page

Only import pages you own or have permission to use. Start with a fresh directory. Capture and preview work without Figma. Before `import run`, connect to a Figma Design file with room for one temporary page.

```bash
npx figdriver import capture ./landing https://example.com
npx figdriver import outline ./landing
npx figdriver import preview ./landing
npx figdriver import run ./landing
npx figdriver import audit ./landing
npx figdriver import parity ./landing
```

### Capture and preview

`import capture` takes a URL or local HTML file. It saves the page, assets, a reference image in `ref/page.png` and a starter spec in `index.ts`. The spec groups repeated elements that can share a component and sets variants and default labels. Run it unchanged or edit the names and matching rules. For TypeScript types, run `npm install -D figdriver`.

To capture part of a page, find it in `import outline`. Pass its selector or a CSS selector that matches one visible element to `--root`. Use a new folder because recapturing keeps the existing spec. Here's how the demo captures the shadcn/ui dashboard. [Example license](https://github.com/MahmoudOmiesh/figdriver/blob/main/docs/SHADCN-LICENSE)

```bash
npx figdriver import capture ./dashboard https://ui.shadcn.com/examples/dashboard \
  --root '[data-slot=sidebar-wrapper]' --viewport 1728x1100
```

`import preview` regenerates `assets.gen.ts` and runs the bundled spec in a blank browser tab. Only run specs you trust. It lists components, instance counts, variants and default labels. If cards differ because a label wraps, try a wider viewport like the one above.

`PREVIEW_FAILED` (exit 1) means the spec would leave a draft. Check `gaps` for elements that can't be instances and `problems` for missing labels or unmatched content. Preview again after changing the spec.

### Build and review

`import run` builds on the current page or the page named by `--page`. It audits the result and exports screens to `out/screens/`. Use `import audit` to check again and `import parity` to compare each section with the page.

- Review warnings for missing fonts and media. The importer uses the captured family when available and falls back to Inter. Check `built.textMismatches` for text that wraps differently or sits more than 4 px from its place in its section.
- Capture records moving canvases as 5-second WebM clips. If Figma can't add a video fill, the import keeps a still image.
- A clean rerun replaces unedited output with the same design name on the same page if all external references can move to the new layers. Otherwise it leaves a draft for review. `--force` can overwrite human edits. Fallbacks, lost content and audit failures still leave a draft.
- For offline use, `import plugin ./landing` builds a script and a development plugin and prints their paths.

See the [import guide](https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/references/import.md) for responsive captures, Figma Make embeds, components, themes, masks and media.

## Edit and verify

Preview a price change under a frame named Landing Page. In Bash, single quotes keep the dollar signs literal.

```bash
npx figdriver edit text --under "Landing Page" --expect '$29/mo' --value '$59/mo' --dry-run --json
```

Use the preview's `node` ID in place of `1:23` below. This keeps a page switch from redirecting the edit. Keep `--expect` so the full original text must still match.

```bash
npx figdriver edit text --node 1:23 --expect '$29/mo' --value '$59/mo' --verify --out review --json
```

Check `review/before.png` and `review/after.png` for clipping and alignment. Use a new directory each time. For a retry, keep the original ID and `--expect`. If the price already reads `$59/mo`, the result is `outcome: "unchanged"`. Figma may rename the layer when the text changes. A search under a frame that no longer contains the original label returns `TARGET_NOT_FOUND`.

### Substrings, properties and fills

```bash
npx figdriver edit text --node 1:23 --replace Monthly --value Annual
npx figdriver edit props --node 1:24 --set 'Price=$59/mo' --set 'Popular=true'
npx figdriver edit fill --selection --color "#635bff"
```

- `--replace` changes one unique substring and preserves surrounding styles. The replacement must stay within one style. If the result still contains the search text, include the full original label with `--expect`. For example, replacing `Pay` with `Pay now` could otherwise add another `now` on a retry.
- Editing a label bound to an instance property updates that property. For `edit props`, use a unique name or the exact `Name#id` from `find`. For variant switches, use a separate snapshot and diff. `--verify` refuses them.
- A fill must be a single unbound solid color. Quote the six-digit hex value. The edit preserves opacity.

### Change several labels together

To change the price and button label in one undo step, pass a batch on stdin. The quoted delimiter keeps dollar signs literal in Bash.

```bash
npx figdriver edit batch - --verify --out review-batch --json <<'JSON'
{
  "under": "Landing Page",
  "edits": [
    { "type": "text", "expect": "$29/mo", "value": "$59/mo" },
    { "type": "text", "expect": "Contact sales", "value": "Contact us" }
  ]
}
JSON
```

You can also save the JSON as `edits.json` and preview before applying. Both forms accept the same input and run the same checks. Use a new review directory each time.

```bash
npx figdriver edit batch edits.json --dry-run
npx figdriver edit batch edits.json --verify --out review-batch --json
```

- Give `under` a layer ID, link or path. Each scoped `expect` must match exactly one original label. Use distinct, nonempty labels.
- For repeated labels, give the edit its own `node`, such as `"Profile / Shipping / Link"`. This resolves independently of `under`. Omit `under` when every edit has a node.
- No replacement can match another scoped edit's original label. To swap two labels, identify both by ID.

The batch checks every target before writing. If Figma interrupts the write, some changes may remain.

### Read the result

`--verify` checks the inspected fields on every layer of the target page, including the requested text and bound property values.

A changed label can resize on its auto-sizing axes and shift to maintain alignment. Auto layout can resize a parent in the same direction as its children. Along a row or column the check adds up their size changes. Across that axis it uses the largest change. Child movement must stay within these bounds.

`verification.reflow` lists accepted auto layout changes. Review wrapping and grids visually. Add `--stable-layout` to reject resizing, recentering and reflow.

| JSON result                                   | What to do                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `verified: true`                              | The page matches the expected result. `outcome: "unchanged"` means the value was already present.  |
| `VERIFICATION_FAILED`                         | Review `verification.unexpected`. The command exits 1 and leaves changes in place.                 |
| `AMBIGUOUS_TARGET` or `TARGET_NOT_FOUND`      | Check up to ten candidates. Retry with an ID or longer path, or use `find` if none match.          |
| `STALE_VALUE`                                 | The label no longer reads `--expect`. Nothing changed. Ask before overwriting someone else's text. |
| `BOUND_VALUE`                                 | The value uses a variable or style. Check the binding before changing it.                          |
| `OUTPUT_FAILED`                               | The edit succeeded but saving the output failed. Don't repeat the edit.                            |
| Error with `applied: true` or `applied: null` | Inspect the file before retrying. An interrupted batch may list `completed` operations.            |

`verification.changes` compares the page before and after the write. `verification.unexpected` shows where the result differs from the request. Each list shows up to 50 layers. `total`, `unexpectedCount` and `reflowCount` cover the whole page.

For visual review, add `--out <new-dir>` to `--verify`. The images show the smallest layer containing the scope and all targets. That can be the `--under` frame, the direct target, the owning instance for a bound label or a common ancestor for a batch.

## Compare separate operations

Save a snapshot before a variant switch or custom edit. Afterward, use `diff` to list changes or `verify` to enforce an expectation. This example expects a change under `1:23` and nowhere else.

```bash
npx figdriver snapshot before.json
# Make the change in Figma.
npx figdriver diff before.json
npx figdriver verify before.json --only 1:23
```

- `snapshot` saves the current page by default. Choose `--page` or `--node` to change the scope. Use a new path and keep the file private. It contains design data and cannot restore the file.
- `diff` reports changes and still exits 0. `verify before.json` expects no changes. Repeat `--only` for each subtree that must change and remain present. Everything else in the snapshot must stay unchanged. Add `--stable-layout` to reject even a resized or recentered label. `--limit` affects only the listing.
- Review the fields that changed inside each allowed subtree. Comparisons cover inspected layer data, including text runs, component links and positions rounded to 0.01 px. They cannot rule out changes to variable definitions, omitted fields or rendered pixels.
- An interrupted `eval` write reports `WRITE_UNCERTAIN` with `applied: null`. If a write fails, run `doctor --json`, wait for any active write to finish and inspect the affected layers before retrying.

## Inspect large files

Use `find --under "Landing Page" --type TEXT --limit 10` for labels. `--text` matches what a layer reads and `--name` matches its layer name. When one finds nothing but the other would, a warning gives that command. For an unfamiliar tree, start with a compact inspection.

```bash
npx figdriver inspect --node "Landing Page" --budget-kib 4 --json
```

- `--budget-kib` implies `--compact` and takes an integer from 1 to 48. The cap applies to the UTF-8 JSON in `result`. File and page metadata add a little more. Plain `--compact` keeps its 48 KiB limit. Raw `--json` without either flag can return the entire requested tree.
- A `layout-only` result omits appearance. For a `section-plan`, inspect an individual ID or repeat the same query and budget with `--offset <nextOffset>`. Use `--include prototype` to see nested actions in `conditionalBlocks`.

## Compare images

```bash
npx figdriver parity 1:23 ref/expected.png --max-mismatch 2 --max-local-mismatch 50 --json
```

`parity` and `import parity` accept percentage limits. This example allows up to 2% overall and 50% in the worst 32×32 area. JSON mismatch values are fractions, so `0.02` means 2%. Without limits, success means the comparison ran. Open the PNGs listed in `files` to check the result.

## Stability

figdriver has followed semantic versioning since 1.0. Breaking changes to any of the following require a major release.

- Command names, flags and arguments listed by `npx figdriver schema`.
- `--json` results as typed in [cli/result.ts](https://github.com/MahmoudOmiesh/figdriver/blob/main/cli/result.ts). Minor versions may add fields and codes, but never remove or rename them or change their meaning.
- Exit codes. Exit 0 means `"ok": true`. Exit 1 means `"ok": false` with a `code` listed by `schema`.
- The import spec types exported from `figdriver` and the `figdriver/1` snapshot format.

Human-readable output, `--help` wording, the layer IDs Figma assigns and the `fd` helpers inside `eval` may change in any release. Scripts should read `--json`.
