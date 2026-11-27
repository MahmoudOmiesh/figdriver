# figwright

Playwright for Figma. Drive a Figma or FigJam file from the terminal or a coding agent. Read layers, run Plugin API scripts, take screenshots, export CSS variables, and rebuild web pages in Figma as design systems.

![Source web page, Figma rebuild, and pixel diff](https://github.com/MahmoudOmiesh/figwright/blob/main/docs/parity.png?raw=true)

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

Commands that list `--json` in `--help` print one JSON object on stdout, typed in [cli/result.ts](cli/result.ts). Exit status 0 means `"ok": true`.

## Quick start

You need Node.js 22.1 or later, a Chromium-based browser, and edit access to a Figma file.

```bash
npx figwright browser "<file URL>"
export FIGWRIGHT_FILE="<file URL>"
npx figwright doctor
```

Log in once in the browser window that opens. After that, inspect, edit, and screenshot the file:

```bash
npx figwright inspect
npx figwright inspect --node 1:23 --depth 3
npx figwright inspect --css tokens.css
npx figwright eval --read-only -e 'figma.currentPage.selection.map((n) => n.name)'
npx figwright eval ./script.ts
npx figwright shot out/frame.png 1:23
npx figwright shot out/ --node 1:23 --node 1:24
```

Install locally with `npm install -D figwright` to get TypeScript types for design specs.

## Rebuild a web page in Figma

```bash
npx figwright capture ./landing https://example.com
npx figwright outline ./landing
# edit ./landing/index.ts to define sections, components, variants, and icons
npx figwright run ./landing
npx figwright parity ./landing
```

`capture` launches an ephemeral headless Chromium when `figwright browser` is not running. Running `capture` with no URL or file reads a Figma Make embed from the open file.

A rerun replaces earlier output only when nobody edited it and every external reference migrates cleanly. Otherwise, the build stays on a draft page.

## Commands

| Command                                        | Purpose                                                                          |
| ---------------------------------------------- | -------------------------------------------------------------------------------- |
| `browser`, `tabs`, `open`, `close`, `doctor`   | Start or stop the browser, manage tabs, and verify file access                   |
| `inspect`, `eval`, `shot`, `export`            | Read layers, run Plugin API scripts, and export PNGs                             |
| `capture`, `outline`, `run`, `parity`, `audit` | Capture a web page or Make embed, rebuild it in Figma, and audit or diff results |
| `build`, `tree`                                | Bundle an offline plugin or dump stable JSON for engine diffs                    |

Run `npx figwright --help` for every flag.

## Safety and environment

- Any local process can control the debugging browser on `127.0.0.1:9333` while it runs. Close it with `npx figwright browser stop`, or delete `~/.cache/figwright-profile` to log out.
- figwright checks `chrome://version` and refuses any browser not running its own profile.
- `eval` and `run` execute inside your logged-in Figma tab. Run only code you trust.
- `capture` runs in an isolated context with no access to your Figma login. Local HTML files serve their folder and everything below it.
- Only one `run` or `eval` executes per tab at a time. Write commands fail if the target file is open in two tabs.
- `FIGWRIGHT_FILE` sets the default file URL or key.
- `CDP_PORT` sets the debugging port. The default is `9333`.
- `FIGWRIGHT_BROWSER` sets the Chromium binary path, or `playwright` to use Playwright's cached Chromium.

## Contributing

Pull requests must pass `bun run check`. See [AGENTS.md](https://github.com/MahmoudOmiesh/figwright/blob/main/AGENTS.md) for verification checks and [SECURITY.md](https://github.com/MahmoudOmiesh/figwright/blob/main/SECURITY.md) for reporting security issues.

## License

[MIT](LICENSE)
