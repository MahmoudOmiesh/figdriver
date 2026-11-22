# figwright

**Playwright for Figma.** Drive a Figma file from your terminal or a coding agent. Read it, script it, screenshot it, and rebuild web pages in it as real design systems.

![A source page, its rebuild in Figma, and the pixel diff between them](https://github.com/MahmoudOmiesh/figwright/blob/main/docs/parity.png?raw=true)

_Left: a web page. Middle: figwright's rebuild in Figma. Right: where they differ._

figwright runs Figma's Plugin API inside a browser tab where you're logged in. That gives scripts and agents full read and write access to any file you can edit. You don't need an API token, a paid plan, an MCP server, or a published plugin.

## Quick start

You need Node.js 22.1 or later, a Chromium-based browser, and edit access to a Figma file.

```bash
npm install figwright
npx figwright browser "<file URL>"     # log in once, in figwright's own browser profile
export FIGWRIGHT_FILE="<file URL>"
npx figwright doctor                   # checks the browser, the file, and edit access
```

Then work with the file:

```bash
npx figwright inspect                          # pages, variables, styles, components, as JSON
npx figwright inspect --node 1:23 --depth 3    # one frame as a layer tree
npx figwright eval -e 'figma.currentPage.selection.map((n) => n.name)'
npx figwright shot out/frame.png 1:23          # export a node as PNG
npx figwright inspect --css tokens.css         # variables as CSS custom properties
```

`eval` runs any Plugin API code and prints its result as JSON. Promises are awaited.

## Rebuild a web page in Figma

```bash
npx figwright capture ./landing https://example.com   # render the page and record its layout and styles
npx figwright outline ./landing                       # print it as a tree, to write the spec against
# write ./landing/index.ts: which elements are sections, components, variants, icons
npx figwright run ./landing                           # build, audit, and export every screen
npx figwright parity ./landing                        # diff each rebuilt section against the source
```

The result is a design system, not a picture. You get components with variants and text properties, color variables bound to the page's CSS tokens, text and effect styles, and auto layout on every frame. Rerun after you change the spec. A run replaces its earlier output only when nobody edited it, and otherwise leaves a draft page.

Try it on a ready-made example with `npx figwright example ./lumen && npx figwright run ./lumen`. The full guide is [skills/figwright/references/import.md](skills/figwright/references/import.md).

## With a coding agent

```bash
npx figwright skill            # installs the agent skill into .claude/skills/figwright
npx figwright skill .agents/skills
```

The skill teaches the agent how to connect, which Plugin API behaviours trip scripts up, tested edit recipes, and the import workflow. Then ask for what you want:

```text
Rebuild https://example.com in my Figma file <file URL> with figwright,
and show me the exported screens and parity images before you call it done.
```

Every command takes `--json` and prints one result object, typed in [cli/result.ts](cli/result.ts). The exit status is 0 only when it says `"ok": true`.

## Commands

| Command                                        | Does                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| `browser`, `doctor`                            | Start the debugging browser, and check the connection            |
| `inspect`, `eval`, `shot`, `export`            | Read, script, and screenshot any file you can edit               |
| `capture`, `outline`, `run`, `parity`, `audit` | Import a web page and check the build                            |
| `example`, `build`, `tree`, `skill`            | Example design, offline plugin bundle, engine diffs, agent skill |

`npx figwright --help` describes every command and flag.

## Trust and safety

- While the debugging browser runs, any program on this computer can drive its Figma login through port 9333 on 127.0.0.1. Close the browser to end the session. Delete `~/.cache/figwright-profile` to log out.
- figwright sends code only to a browser running its own profile.
- `eval` scripts and specs run in the logged-in Figma page. They can reach every file the account can open, so run only code you trust.
- `capture` loads pages in a separate browser context without your Figma login. For a local HTML file, it serves that file's folder and everything below it, so keep the page in a folder of its own.
- One `run` or `eval` at a time per tab. A write refuses when its file is open in two tabs.

## Requirements

- Node.js 22.1 or later, on Linux, macOS, or Windows. npm, pnpm, Yarn (Plug'n'Play included) and Bun all work.
- A Chromium-based browser. `figwright browser` looks for Chrome, Chromium, Edge, Brave, and Helium. Set `FIGWRIGHT_BROWSER` for any other.
- A Figma account that can edit the file. An import builds on a page of its own, so it needs one free page. Figma's free Starter plan allows three per file.

`FIGWRIGHT_FILE` names the file, as `--file` does. `CDP_PORT` changes the debugging port, which defaults to 9333.

## Contributing

Pull requests must pass `bun run check`. [AGENTS.md](AGENTS.md) lists the extra checks for engine changes. Report security problems as [SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE)
