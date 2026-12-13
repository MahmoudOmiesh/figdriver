# figdriver

[![npm version](https://img.shields.io/npm/v/figdriver)](https://www.npmjs.com/package/figdriver)
[![CI](https://github.com/MahmoudOmiesh/figdriver/actions/workflows/check.yml/badge.svg)](https://github.com/MahmoudOmiesh/figdriver/actions/workflows/check.yml)
[![node](https://img.shields.io/node/v/figdriver)](https://nodejs.org)
[![license](https://img.shields.io/npm/l/figdriver)](https://github.com/MahmoudOmiesh/figdriver/blob/main/LICENSE)

Inspect, edit and verify Figma, FigJam and Slides files from a terminal or coding agent. You can also turn a web page into editable Figma layers.

figdriver runs the Plugin API in a signed-in Chromium tab over the Chrome DevTools Protocol. You need Node.js 22.1+, a Chromium-based browser and edit access to the file. No API token, paid plan, MCP server or published plugin is required.

## Use with a coding agent

Install the [agent skill](https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/SKILL.md) with [skills.sh](https://skills.sh).

```bash
npx skills add MahmoudOmiesh/figdriver
```

Then give your agent the file URL and a specific change.

> Use figdriver on <file URL>. On the Landing Page screen, change the Pro price from $29/mo to $59/mo. Keep the card linked to its component. Verify the rest of the page stayed unchanged and check the exported screen.

## Quick start

Open the file, sign in once in the browser window, then confirm access.

```bash
export FIGDRIVER_FILE="<file URL>"
npx figdriver browser open "$FIGDRIVER_FILE"
npx figdriver doctor
npx figdriver find --type FRAME --name "Landing Page"
```

Use the frame ID from `find` in place of `1:20`. The edit requires exactly one matching label inside that frame. Add `--dry-run` to preview it.

```bash
npx figdriver snapshot before.json
npx figdriver edit text --under 1:20 --expect '$29/mo' --value '$59/mo' --json
```

Copy the returned `target` into `--only`. For a bound label, this is the instance that owns the text property. Quote IDs containing semicolons.

```bash
npx figdriver verify before.json --only 'I1:20;1:24'
npx figdriver export after.png 1:20
```

Open the PNG to check the new text, clipping and alignment. If several labels match, use `find --under 1:20 --text '$29/mo'` and edit one with `--node`.

## Commands

Run `npx figdriver <command> --help` for examples. With `--json`, stdout contains one [typed result](https://github.com/MahmoudOmiesh/figdriver/blob/main/cli/result.ts) and stderr carries progress. Exit 0 means `"ok": true`.

| Command    | Use it to                                                                                                                                                |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `browser`  | Open, list, screenshot or close tabs and stop the browser                                                                                                |
| `doctor`   | Check access, active editors and writes in progress                                                                                                      |
| `find`     | Locate layers by name, type, text or component                                                                                                           |
| `inspect`  | Read the file inventory, a layer tree or compact design context                                                                                          |
| `tokens`   | Import or export variables as CSS, Tailwind `@theme` or DTCG JSON                                                                                        |
| `edit`     | Preview or update text, instance properties and solid fills                                                                                              |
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

`--replace` changes one unique substring and preserves surrounding styles. For properties, use a unique name or the exact key from `find`. A fill must be a single unbound solid color. All three edits support `--dry-run`.

- `snapshot` saves the current page by default. Choose `--page` or `--node` to change the scope. Use a new path and keep the file private. It contains design data and cannot restore the file.
- `verify before.json` expects no changes. Repeat `--only` for each subtree that must change and remain present. Everything else in the snapshot must stay unchanged. Add `--stable-layout` to reject even a resized or recentered label. `--limit` affects only the listing.
- Review the fields that changed inside each allowed subtree. Comparisons cover inspected layer data, including text runs, component links and positions rounded to 0.01 px. They cannot rule out changes to variable definitions, omitted fields or rendered pixels.
- If a write fails, run `doctor --json`, wait for any active write to finish and inspect the affected layers before retrying.

## Rebuild a web page in Figma

```bash
npx figdriver import capture ./landing https://example.com
npx figdriver import outline ./landing
# define sections, components, variants, and icons in ./landing/index.ts
npx figdriver import run ./landing
npx figdriver import audit ./landing
npx figdriver import parity ./landing
```

Run `import outline` to see repeated content and suggested property names. Run `npm install -D figdriver` for TypeScript spec types. For offline use, `import plugin ./landing` builds a plugin and prints the output paths.

The importer uses the captured font family when available and falls back to Inter. Review warnings for missing fonts and media. A rerun replaces a clean, unedited build. Otherwise it leaves a draft for review. See the [import guide](https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/references/import.md) for responsive captures, components, themes, masks and media.

## Inspect large files and compare images

- `inspect --compact` returns up to 48 KiB before the JSON envelope. For a `section-plan`, inspect the relevant IDs or repeat the query with `--offset <nextOffset>`. Use `--include prototype` to see nested actions in `conditionalBlocks`.
- `parity` and `import parity` accept percentage limits. For example, `--max-mismatch 2 --max-local-mismatch 50` allows up to 2% overall and 50% in the worst 32×32 area. JSON mismatch values are fractions, so `0.02` means 2%. Without limits, success means the comparison ran. Open the PNGs listed in `files` to check the result.

## Contributing

Pull requests must pass `bun run check`. See [CONTRIBUTING.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/CONTRIBUTING.md), [AGENTS.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/AGENTS.md), [CHANGELOG.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/CHANGELOG.md), and [SECURITY.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/SECURITY.md).

## License

[MIT](https://github.com/MahmoudOmiesh/figdriver/blob/main/LICENSE)
