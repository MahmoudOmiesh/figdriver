# design-to-figma

Rebuild a web page in Figma the way a designer would hand it over: components with variants and properties, color and spacing variables, text and effect styles, auto layout on every frame. A coding agent drives it from the command line.

It runs Figma's Plugin API inside a logged-in browser tab, so it needs no Figma MCP server, no API token, and no paid plan. The same connection reads any Figma file you can edit as JSON, exports its variables as CSS, and edits it: see [Other jobs](#other-jobs).

![A source page, its rebuild in Figma, and the pixel diff between them](https://github.com/MahmoudOmiesh/design-to-figma/blob/main/docs/parity.png?raw=true)

*Left: the page in the browser. Middle: the Figma rebuild. Right: where they differ.*

## Start with a prompt

Give your coding agent this repo and a prompt like this one:

```text
Use the design-to-figma repo to rebuild <URL or path to an HTML file> in my Figma file <link>.
Read README.md first and follow "Rebuild a page", with D2F_FILE set to that link for every
d2f command. I want components with variants for the
repeated parts, variables for the page's colors, and auto layout everywhere. Before you call
it done, show me the exported screens and the parity diff.
```

The rest of this file is written for that agent.

## Setup

You need [Node.js](https://nodejs.org) 22 or later, a Chromium-based browser, and a Figma account that can edit the target file. It runs on Linux, macOS, and Windows.

```bash
npm install design-to-figma    # or pnpm add, yarn add, bun add
npx d2f browser    # a separate browser profile: the person logs in to Figma there once and opens the file
npx d2f doctor --file <link>    # done when it prints three ✓ lines
```

For a first build, `npx d2f example ./lumen` copies a captured landing page and its spec into `./lumen`, and `npx d2f run ./lumen --file <link>` builds it in that file and exports its screens to `./lumen/out/screens/`.

`doctor`, `capture`, `run`, `audit`, `export`, `parity`, `shot`, `eval`, `inspect`, `build`, and `example` take `--json`: they then print one JSON object on stdout (the types are in [cli/result.ts](https://github.com/MahmoudOmiesh/design-to-figma/blob/main/cli/result.ts)), send the lines meant for people to stderr, and exit 0 only when the object says `"ok": true`. Every error under `--json`, an unknown command or flag included, prints `{ "command", "ok": false, "error" }` and exits 1.

**Name the file.** `--file <link>` takes the Figma file's URL or its key, and matches the key exactly. `run` and `eval` write, so they refuse without it, even with one file open, and list the open files with their keys. Commands that only read take the one open file when there is no `--file`. Every result from a command that touches Figma carries the file's key and the page it acted on.

Without an install, `npx design-to-figma <command>` (or `pnpm dlx`, `yarn dlx`, `bunx`) runs the same commands. `npx d2f` with no arguments lists every command. Keep the browser window visible while commands run: a background tab is throttled, and commands time out.

## Rebuild a page

Each design is a folder you name, relative to where you run the command, such as `./landing`. Everything a command writes for a design lands inside its folder. The spec's `name` is the design's identity in the Figma file: `run` records it in `<dir>/out/design.json`, and `audit <dir>` and `parity <dir>` find the design's output by it. `npx d2f example <dir>` copies a complete one: its source page, its spec, and its capture.

1. **Capture the page.** `npx d2f capture <dir> <url | file.html[#hash]>` renders it at 1440x900 and writes `snapshot.json`, the images, `assets.gen.ts`, `ref/page.png`, and a starter `index.ts` when the folder has none. SVG, WebP, AVIF, and GIF images become PNG. An image that cannot be read is left out with a warning. A capture that fails leaves the previous one in place. Lines that start with `!` name things the importer cannot carry over. If the page is yours, fix them and capture again.
2. **Read the page's structure.** `npx d2f outline <dir>` prints its tags and classes as a tree, with each icon's path data and the page's color tokens.
3. **Write the spec**, `<dir>/index.ts`. See [Write the spec](#write-the-spec).
4. **Build it.** `npx d2f run <dir> --file <link> [--page <name or id>]` builds the design in that Figma file, on the named page (created if missing) or else the file's current page, audits it, and exports every screen to `<dir>/out/screens/`. It exits 0 only when there are no fallbacks, every block of the page that holds text or images is in a section, and the audit is clean. Its warnings name content that reached no Figma layer, with selectors. Otherwise it leaves earlier output alone and keeps the build on a page named `<name> (d2f draft)`. Fix the spec and rerun until it exits 0.
5. **Compare it with the source.** `npx d2f parity <dir> --file <link>` writes one image per section to `<dir>/out/parity/`, each showing source, rebuild, and diff side by side. Where the rebuild and the source differ in size, the area only one of them covers counts as mismatch. Open every image. Done when the diffs show only the faint outlines of text. Figma draws glyphs slightly wider than Chrome, so 1 to 2% mismatch is the floor on text-heavy sections, and a low number can still hide a block that moved.
6. **Show the person** the PNGs in `<dir>/out/screens/` and the parity images.

A run replaces what an earlier run of the same spec `name` built on the page it builds on, and the variables and styles it made. Layers, variables and styles elsewhere in the file that use those components, variables or styles move to the new ones of the same name, and so do prototype links and flows that lead to its screens. It refuses when that output changed since it was built, when the name already has output on another page, or when such a use has no counterpart in the new build or cannot be moved. Until it replaces, the page it builds on stays as it was. `--force` replaces it anyway, edits included, so ask the person first. To keep edited output, give the spec a new `name`. A draft page that someone edits is left to them, renamed `<name> (edited draft)`, and the next draft goes on a new page. If a replace fails part way, it undoes what it changed and keeps the build as a draft. The result's `committed` lists any change that stayed.

## Write the spec

The importer infers layout, styles, and tokens. The spec holds the calls only a designer can make: which elements are the page's sections, which are components, what their variants are, and what the icons are called.

```ts
import { importDesign, type Match } from "design-to-figma";
import { images } from "./assets.gen";
import snapshot from "./snapshot.json";

const has = (cls: string): Match => (el) => el.cls.includes(cls);

importDesign({
  name: "Acme",
  snapshot,
  images,
  sections: [
    { name: "Navbar", match: has("navbar") },
    { name: "Hero", match: has("hero") },
  ],
  components: [
    { name: "Button", match: has("button"), text: { Label: "Button" },
      variant: { property: "Style", value: (el) => (el.cls.includes("button--ghost") ? "Ghost" : "Primary") } },
    { name: "Feature Card", match: has("feature") },
  ],
  icons: { "M5 12h14": "Arrow Right" },
});
```

- **Options.** `src/spec.ts` documents every option, including `screens`, `font`, `spacing`, `radii`, `grid`, and `links`.
- **Sections** are the page's top-level parts, in order. With `screens: true` each one becomes its own frame. Name them `Flow/Screen` and each flow gets a row.
- **Components.** Every element a rule matches becomes an instance. Elements with the same variant value may differ in text, icons, colors, borders, corners and shadows. They must share structure, auto layout and layer sizes, or the run reports a fallback that names the differing element: give the odd ones their own variant value, or narrow the match. A section rule that matches several elements works the same way.
- **Text properties.** Each text layer in a component becomes a text property named after the layer: `card__title` gives "Title", and a layer with no BEM element class is "Heading", "Paragraph", or "Label". Give each one a placeholder in `text`. An instance whose text equals the component's default follows the main component, so without a placeholder, editing the main rewrites those instances. A run fails on a placeholder that names no layer.
- **Icons** are keyed by a fragment of the path data that `outline` prints. Unnamed icons take the name of the element that holds them.
- **Fonts.** Set `font` to the page's family. It must be one Figma offers in the browser, such as a Google Font.

## Prepare the page

When you write the source page yourself, these choices decide the quality of the Figma file:

- **Class names become layer names.** Use BEM: `card__media` names its frame "Media", and `button--ghost` gives a rule its variant. A short text layer outside a component is named by its own text.
- **`:root` custom properties become color variables.** A token declared as `var(--other)` becomes an alias. Each color binds to the token the element set it with, so two tokens of one value stay apart. Set colors with `var(--token)`: a color several tokens share, set without one, binds to one of them by value, with a warning. Colors the page never names stay raw paints, and the audit counts them.
- **Flex and grid become auto layout.** Use them for all layout. Replace negative margins with padding or absolute positioning, since auto layout rejects negative padding.
- **One outer shadow per element.** Shadows with several layers, and inset shadows, are dropped.
- **Give a link its own element** when it must navigate in the prototype. Text inside a sentence merges into its paragraph.
- **For screens, lay them side by side in one view**, one element per screen, and capture that view with `screens: true` in the spec.

## What lands in the file

- A `Color` variable collection, a `Dimension` collection when the spec gives `spacing` or `radii`, text styles named by role and size, and one effect style per shadow.
- Three sections on the current page: the rebuilt page or screens, a **Sections** section with one component per page section, and a **Components** section with the icons and components.
- The output lands to the right of everything already on the page. A rebuild of a Figma Make embed instead takes the place of the embed it was captured from and hides it, so the embed can be compared or deleted later. When the page holds several embeds, the capture cannot tell which one it is, and the rebuild lands beside them.

## Other jobs

- **Read a file and extract its design system.** `npx d2f inspect` prints any Figma file you can edit as JSON: its pages, variables with each mode's value, styles, and components with their property keys and ids. `--node <id>` or `--selection` prints layers as a tree. `--css tokens.css` writes the color and number variables as CSS custom properties. A view-only file has no Plugin API, so it cannot be inspected: `npx d2f shot out/tab.png` saves a screenshot of its tab instead.
- **Edit a file.** [docs/recipes.md](docs/recipes.md) holds tested `npx d2f eval` scripts that change a text, swap a variant, bind a fill to a variable, place an instance, and build a new screen from the file's own components and variables. Read [docs/figma-api.md](docs/figma-api.md) before you write your own.
- **Design something new.** Write the design as an HTML page that follows [Prepare the page](#prepare-the-page). Then capture it, write the spec, and run it as in [Rebuild a page](#rebuild-a-page). `npx d2f example <dir>` copies a complete design to start from.
- **Figma Make embeds.** `npx d2f capture <dir>` with no source captures the Make preview running in the open file, which has no layers of its own.
- **Scripting any Figma or FigJam file.** `npx d2f eval <file.js> | -e '<code>' --file <link> [--page <name or id>]` runs Plugin API code and prints its result.
- **Without the debugging browser.** `npx d2f build <dir>` writes `<dir>/out/<folder>.js`, which you can paste into the browser console of a Figma file, and `<dir>/out/plugin/`, which loads as a development plugin through its `manifest.json`.

## Trust and safety

- While the debugging browser runs, any program on this computer can drive its logged-in Figma session through the debugging port. The port listens on 127.0.0.1 only.
- d2f runs a spec only inside the Figma tab: `build` and `run` bundle it without running it on this computer. Specs and `npx d2f eval` scripts run there with the person's Figma permissions. Run only code you trust.
- `npx d2f capture` loads the page in a throwaway browser context without the Figma login, and deletes the context afterwards.
- The Figma login lives in its own profile at `~/.cache/design-to-figma-profile`. Delete that folder to log out and clear it.
- Close the browser to end the session.

## Environment

- `D2F_FILE`: a Figma file's URL or key, as `--file` takes it. `--file` wins when both are given.
- `D2F_BROWSER`: path to the browser to launch.
- `CDP_PORT`: the debugging port, 9333 by default.

## Limits

- Transforms other than `translateY` and rotation are ignored. Background blur is approximated.
- Only PNG and JPEG images import.
- Translucent token colors stay raw paints: Figma draws a variable-bound paint at full opacity inside instances.
- A text field's value or placeholder is captured as text.

## Contributing

Report bugs and propose changes through [GitHub issues](https://github.com/MahmoudOmiesh/design-to-figma/issues) and pull requests. A pull request must pass `bun run check`. Report security problems as [SECURITY.md](https://github.com/MahmoudOmiesh/design-to-figma/blob/main/SECURITY.md) describes.

Released under the [MIT license](LICENSE).
