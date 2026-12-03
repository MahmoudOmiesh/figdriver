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
Run `npx figwright --help` (and `npx figwright <command> --help`) for flags and examples, and pass `--json` for structured output.
Start with `npx figwright browser open "<file URL>"`, set `FIGWRIGHT_FILE="<file URL>"`, and confirm access with `npx figwright doctor --json`.
Locate layers with `find` or `inspect`, edit with `eval` (using global `fw` helpers), and export every changed node with `export` to inspect the PNGs before finishing.
```

Commands listing `--json` in `--help` print one JSON object on stdout, typed in [cli/result.ts](https://github.com/MahmoudOmiesh/figwright/blob/main/cli/result.ts). Exit status 0 means `"ok": true`.

## Quick start

Requires Node.js 22.1+, a Chromium-based browser, and edit access to a Figma file.

```bash
npx figwright browser open "<file URL>"
export FIGWRIGHT_FILE="<file URL>"
npx figwright doctor
```

Log in once in the browser window that opens. Then inspect, search, sync tokens, edit, and verify:

```bash
npx figwright inspect
npx figwright inspect --node 1:23 --include prototype,handoff --expand-instances
npx figwright find --type INSTANCE --component Button --all-pages
npx figwright tokens export tokens.css --collection Brand --strict
npx figwright tokens export tokens.json --format dtcg
npx figwright tokens import tokens.css --collection Brand --dry-run
npx figwright eval -e 'await fw.replaceText("1:23", "Ship calmer", { replace: "Ship" })'
npx figwright eval ./script.ts
npx figwright export out/frame.svg 1:23 --bounds layout
npx figwright export out/ --page "Cover" --format png
npx figwright parity 1:23 ref.png --max-mismatch 2
npx figwright audit --page "Cover"
```

- **Inspect & find:** reads Design, FigJam (stickies, connectors, diagrams, tables), Dev Mode (`devStatus`, annotations, dev resources, `codeSyntax`), and Slides grids; `doctor` reports editor capabilities and page count.
- **Tokens:** `tokens export` writes CSS custom properties, Tailwind v4 `@theme`, or W3C DTCG JSON with ID-safe alias resolution; `tokens import` upserts CSS/DTCG back into variable collections.
- **Eval:** injects a global `fw` helper object (`find`, `replaceText`, `setProps`, `setSlot`, `placeInstance`, `bindColor`, `mainOf`, `page`) documented in `figwright eval --help`, and maps bundled `.ts` errors back to their `.ts` file and line.
- **Export & parity:** `export` outputs `png`, `svg`, `pdf`, or `jpg` at `render` or `layout` bounds for nodes, selection, pages, or built screens; `parity` diffs any node against a reference PNG; `browser open <url> --new-window` isolates parallel agents in separate windows.

Run `npx figwright --help` and `npx figwright <command> --help` for flags, node-id formats, `--wait`/`--timeout`, and environment variables. Install locally with `npm install -D figwright` for TypeScript spec types.

## Rebuild a web page in Figma

```bash
npx figwright import capture ./landing https://example.com
npx figwright import outline ./landing
# edit ./landing/index.ts to define sections, components, variants, and icons
npx figwright import run ./landing
npx figwright import parity ./landing
```

`import capture` launches ephemeral headless Chromium when the debugging browser is not running, supports comma-separated `--viewport 1440x900,390x844` sizes, and captures Figma Make embeds when called with no source (`--embed <node-id>` selects among multiple embeds).

Rebuilds preserve multi-layer/inset shadows, linear/radial/conic gradients, layer & backdrop blurs, blend modes, per-run font families, strikethrough, links, multi-color vector SVGs, and multi-mode theme variables (`[data-theme]`, `.dark`, `prefers-color-scheme`). Specs also support `booleans`, `renames`, Dev Mode `annotations`, and Figma `slides`.

Reruns replace prior output only when clean, unedited, and every external reference migrates cleanly (otherwise the build stays on a draft page and lists edited layers).

## Commands

| Command   | Subcommands / Purpose                                                                         |
| --------- | --------------------------------------------------------------------------------------------- |
| `browser` | `open`, `tabs`, `close`, `stop`, `screenshot` — manage Chromium, tabs, and window captures    |
| `doctor`  | Verify browser connection, file edit access, capabilities, active users, and write locks      |
| `find`    | Compact layer search by `--name`, `--type`, `--text`, `--component` (`--under`/`--all-pages`) |
| `inspect` | File inventory (pages, variables, styles, components) or narrow node/page layer trees         |
| `tokens`  | `export`, `import` — sync Figma variables with CSS, Tailwind `@theme`, or W3C DTCG JSON       |
| `eval`    | Run Plugin API JS/TS scripts with global `fw` helpers                                         |
| `export`  | Export one node, `--node...`, `--selection`, `--page`, or `--screens` as PNG/SVG/PDF/JPG      |
| `parity`  | Diff one Figma node against any reference PNG with `--max-mismatch`                           |
| `audit`   | Audit a page's layers for text styles, variable-bound colors, and layout issues               |
| `import`  | `capture`, `outline`, `run`, `audit`, `parity`, `plugin` — web-to-Figma rebuild pipeline      |

Run `npx figwright <command> --help` for flags and examples.

## Contributing

Pull requests must pass `bun run check`. See [CONTRIBUTING.md](https://github.com/MahmoudOmiesh/figwright/blob/main/CONTRIBUTING.md) for setup and release workflow, [AGENTS.md](https://github.com/MahmoudOmiesh/figwright/blob/main/AGENTS.md) for verification checks, [CHANGELOG.md](https://github.com/MahmoudOmiesh/figwright/blob/main/CHANGELOG.md) for release history, and [SECURITY.md](https://github.com/MahmoudOmiesh/figwright/blob/main/SECURITY.md) for reporting security issues.

## License

[MIT](https://github.com/MahmoudOmiesh/figwright/blob/main/LICENSE)
