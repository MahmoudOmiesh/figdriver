# figwright

**Playwright for Figma — built for coding agents and the terminal.** Drive any Figma or FigJam file you can edit: inspect layers, script edits with the Plugin API, take screenshots, export CSS tokens, and rebuild web pages in Figma as design systems.

![A source page, its rebuild in Figma, and the pixel diff between them](https://github.com/MahmoudOmiesh/figwright/blob/main/docs/parity.png?raw=true)

_The source web page on the left, figwright's rebuild in Figma in the center, and their pixel diff on the right._

Figma's REST API is read-only for canvas edits. figwright runs Figma's Plugin API inside a logged-in Chromium tab over the Chrome DevTools Protocol, giving coding agents and scripts full read and write access without an API token, paid plan, MCP server, or published plugin.

## Agent quick guide

figwright is designed so coding agents (Claude Code, Codex, Cursor, etc.) can drive Figma directly through `npx figwright` with structured `--json` output and visual verification via exported PNGs.

### Option 1: Install the agent skill (recommended)

```bash
npx figwright skill                  # Claude Code (.claude/skills/figwright)
npx figwright skill .agents/skills   # Codex, Cursor, and other agents
```

The skill teaches your agent how to connect, avoid Figma Plugin API pitfalls, apply tested edit recipes, and run the web-to-Figma import workflow.

### Option 2: Paste a prompt directly (no install required)

If you haven't installed the skill yet, paste this into your agent:

```text
Use `npx figwright` to work with my Figma file <file URL>.
Run `npx figwright --help` to see all commands, and pass `--json` for structured output.

Workflow:
1. Run `npx figwright browser "<file URL>"` (ask me to log in once if needed), then set `export FIGWRIGHT_FILE="<file URL>"`.
2. Run `npx figwright doctor --json` to confirm edit access before making changes.
3. Inspect with `npx figwright inspect` or `npx figwright inspect --node <id> --depth 3`.
4. Script edits with `npx figwright eval <script.ts>` (or `eval -e '...'`), or rebuild a web page with `capture`, `outline`, `run`, and `parity`.
5. Export changed nodes or screens with `npx figwright shot` / `npx figwright export` and open every PNG to visually verify before finishing.
```

Example tasks to hand your agent:

```text
Rebuild https://example.com in my Figma file <file URL> with npx figwright,
and show me the exported screens and parity diffs before calling it done.
```

```text
Inspect my Figma file <file URL> with npx figwright, export its color and spacing
variables to tokens.css, and update the Hero CTA button text to "Start free trial".
```

Commands that list `--json` in `--help` print one JSON result object on stdout, typed in [cli/result.ts](cli/result.ts) (`import type { RunResult } from "figwright/result"`). Exit status 0 means `"ok": true`.

## Quick start (CLI)

You need Node.js 22.1 or later, a Chromium-based browser (system Chromium or Playwright's cached Chromium), and edit access to a Figma file.

```bash
npx figwright browser "<file URL>"     # log in once, in figwright's own browser profile
export FIGWRIGHT_FILE="<file URL>"
npx figwright doctor                   # check the browser, the file, and edit access
```

Run commands directly with `npx figwright`, `pnpm dlx figwright`, or `yarn dlx figwright`, or install locally (`npm install -D figwright`) for TypeScript types in design specs.

Inspect, script, and screenshot the open file:

```bash
npx figwright tabs                             # list open browser tabs and file keys
npx figwright open "<file URL>"                # focus existing tab or open the file once
npx figwright close --duplicates               # close extra duplicate tabs for open files
npx figwright inspect                          # pages, variables, styles, and components as JSON
npx figwright inspect --node 1:23 --depth 3    # one frame as a layer tree
npx figwright eval --read-only -e 'figma.currentPage.selection.map((n) => n.name)'
npx figwright eval ./script.ts                 # auto-bundles TypeScript/JS imports in-process
npx figwright shot out/frame.png 1:23          # export one node as PNG
npx figwright shot out/ --node 1:23 --node 1:24 # batch export nodes in one connection
npx figwright inspect --css tokens.css         # export variables as CSS custom properties
```

`eval` runs Plugin API code, awaits promises, and prints the result as JSON. Pass `--bundle` (or a `.ts` file) to bundle multi-file imports in-process, and `--read-only` to run queries without acquiring the write lock.

## Rebuild a web page in Figma

```bash
npx figwright capture ./landing https://example.com   # render the page headless and record layout and styles
npx figwright outline ./landing                       # print a tree of tags and classes to write the spec against
# write ./landing/index.ts: sections, components, variants, and icons
npx figwright run ./landing                           # build, audit, and export every screen
npx figwright parity ./landing                        # diff each rebuilt section against the source
```

`capture` launches an ephemeral headless Chromium automatically when `figwright browser` is not running, so you can capture URLs or local HTML files without opening a browser window. Without a source argument, `capture` reads a Figma Make embed in the open file.

The rebuild creates components with variants and text properties, color variables bound to the page's CSS tokens, text and effect styles, and auto layout on every frame. A rerun replaces its earlier output only when nobody edited it and every external reference can migrate cleanly. Otherwise, the run leaves the new build on a draft page.

See [the import guide](skills/figwright/references/import.md) for the full spec reference.

## Commands

| Command                                        | Purpose                                                                          |
| ---------------------------------------------- | -------------------------------------------------------------------------------- |
| `browser`, `tabs`, `open`, `close`, `doctor`   | Start or stop the debugging browser, manage or deduplicate tabs, verify access   |
| `inspect`, `eval`, `shot`, `export`            | Read, script, and screenshot any Figma or FigJam file you can edit               |
| `capture`, `outline`, `run`, `parity`, `audit` | Capture a web page or Make embed, rebuild it in Figma, and audit or diff results |
| `build`, `tree`, `skill`                       | Bundle an offline plugin, diff engine output, install the agent skill            |

Run `npx figwright --help` for every command and flag.

## Trust and safety

- While the debugging browser runs, any local process can drive its Figma login through `127.0.0.1:9333`. Close the browser to end the session. Delete `~/.cache/figwright-profile` (`%USERPROFILE%\.cache\figwright-profile` on Windows) to log out.
- figwright verifies `chrome://version` and sends code only to a browser running with its own profile.
- `eval` scripts and specs run in the logged-in Figma tab and can reach every file the account can open. Run only code you trust.
- `capture` runs in an isolated browser context (or an ephemeral headless browser) with no access to your Figma login. For a local HTML file, it serves that file's folder and everything below it, so keep local pages in their own folder.
- Only one `run` or `eval` executes at a time per tab. Both commands fail if the target file is open in two tabs.

## Requirements and environment variables

- Node.js 22.1 or later on Linux, macOS, or Windows (npm, pnpm, Yarn including Plug'n'Play, and Bun are all tested).
- A Chromium-based browser. figwright detects Chrome, Chromium, Edge, Brave, Helium, and Playwright's cached Chromium (`~/.cache/ms-playwright`).
- A Figma account with edit access to the target file. An import builds on a temporary page, so it needs one free page (Figma's free Starter plan allows three per file).
- `FIGWRIGHT_FILE` sets the default file URL or key (equivalent to `--file`).
- `CDP_PORT` sets the debugging port (default `9333`).
- `FIGWRIGHT_BROWSER` sets the Chromium binary path, or `playwright` to force Playwright's cached Chromium.

## Contributing

Pull requests must pass `bun run check`. See [AGENTS.md](https://github.com/MahmoudOmiesh/figwright/blob/main/AGENTS.md) for engine verification checks, and [SECURITY.md](https://github.com/MahmoudOmiesh/figwright/blob/main/SECURITY.md) for reporting security issues.

## License

[MIT](LICENSE)
