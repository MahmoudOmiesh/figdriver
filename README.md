# figwright

[![npm version](https://img.shields.io/npm/v/figwright)](https://www.npmjs.com/package/figwright)
[![CI](https://github.com/MahmoudOmiesh/figwright/actions/workflows/check.yml/badge.svg)](https://github.com/MahmoudOmiesh/figwright/actions/workflows/check.yml)
[![node](https://img.shields.io/node/v/figwright)](https://nodejs.org)
[![license](https://img.shields.io/npm/l/figwright)](https://github.com/MahmoudOmiesh/figwright/blob/main/LICENSE)

Playwright for Figma. Drive Figma, FigJam, and Slides files from the terminal or a coding agent: inspect and find layers, sync design tokens, run Plugin API scripts, export PNG/SVG/PDF screenshots, and rebuild web pages in Figma as design systems.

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
Locate layers with `find` or `inspect`, edit with `eval` (using global `fw` helpers), and export every changed node with `shot` or `export` to inspect the PNGs before finishing.
```

Commands listing `--json` in `--help` print one JSON object on stdout, typed in [cli/result.ts](https://github.com/MahmoudOmiesh/figwright/blob/main/cli/result.ts). Exit status 0 means `"ok": true`.

## Quick start

Requires Node.js 22.1+, a Chromium-based browser, and edit access to a Figma file.

```bash
npx figwright browser "<file URL>"
export FIGWRIGHT_FILE="<file URL>"
npx figwright doctor
```

Log in once in the browser window that opens. Then inspect, search, sync tokens, edit, and verify:

```bash
npx figwright inspect
npx figwright inspect --node 1:23 --include prototype,handoff --expand-instances
npx figwright find --type INSTANCE --component Button --page all
npx figwright tokens export tokens.css --collection Brand
npx figwright tokens export tokens.json --format dtcg
npx figwright tokens import tokens.css --collection Brand --dry-run
npx figwright eval -e 'await fw.replaceText("1:23", "Ship calmer", { replace: "Ship" })'
npx figwright eval ./script.ts
npx figwright shot out/frame.svg 1:23 --bounds layout
npx figwright shot out/ --page "Cover" --format png
npx figwright parity --node 1:23 --reference ref.png --max-mismatch 2
npx figwright audit --page "Cover"
```

- **Inspect & find:** reads Design, FigJam (stickies, connectors, diagrams, tables), Dev Mode (`devStatus`, annotations, dev resources, `codeSyntax`), and Slides grids; `doctor` reports editor capabilities and page count.
- **Tokens:** exports CSS custom properties, Tailwind v4 `@theme`, or W3C DTCG JSON with ID-safe alias resolution, and imports CSS/DTCG back into variable collections.
- **Eval:** injects a global `fw` helper object (`find`, `replaceText`, `setProps`, `setSlot`, `placeInstance`, `bindColor`, `mainOf`, `page`) and maps bundled `.ts` errors back to their `.ts` file and line.
- **Export & parity:** `shot`/`export` support `png`, `svg`, `pdf`, `jpg` at `render` or `layout` bounds; `parity --node` diffs any node against any reference PNG; `open --new-window` isolates parallel agents in separate windows.

Run `npx figwright --help` for every flag, node-id format, `--wait`/`--timeout`, and environment variable. Install locally with `npm install -D figwright` for TypeScript spec types.

## Rebuild a web page in Figma

```bash
npx figwright capture ./landing https://example.com
npx figwright outline ./landing
# edit ./landing/index.ts to define sections, components, variants, and icons
npx figwright run ./landing
npx figwright parity ./landing
```

`capture` launches ephemeral headless Chromium when `figwright browser` is not running, supports comma-separated `--viewport 1440x900,390x844` sizes, and captures Figma Make embeds when called with no source (`--embed <node-id>` selects among multiple embeds).

Rebuilds preserve multi-layer/inset shadows, linear/radial/conic gradients, layer & backdrop blurs, blend modes, per-run font families, strikethrough, links, multi-color vector SVGs, and multi-mode theme variables (`[data-theme]`, `.dark`, `prefers-color-scheme`). Specs also support `booleans`, `renames`, Dev Mode `annotations`, and Figma `slides`.

Reruns replace prior output only when clean, unedited, and every external reference migrates cleanly (otherwise the build stays on a draft page and lists edited layers).

## Commands

| Command                                        | Purpose                                                                          |
| ---------------------------------------------- | -------------------------------------------------------------------------------- |
| `browser`, `tabs`, `open`, `close`, `doctor`   | Start or stop the browser, manage tabs/windows, and verify file access           |
| `inspect`, `find`, `tokens`                    | Read layers, search by name/type/text/component, and export/import variables     |
| `eval`, `shot`, `export`                       | Run Plugin API scripts with `fw` helpers and export PNG, SVG, PDF, or JPG        |
| `capture`, `outline`, `run`, `parity`, `audit` | Capture a web page or Make embed, rebuild it in Figma, and audit or diff results |
| `build`, `tree`                                | Bundle an offline plugin or dump stable JSON for engine diffs                    |

Run `npx figwright --help` for every flag and environment variable.

## Contributing

Pull requests must pass `bun run check`. See [CONTRIBUTING.md](https://github.com/MahmoudOmiesh/figwright/blob/main/CONTRIBUTING.md) for setup and release workflow, [AGENTS.md](https://github.com/MahmoudOmiesh/figwright/blob/main/AGENTS.md) for verification checks, [CHANGELOG.md](https://github.com/MahmoudOmiesh/figwright/blob/main/CHANGELOG.md) for release history, and [SECURITY.md](https://github.com/MahmoudOmiesh/figwright/blob/main/SECURITY.md) for reporting security issues.

## License

[MIT](https://github.com/MahmoudOmiesh/figwright/blob/main/LICENSE)
