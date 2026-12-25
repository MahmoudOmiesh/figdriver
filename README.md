# figdriver

[![npm version](https://img.shields.io/npm/v/figdriver)](https://www.npmjs.com/package/figdriver)
[![CI](https://github.com/MahmoudOmiesh/figdriver/actions/workflows/check.yml/badge.svg)](https://github.com/MahmoudOmiesh/figdriver/actions/workflows/check.yml)
[![node](https://img.shields.io/node/v/figdriver)](https://nodejs.org)
[![license](https://img.shields.io/npm/l/figdriver)](https://github.com/MahmoudOmiesh/figdriver/blob/main/LICENSE)

Turn a live web page into editable Figma components with a coding agent. You can also inspect, edit and verify Figma, FigJam and Slides files from the terminal.

> Use figdriver to rebuild the dashboard at https://ui.shadcn.com/examples/dashboard as editable components in a new Figma draft. Leave out the site around it.

[![Figma export of the shadcn/ui dashboard with four metric cards, a visitor chart and a document table](https://raw.githubusercontent.com/MahmoudOmiesh/figdriver/main/docs/shadcn-dashboard.png)](#rebuild-a-web-page-in-figma)

In this [shadcn/ui example](https://ui.shadcn.com/examples/dashboard), all four metric cards are instances of one component. Changing its fill updated all four cards without moving any layers. The agent used a 1728 px browser width so the labels fit on one line. [Rebuild a page](#rebuild-a-web-page-in-figma) · [Example license](https://github.com/MahmoudOmiesh/figdriver/blob/main/docs/SHADCN-LICENSE)

figdriver runs the Plugin API in a signed-in Chromium tab over the Chrome DevTools Protocol. You need Node.js 22.1+, a Chromium-based browser and edit access to the file. No API token, paid plan, MCP server or published plugin is required.

## Use with a coding agent

Install the [agent skill](https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/SKILL.md) with [skills.sh](https://skills.sh).

```bash
npx skills add MahmoudOmiesh/figdriver
```

Use the dashboard prompt above to start a new draft. To edit an existing file, give your agent the file URL and a specific change.

> Use figdriver on <file URL>. On the Landing Page screen, change the Pro price from “$29/mo” to “$59/mo”. Keep the card linked to its component. Verify the rest of the page stayed unchanged and check the exported screen.

## Quick start

Use the full Figma URL for `browser open`. Sign in once in the browser window, then confirm access. Once the file is open, `--file` and `FIGDRIVER_FILE` also accept its key.

```bash
export FIGDRIVER_FILE="<file URL>"
npx figdriver browser open "$FIGDRIVER_FILE"
npx figdriver doctor
```

Name the frame by its layer path. The first command previews the edit. The second applies it and checks the whole page.

```bash
npx figdriver edit text --under "Landing Page" --expect '$29/mo' --value '$59/mo' --dry-run
npx figdriver edit text --under "Landing Page" --expect '$29/mo' --value '$59/mo' --verify --out review --json
```

Open `review/before.png` and `review/after.png` to check clipping and alignment. Use a new directory for each run. If several labels or frames match, the error lists candidates with ids and paths. Retry with a longer path or a quoted id. Keep `--expect` to protect against stale text. For a retry, use the original layer id and `--expect`. If the result is already there, the command reports `outcome: "unchanged"`. A path may stop matching if Figma renames the label. A scoped search with no matching original label returns `TARGET_NOT_FOUND`.

For a substring edit, pass the full original label with `--expect` if the result would still contain the search text. For example, replacing `bil` with `bi` in `billing` leaves another `bil` in `biling`. Without the guard, figdriver refuses that edit before writing.

## Commands

Run `npx figdriver <command> --help` for examples. For machine-readable usage, run `npx figdriver schema` to list commands or `npx figdriver schema edit text` to see flags for one command. `npx figdriver schema edit batch` includes a ready-to-edit JSON object in `commands[0].inputExample`.

- Pass each value flag once unless the schema marks it `multiple`. Only `inspect` and `export` accept repeated `--node` flags.
- A layer argument is an id such as `1:23`, a layer link, or a path of layer names on the current page such as `"Settings / Team"`. Paths go from outer to inner and may skip levels. If a literal name and a path match different layers, use an id. A name like `2024-12` is parsed as an id, so include its parent in the path. The `parity` argument, `verify --only` and `import capture --embed` take ids or links only.
- Layer links must match `--file` or `FIGDRIVER_FILE`. Reads and edit previews can select an open file from a layer link, including a link in a batch. Writes always require an explicit file.
- With `--json`, stdout contains one [typed result](https://github.com/MahmoudOmiesh/figdriver/blob/main/cli/result.ts) and stderr carries progress. Exit 0 means `"ok": true`. Exit 1 always comes with a `code`. `npx figdriver schema` lists every code under `codes` with what to do next.

| Command    | Use it to                                                                                                                                                |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `browser`  | Open, list, screenshot or close tabs and stop the browser                                                                                                |
| `schema`   | List public commands or show a command’s flags, examples and usage as JSON, offline                                                                      |
| `doctor`   | Check access, active editors and writes in progress                                                                                                      |
| `find`     | Locate layers by name, type, text or component                                                                                                           |
| `inspect`  | Read the file inventory, a layer tree or compact design context                                                                                          |
| `tokens`   | Import or export variables as CSS, Tailwind `@theme` or DTCG JSON                                                                                        |
| `edit`     | Preview, apply and verify text, batch label changes, instance properties and solid fills                                                                 |
| `snapshot` | Save a page or subtree for comparison                                                                                                                    |
| `diff`     | List changed layers and fields since a snapshot                                                                                                          |
| `verify`   | Report the diff and fail on unexpected or missing changes                                                                                                |
| `eval`     | Run Plugin API JavaScript or TypeScript with [`fd` helpers](https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/references/recipes.md) |
| `export`   | Save PNG, SVG, PDF or JPG files, or extract original image fills with `--images`                                                                         |
| `parity`   | Compare a rendered node with a reference PNG                                                                                                             |
| `audit`    | Check styles, color bindings, layout and navigation                                                                                                      |
| `import`   | Capture a web page, build editable layers and check the result                                                                                           |

## Edit and verify

```bash
npx figdriver edit text --node 1:23 --replace Monthly --value Annual
npx figdriver edit props --node 1:24 --set 'Price=$59/mo' --set 'Popular=true'
npx figdriver edit fill --selection --color "#635bff"
```

`--replace` changes one unique substring and preserves surrounding styles. Text edits refuse replacements that span several styles. For properties, use a unique name or the exact key from `find`. A fill must be a single unbound solid color. A bound label updates its owning instance property. Quote nested IDs such as `'I1:20;1:24'`.

### Change several labels together

After `doctor`, one batch can edit the labels, check the whole page and save the before and after images. `under` takes a layer path or id. The quoted delimiter keeps dollar signs literal in Bash.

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

Each `expect` must match exactly one label in the original scope. Use distinct nonempty labels. To change labels that repeat, give an edit its own `"node"` (an id or path such as `"Profile / Shipping / Link"`). An explicit `node` is resolved independently of `under`. Omit `under` when every edit has a node. No replacement can match another scoped edit’s original label. To swap two labels, identify both by id. The batch checks every target before writing and uses one undo step. If Figma interrupts a write, some changes may remain.

### Read the result

`--verify` checks inspected fields on every layer of the target page, including the requested text and bound property values. A changed label may resize on its auto-sizing axes and shift to maintain alignment. Verification allows auto layout to resize a parent in the same direction as its children. Along a row or column it adds up their size changes. Across that axis it uses the largest change. Child movement must also stay within these bounds. Allowed changes appear in `verification.reflow`. This is a geometry check. Review large shifts from wrapping or grids visually. Add `--stable-layout` to reject all of these. Use a separate snapshot and diff for variant switches.

| JSON result                                   | What to do                                                                                         |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `verified: true`                              | The page matches the expected result. `outcome: "unchanged"` means the value was already present.  |
| `VERIFICATION_FAILED`                         | Review `verification.unexpected`. The command exits 1 and leaves changes in place.                 |
| `AMBIGUOUS_TARGET` or `TARGET_NOT_FOUND`      | Choose one of up to ten candidates by path. Retry with its id or a longer path.                    |
| `STALE_VALUE`                                 | The label no longer reads `--expect`. Nothing changed. Ask before overwriting someone else's text. |
| Error with `applied: true` or `applied: null` | Inspect the file before retrying. An interrupted batch may list `completed` operations.            |

`verification.changes` compares the page before and after the write. `verification.unexpected` shows where the result differs from the request. Each list shows up to 50 layers. `total`, `unexpectedCount` and `reflowCount` cover the whole page.

For visual review, add `--out <new-dir>` to `--verify`. It exports the smallest layer that holds the `--under` frame and every edited layer: the `--under` frame, the direct target (the instance for a bound label), or the layer that holds all of a batch's targets. Check both PNGs for clipping and alignment.

### Compare separate operations

- `snapshot` saves the current page by default. Choose `--page` or `--node` to change the scope. Use a new path and keep the file private. It contains design data and cannot restore the file.
- `verify before.json` expects no changes. Repeat `--only` for each subtree that must change and remain present. Everything else in the snapshot must stay unchanged. Add `--stable-layout` to reject even a resized or recentered label. `--limit` affects only the listing.
- Review the fields that changed inside each allowed subtree. Comparisons cover inspected layer data, including text runs, component links and positions rounded to 0.01 px. They cannot rule out changes to variable definitions, omitted fields or rendered pixels.
- An interrupted `eval` write reports `WRITE_UNCERTAIN` with `applied: null`. If a write fails, run `doctor --json`, wait for any active write to finish and inspect the affected layers before retrying.

## Rebuild a web page in Figma

```bash
npx figdriver import capture ./landing https://example.com
npx figdriver import preview ./landing
npx figdriver import run ./landing
npx figdriver import audit ./landing
npx figdriver import parity ./landing
```

`import capture` writes `./landing/index.ts`, a spec that already makes components of the repeated elements it finds, with variants and default labels. `import run` accepts it unchanged. Edit it to rename components or change what they match. `import preview` lists the components, variants and labels the spec makes without opening Figma. It exits 1 if the spec would make `import run` leave the build on a draft page, and names each element that cannot be an instance and the reason.

Preview regenerates `assets.gen.ts` and runs the bundled spec in a blank browser tab. Only preview specs you trust.

To capture one part of a page, pass `--root` with a CSS selector or a selector from `import outline`.

```bash
npx figdriver import capture ./dashboard https://example.com/app --root 'main .dashboard' --viewport 1728x1100
```

Capture records moving canvases as 5-second WebM clips. If Figma cannot add a video fill, the import keeps a still image.

Run `npm install -D figdriver` for TypeScript spec types. For offline use, `import plugin ./landing` builds a plugin and prints the output paths.

The importer uses the captured font family when available and falls back to Inter. Review warnings for missing fonts and media. `textMismatches` lists text that wraps differently from the page or sits more than 4 px away from its place in its section. A rerun replaces a clean, unedited build. Otherwise it leaves a draft for review. See the [import guide](https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/references/import.md) for responsive captures, components, themes, masks and media.

## Inspect large files and compare images

Use `find --under "Landing Page" --type TEXT --limit 10` for labels. `--text` matches what a layer reads and `--name` matches its layer name. When one finds nothing but the other would, a warning gives that command. For an unfamiliar tree, start with a compact inspection.

```bash
npx figdriver inspect --node "Landing Page" --budget-kib 4 --json
```

- `--budget-kib` implies `--compact` and takes an integer from 1 to 48. The cap applies to the UTF-8 JSON in `result`. File and page metadata add a little more. Plain `--compact` keeps its 48 KiB limit. Raw `--json` without either flag can return the entire requested tree.
- A `layout-only` result omits appearance. For a `section-plan`, inspect an individual ID or repeat the same query and budget with `--offset <nextOffset>`. Use `--include prototype` to see nested actions in `conditionalBlocks`.
- `parity` and `import parity` accept percentage limits. For example, `--max-mismatch 2 --max-local-mismatch 50` allows up to 2% overall and 50% in the worst 32×32 area. JSON mismatch values are fractions, so `0.02` means 2%. Without limits, success means the comparison ran. Open the PNGs listed in `files` to check the result.

## Stability

From 1.0, figdriver follows semantic versioning for these surfaces. A breaking change to any of them needs a major version.

- Command names, flags and arguments listed by `npx figdriver schema`.
- `--json` results as typed in [cli/result.ts](https://github.com/MahmoudOmiesh/figdriver/blob/main/cli/result.ts). Minor versions may add fields and codes, but never remove or rename them or change their meaning.
- Exit codes. Exit 0 means `"ok": true`. Exit 1 means `"ok": false` with a `code` listed by `schema`.
- The import spec types exported from `figdriver` and the `figdriver/1` snapshot format.

Human-readable output, `--help` wording, the layer IDs Figma assigns and the `fd` helpers inside `eval` may change in any release. Scripts should read `--json`.

## Contributing

Pull requests must pass `bun run check`. See [CONTRIBUTING.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/CONTRIBUTING.md), [AGENTS.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/AGENTS.md), [CHANGELOG.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/CHANGELOG.md), and [SECURITY.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/SECURITY.md).

## License

[MIT](https://github.com/MahmoudOmiesh/figdriver/blob/main/LICENSE)
