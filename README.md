# figwright

[![npm version](https://img.shields.io/npm/v/figwright)](https://www.npmjs.com/package/figwright)
[![CI](https://github.com/MahmoudOmiesh/figwright/actions/workflows/check.yml/badge.svg)](https://github.com/MahmoudOmiesh/figwright/actions/workflows/check.yml)
[![node](https://img.shields.io/node/v/figwright)](https://nodejs.org)
[![license](https://img.shields.io/npm/l/figwright)](https://github.com/MahmoudOmiesh/figwright/blob/main/LICENSE)

Playwright for Figma. Drive a Figma or FigJam file from the terminal or a coding agent. Read layers, run Plugin API scripts, take screenshots, export CSS variables, and rebuild web pages in Figma as design systems.

Figma's REST API cannot edit a canvas. figwright runs Figma's Plugin API inside a logged-in Chromium tab over the Chrome DevTools Protocol. You get full read and write access to any file you can edit, with no API token, paid plan, MCP server, or published plugin.

## Use with a coding agent

Install the agent skill with [skills.sh](https://skills.sh):

```bash
npx skills add MahmoudOmiesh/figwright
```

Without installing the skill, give your agent this prompt:

```text
Use `npx figwright` to work with my Figma file <file URL>.
Run `npx figwright --help` for commands and flags, and pass `--json` for structured output.
Start with `npx figwright browser "<file URL>"`, set `FIGWRIGHT_FILE="<file URL>"`, and confirm access with `npx figwright doctor --json`.
Export every changed node or screen with `shot` or `export` and inspect the PNGs before finishing.
```

Commands listing `--json` in `--help` print one JSON object on stdout, typed in [cli/result.ts](https://github.com/MahmoudOmiesh/figwright/blob/main/cli/result.ts). Exit status 0 means `"ok": true`.

## Quick start

Requires Node.js 22.1+, a Chromium-based browser, and edit access to a Figma file.

```bash
npx figwright browser "<file URL>"
export FIGWRIGHT_FILE="<file URL>"
npx figwright doctor
```

Log in once in the browser window that opens. After that, inspect, edit, and screenshot the file:

```bash
npx figwright inspect
npx figwright inspect --page "Cover" --depth 2
npx figwright inspect --node 1:23 --depth 3
npx figwright inspect --node 1:23 --include prototype,handoff --expand-instances
npx figwright inspect --css tokens.css
npx figwright find --type INSTANCE --component Button --page all
npx figwright tokens export tokens.json
npx figwright tokens import tokens.css --collection Brand --dry-run
npx figwright eval --read-only -e 'figma.currentPage.selection.map((n) => n.name)'
npx figwright eval ./script.ts
npx figwright eval -e 'await fw.replaceText("1:23", "Ship calmer", { replace: "Ship" })'
npx figwright shot out/frame.png 1:23
npx figwright shot out/frame.svg 1:23 --bounds layout
npx figwright shot out/ --node 1:23 --node 1:24
npx figwright shot out/ --selection
npx figwright shot out/ --page "Cover" --format pdf
npx figwright parity --node 1:23 --reference ref.png --max-mismatch 2
npx figwright audit --page "Cover"
```

`inspect` reads FigJam stickies, connectors, shapes, and tables and Slides grids too, and `doctor` lists what the open editor (Figma, FigJam, Dev Mode, Slides, or Buzz) can do. `tokens` exports color and number variables as CSS custom properties, a Tailwind v4 `@theme`, or W3C design tokens (DTCG JSON), and imports CSS or DTCG files back into a variable collection.

`eval` scripts get a global `fw` with safe helpers for finding layers, replacing text without losing mixed styles, setting instance properties and slots, placing instances, and binding colors to variables, and `.ts` scripts report errors at their own file and line. `shot` and `export` write PNG, SVG, PDF, or JPG at render or layout bounds, `parity --node` diffs any node against any reference image, and `audit --page` checks hand-authored pages. `open --new-window` gives each agent's file a window of its own.

Run `npx figwright --help` for node-id formats, `eval` scoping and `.ts` bundling, `--wait`/`--timeout`, console log streaming, and environment variables. Install locally with `npm install -D figwright` to get TypeScript types for design specs.

## Rebuild a web page in Figma

```bash
npx figwright capture ./landing https://example.com
npx figwright outline ./landing
# edit ./landing/index.ts to define sections, components, variants, and icons
npx figwright run ./landing
npx figwright parity ./landing
```

`capture` launches an ephemeral headless Chromium when `figwright browser` is not running, and `--viewport 1440x900,390x844` captures each size into its own folder. Running `capture` with no URL or file reads a Figma Make embed from the open file; `--embed <node-id>` names one when the page holds several.

The rebuild carries multi-layer and inset shadows, linear, radial, and conic gradients, layer blurs, blend modes, per-run font families, strikethrough, links, and `Dark`-style color modes from `[data-theme]`, `.dark`, or `prefers-color-scheme` tokens. Small one-color SVGs become icon components; logos and charts keep their own colors as vector frames. Specs can add optional children as `BOOLEAN` properties (`booleans`), Dev Mode annotations (`annotations`), and Figma Slides output (`slides`).

A rerun replaces earlier output only when the new build is clean, prior output is on the same page and unedited, and every external reference migrates cleanly. Map renamed components, variables, or styles in the spec's `renames` so their references migrate. Otherwise, the build stays on a draft page, and a refusal for edits names the edited layers.

## Commands

| Command                                        | Purpose                                                                          |
| ---------------------------------------------- | -------------------------------------------------------------------------------- |
| `browser`, `tabs`, `open`, `close`, `doctor`   | Start or stop the browser, manage tabs, and verify file access                   |
| `inspect`, `find`, `tokens`                    | Read layers, find them by name, type, text, or component, and sync variables     |
| `eval`, `shot`, `export`                       | Run Plugin API scripts and export PNG, SVG, PDF, or JPG                          |
| `capture`, `outline`, `run`, `parity`, `audit` | Capture a web page or Make embed, rebuild it in Figma, and audit or diff results |
| `build`, `tree`                                | Bundle an offline plugin or dump stable JSON for engine diffs                    |

Run `npx figwright --help` for every flag and environment variable.

## Contributing

Pull requests must pass `bun run check`. See [CONTRIBUTING.md](https://github.com/MahmoudOmiesh/figwright/blob/main/CONTRIBUTING.md) for setup and release workflow, [AGENTS.md](https://github.com/MahmoudOmiesh/figwright/blob/main/AGENTS.md) for verification checks, [CHANGELOG.md](https://github.com/MahmoudOmiesh/figwright/blob/main/CHANGELOG.md) for release history, and [SECURITY.md](https://github.com/MahmoudOmiesh/figwright/blob/main/SECURITY.md) for reporting security issues.

## License

[MIT](https://github.com/MahmoudOmiesh/figwright/blob/main/LICENSE)
