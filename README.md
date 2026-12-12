# figdriver

[![npm version](https://img.shields.io/npm/v/figdriver)](https://www.npmjs.com/package/figdriver)
[![CI](https://github.com/MahmoudOmiesh/figdriver/actions/workflows/check.yml/badge.svg)](https://github.com/MahmoudOmiesh/figdriver/actions/workflows/check.yml)
[![node](https://img.shields.io/node/v/figdriver)](https://nodejs.org)
[![license](https://img.shields.io/npm/l/figdriver)](https://github.com/MahmoudOmiesh/figdriver/blob/main/LICENSE)

Playwright for Figma. figdriver drives Figma, FigJam, and Slides files from the terminal or a coding agent.

It runs Figma's Plugin API in a logged-in Chromium tab over the Chrome DevTools Protocol. You get read and write access to any file you can edit. It needs no API token, paid plan, MCP server, or published plugin.

## Use with a coding agent

Install the agent skill with [skills.sh](https://skills.sh):

```bash
npx skills add MahmoudOmiesh/figdriver
```

Without the skill, give your agent this prompt:

```text
Use `npx figdriver` on my Figma file <file URL>. Run `npx figdriver --help` and `npx figdriver <command> --help` for flags.
Start with `npx figdriver browser open "<file URL>"`, set FIGDRIVER_FILE="<file URL>", and run `npx figdriver doctor --json`.
Locate layers with `find`, edit with `eval` and its `fd` helpers, then `export` every changed node and look at the PNGs.
```

## Requirements

- Node.js 22.1+
- A Chromium-based browser
- Edit access to the Figma file

## Quick start

```bash
npx figdriver browser open "<file URL>"   # log in once in the window that opens
export FIGDRIVER_FILE="<file URL>"
npx figdriver doctor
```

```bash
npx figdriver find --type INSTANCE --component Button --all-pages
npx figdriver inspect --node 1:23 --compact --json
npx figdriver inspect --node 1:23 --include prototype,handoff
npx figdriver tokens export tokens.css --collection Brand
npx figdriver eval -e 'await fd.replaceText("1:23", "Ship calmer", { replace: "Ship" })'
npx figdriver export out/frame.png 1:23
npx figdriver export out/assets 1:23 --images
npx figdriver parity 1:23 ref.png --max-mismatch 2 --max-local-mismatch 50
```

Commands that accept `--json` print one JSON object on stdout, typed in [cli/result.ts](https://github.com/MahmoudOmiesh/figdriver/blob/main/cli/result.ts). Exit 0 means `"ok": true`. Install with `npm install -D figdriver` for TypeScript spec types.

## Commands

| Group        | Command   | Does                                                                                       |
| ------------ | --------- | ------------------------------------------------------------------------------------------ |
| Connect      | `browser` | `open`, `tabs`, `close`, `stop`, `screenshot` for the debugging browser                    |
|              | `doctor`  | Checks browser, file access, capabilities, active users, write lock                        |
| Read, tokens | `find`    | Searches layers by name, type, text, or component                                          |
|              | `inspect` | Prints the file inventory, a node's layer tree, or deduplicated `--compact` design context |
|              | `tokens`  | `export`, `import` variables as CSS, Tailwind `@theme`, or DTCG JSON                       |
| Edit, verify | `eval`    | Runs Plugin API JS or TS with global `fd` helpers                                          |
|              | `export`  | Writes nodes/screens as PNG/SVG/PDF/JPG, or extracts raw `--images` fills                  |
|              | `parity`  | Diffs a node against a reference PNG                                                       |
|              | `audit`   | Checks a page for text styles, bound colors, and layout issues                             |
| Web to Figma | `import`  | `capture`, `outline`, `run`, `audit`, `parity`, `plugin`                                   |

Run `npx figdriver <command> --help` for flags and examples. With `--json`, progress goes to stderr so you can pipe the full report to a file.

## Inspect and verify changes

- `inspect --compact` keeps the result within 48 KiB before the JSON envelope. For a `section-plan`, inspect the relevant section IDs. If you need more sections, repeat the same query with `--offset <nextOffset>` until the field disappears. Keep the target and layer order stable between reads.
- `inspect --include prototype` shows nested actions in `conditionalBlocks`. The authored audit checks destinations in each branch, and imports account for those links when replacing screens.
- `parity` and `import parity` report the most changed 32×32 area in each section, or a smaller window if necessary. Use `--max-local-mismatch <pct>` to fail on concentrated changes such as a missing button. Both limits take percentages and fail only above the specified value. Without limits, success means the comparison ran. JSON reports mismatch as a fraction, so `0.02` means 2%. Inspect the PNGs even on success. Reports replace matching filenames and keep other files in the output directory. Use `files` in the JSON result to identify this run’s reports.
- A failed `eval` can leave partial edits. Check `doctor --json`, wait for any write to finish, then inspect the affected nodes before retrying.

## Rebuild a web page in Figma

```bash
npx figdriver import capture ./landing https://example.com
npx figdriver import outline ./landing
# define sections, components, variants, and icons in ./landing/index.ts
npx figdriver import run ./landing
npx figdriver import audit ./landing
npx figdriver import parity ./landing
```

The starter spec matches top-level sections, even when their descendants reuse the same classes or bounds. Capture skips inactive scroll animations. Run `import outline` to see the suggested component text names and samples of repeated content. For offline use, `import plugin ./landing` prints the script and plugin manifest paths.

When no `font` is set, the rebuild uses the captured primary family if Figma has it and falls back to Inter. Set `font: "Inter"` to keep the earlier default. Check warnings for unavailable fonts and media. Rectangular CSS `clip-path: inset(...)` shapes import as masks, including rounded corners specified in pixels. SVG masks that rely on text cutouts use a PNG to preserve the lettering.

The rebuild keeps shadows, gradients in any CSS color space, videos and animated canvases (as video in paid-team files), blurs, blend modes, mixed fonts, links, multi-color SVGs, and theme modes. A rerun replaces earlier output only when the build is clean and nobody edited that output. Otherwise the new build stays on a draft page.

## Contributing

Pull requests must pass `bun run check`. See [CONTRIBUTING.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/CONTRIBUTING.md), [AGENTS.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/AGENTS.md), [CHANGELOG.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/CHANGELOG.md), and [SECURITY.md](https://github.com/MahmoudOmiesh/figdriver/blob/main/SECURITY.md).

## License

[MIT](https://github.com/MahmoudOmiesh/figdriver/blob/main/LICENSE)
