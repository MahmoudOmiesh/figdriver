# figwright

[![npm version](https://img.shields.io/npm/v/figwright)](https://www.npmjs.com/package/figwright)
[![CI](https://github.com/MahmoudOmiesh/figwright/actions/workflows/check.yml/badge.svg)](https://github.com/MahmoudOmiesh/figwright/actions/workflows/check.yml)
[![node](https://img.shields.io/node/v/figwright)](https://nodejs.org)
[![license](https://img.shields.io/npm/l/figwright)](https://github.com/MahmoudOmiesh/figwright/blob/main/LICENSE)

Playwright for Figma. figwright drives Figma, FigJam, and Slides files from the terminal or a coding agent.

It runs Figma's Plugin API in a logged-in Chromium tab over the Chrome DevTools Protocol. You get read and write access to any file you can edit. It needs no API token, paid plan, MCP server, or published plugin.

## Use with a coding agent

Install the agent skill with [skills.sh](https://skills.sh):

```bash
npx skills add MahmoudOmiesh/figwright
```

Without the skill, give your agent this prompt:

```text
Use `npx figwright` on my Figma file <file URL>. Run `npx figwright --help` and `npx figwright <command> --help` for flags.
Start with `npx figwright browser open "<file URL>"`, set FIGWRIGHT_FILE="<file URL>", and run `npx figwright doctor --json`.
Locate layers with `find`, edit with `eval` and its `fw` helpers, then `export` every changed node and look at the PNGs.
```

## Requirements

- Node.js 22.1+
- A Chromium-based browser
- Edit access to the Figma file

## Quick start

```bash
npx figwright browser open "<file URL>"   # log in once in the window that opens
export FIGWRIGHT_FILE="<file URL>"
npx figwright doctor
```

```bash
npx figwright find --type INSTANCE --component Button --all-pages
npx figwright inspect --node 1:23 --include prototype,handoff
npx figwright tokens export tokens.css --collection Brand
npx figwright eval -e 'await fw.replaceText("1:23", "Ship calmer", { replace: "Ship" })'
npx figwright export out/frame.png 1:23
npx figwright parity 1:23 ref.png --max-mismatch 2
```

Commands that accept `--json` print one JSON object on stdout, typed in [cli/result.ts](https://github.com/MahmoudOmiesh/figwright/blob/main/cli/result.ts). Exit 0 means `"ok": true`. Install with `npm install -D figwright` for TypeScript spec types.

## Commands

| Group        | Command   | Does                                                                    |
| ------------ | --------- | ----------------------------------------------------------------------- |
| Connect      | `browser` | `open`, `tabs`, `close`, `stop`, `screenshot` for the debugging browser |
|              | `doctor`  | Checks browser, file access, capabilities, active users, write lock     |
| Read, tokens | `find`    | Searches layers by name, type, text, or component                       |
|              | `inspect` | Prints the file inventory or a node's layer tree                        |
|              | `tokens`  | `export`, `import` variables as CSS, Tailwind `@theme`, or DTCG JSON    |
| Edit, verify | `eval`    | Runs Plugin API JS or TS with global `fw` helpers                       |
|              | `export`  | Writes nodes, a selection, a page, or built screens as PNG/SVG/PDF/JPG  |
|              | `parity`  | Diffs a node against a reference PNG                                    |
|              | `audit`   | Checks a page for text styles, bound colors, and layout issues          |
| Web to Figma | `import`  | `capture`, `outline`, `run`, `audit`, `parity`, `plugin`                |

Run `npx figwright <command> --help` for flags and examples.

## Rebuild a web page in Figma

```bash
npx figwright import capture ./landing https://example.com
npx figwright import outline ./landing
# define sections, components, variants, and icons in ./landing/index.ts
npx figwright import run ./landing
npx figwright import parity ./landing
```

The rebuild keeps shadows, gradients in any CSS color space, videos and animated canvases (as video in paid-team files), blurs, blend modes, mixed fonts, links, multi-color SVGs, and theme modes. A rerun replaces earlier output only when the build is clean and nobody edited that output. Otherwise the new build stays on a draft page.

## Contributing

Pull requests must pass `bun run check`. See [CONTRIBUTING.md](https://github.com/MahmoudOmiesh/figwright/blob/main/CONTRIBUTING.md), [AGENTS.md](https://github.com/MahmoudOmiesh/figwright/blob/main/AGENTS.md), [CHANGELOG.md](https://github.com/MahmoudOmiesh/figwright/blob/main/CHANGELOG.md), and [SECURITY.md](https://github.com/MahmoudOmiesh/figwright/blob/main/SECURITY.md).

## License

[MIT](https://github.com/MahmoudOmiesh/figwright/blob/main/LICENSE)
