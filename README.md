# design-to-figma

`d2f` is a command-line tool that lets a coding agent build and edit Figma files through the Plugin API of a logged-in browser tab.

![A source page, its rebuild in Figma, and the pixel diff between them](https://github.com/MahmoudOmiesh/design-to-figma/blob/main/docs/parity.png?raw=true)

*Left: the page in the browser. Middle: the rebuild in Figma. Right: where they differ.*

The agent gets write access to Figma without an API token, a paid plan, or an MCP server. An imported web page becomes a design system, not a picture: components with variants and text properties, color variables, text and effect styles, and auto layout on every frame. The same connection reads any file you can edit and runs Plugin API code in it.

## Quick start

You need Node.js 22.1 or later, a Chromium-based browser, and edit access to a Figma file. Run the commands in a project folder, after `npm init -y` in an empty one.

```bash
npm install design-to-figma
npx d2f browser
npx d2f doctor --file "<link>"
npx d2f example ./lumen
npx d2f run ./lumen --file "<link>"
```

1. `browser` opens Figma in a browser profile of its own. Log in there once, and open the file to build in.
2. `doctor` checks the browser, the file, and edit access. `<link>` is the file's URL, in quotes, since it holds `?` and `&`.
3. `example` copies a captured landing page and its spec into `./lumen`.
4. `run` builds it on the file's current page and exports each screen to `./lumen/out/screens/`. Open those PNG files, then look at the page in Figma.

With another package manager, install and run the CLI like this:

| Package manager | Install | Run a command |
| --- | --- | --- |
| pnpm | `pnpm add design-to-figma` | `pnpm exec d2f <command>` |
| Yarn, Plug'n'Play included | `yarn add design-to-figma` | `yarn d2f <command>` |
| Bun | `bun add design-to-figma` | `bunx d2f <command>` |

To hand the work to a coding agent, give it a prompt like this one:

```text
Rebuild <URL or path to an HTML file> in my Figma file <link> with design-to-figma.
Install it with npm install design-to-figma, read node_modules/design-to-figma/README.md,
and follow "Import a page". Set D2F_FILE="<link>" in the environment of every d2f command.
Before you call it done, show me the exported screens and the parity images.
```

## Import a page

```bash
export D2F_FILE="<link>"
npx d2f capture ./landing https://example.com
npx d2f outline ./landing
npx d2f run ./landing
npx d2f parity ./landing
```

`D2F_FILE` names the Figma file for every command that opens one, so none of them needs `--file`.

1. `capture` renders a URL or a local HTML file at 1440x900 into `snapshot.json`, images, `ref/page.png`, and a starter `index.ts` if there is none. Each line that starts with `!` names something the importer cannot carry over.
2. `outline` prints the page as a tree of tags and classes, with icon paths and color tokens.
3. Write the spec in `./landing/index.ts`. See [Write the spec](#write-the-spec).
4. `run` builds the design, audits it, and exports every screen to `./landing/out/screens/`. It exits 0 only when the build is clean and takes the place of earlier output. Otherwise it names the fallbacks, dropped blocks, audit problems, or reason it refused.
5. `parity` writes the source, the rebuild, and their diff for each section to `./landing/out/parity/`. It compares the build the last `run` left, its draft included, and refuses another file than the one that run built in. Open every image, since a low mismatch can hide a block that moved. Text-heavy sections bottom out at 1 to 2%, because Figma draws glyphs slightly wider than Chrome.

`--page` names the page to build on. Without a source, `capture` takes the Figma Make embed in the open file. `build` writes a console script and a development plugin, for use without the debugging browser.

## Design something new

Write the design as an HTML page that follows [Prepare the page](#prepare-the-page). Then import it as above, with the HTML file as the source: `npx d2f capture ./new ./new.html`. The Lumen example's `source/index.html` is a complete page to start from.

## Read and edit an existing file

```bash
npx d2f inspect --file "<link>"
npx d2f inspect --node <id> --depth 3 --file "<link>"
npx d2f inspect --css tokens.css --file "<link>"
npx d2f eval edit.js --file "<link>"
```

`inspect` prints the pages, the variables with each mode's value, the styles, and the components with their property keys and ids, as JSON. `--node` and `--selection` print layers as a tree. `--css` writes the color and number variables as CSS custom properties. `eval` runs Plugin API code in the file. [docs/recipes.md](docs/recipes.md) holds tested scripts for common edits, and [docs/figma-api.md](docs/figma-api.md) lists the API behaviours to know before you write your own. A view-only file has no Plugin API, so `inspect` and `eval` fail on it. `shot` saves a screenshot of its tab instead.

## Write the spec

The importer infers layout, styles, and tokens. The spec holds the calls only a designer can make: which elements are sections, which are components, what their variants are, and what the icons are called.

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

- **`name`** owns the output. See [What a rerun does](#what-a-rerun-does). It must not be blank, and no two components or sections may share a name.
- **Sections** are the page's top-level parts, in order. With `screens: true`, each one becomes its own frame.
- **Components.** Every element a rule matches becomes an instance. Elements with one variant value may differ in text, icons, colors, borders, corners, and shadows, but not in structure or layer sizes. Otherwise the run reports a fallback that names the element. Give it its own variant value, or narrow the match.
- **Text properties.** Each text layer in a component becomes a text property named after its BEM element: `card__title` gives `Title`. Give each a placeholder in `text`, or editing the main's text rewrites every instance that shows the same text.
- **Icons** are keyed by a fragment of the path data that `outline` prints.
- **`font`** is the page's font family. Figma must offer it, as it offers Google Fonts.

[src/spec.ts](https://github.com/MahmoudOmiesh/design-to-figma/blob/main/src/spec.ts) documents every option, including `spacing`, `radii`, `grid`, and `links`.

## Prepare the page

When you write the source page, these choices decide the quality of the result:

- **Use BEM class names.** `card__media` names its frame `Media`, and `button--ghost` gives a rule its variant.
- **Declare colors as `:root` custom properties, and set them with `var(--token)`.** Each one becomes a color variable. A color the page never names stays a raw paint, and the audit counts it.
- **Lay out with flex and grid.** They become auto layout. Replace negative margins with padding or absolute positioning, since auto layout has no negative padding.
- **Give each element at most one outer shadow.** The importer drops inset shadows and shadows with several layers.
- **Give a link its own element** when it must navigate in the prototype.
- **Lay several screens side by side in one view**, one element per screen, and set `screens: true`.

## What a rerun does

A run builds on a page of its own, then checks the output of the same `name` on the target page:

1. It refuses when that name has output on another page, when someone edited the output, or when a layer, variable, style, or prototype link elsewhere uses a part that the build has no namesake for or that d2f cannot move. `--force` skips these refusals. Ask the person first, since it discards their edits.
2. It replaces the output when the build is clean: no fallbacks, unknown text placeholders, dropped blocks, lost text or images, or audit problems, and every part that something elsewhere uses has exactly one namesake in the old output and in the build. It moves the outside uses to the new parts, then removes the old output.
3. Otherwise it leaves the page as it was and puts the build on a page named `<name> (d2f draft)`. `--force` never replaces with a build that has problems.

Before it builds, a run removes the draft an earlier run of the name left, unless someone edited it or uses its parts. Then the draft becomes `<name> (edited draft)`, and d2f lets go of it. When `--page` names a page the file does not have, the build page becomes that page, and the file gets no page when the build stays a draft.

A failure reports `outcome: "failed"`, lists each change that stayed in `committed`, and says in `reason` where the new build is. A replace that fails before it removes the old output undoes its own changes. A run never leaves an empty page behind.

## Output for agents

- `--json` prints one JSON object on stdout, typed in [cli/result.ts](cli/result.ts), which the package ships, and sends the lines for people to stderr. The exit status is 0 only when the object says `"ok": true`.
- `run` records the build it made, its file, page, and node ids, in `<dir>/out/design.json`. `audit <dir>` and `parity <dir>` read it.
- Any error under `--json`, a bad command, flag, argument, or number included, prints `{ "command", "ok": false, "error" }` and exits 1.
- `--file` takes the file's URL or key, matched exactly. `run` and `eval` write, so they need it or `D2F_FILE`. Read commands take the one open file without it. `outline`, `example`, `build`, and `browser` open no Figma file and take no `--file`.
- `d2f --help` lists the commands. `d2f --version` and `doctor --json` give the version.
- Keep the browser window visible. Chromium throttles a background tab, and commands can then time out.

## Trust and safety

- While the debugging browser runs, any program on this computer can drive its Figma login through the port, which listens on 127.0.0.1 only. Close the browser to end the session.
- d2f sends code only to a browser that runs with its own profile, `~/.cache/design-to-figma-profile`, as `chrome://version` reports it. Delete that folder to log out.
- Specs and `eval` scripts run in the logged-in Figma page itself, never in Node. They have that page's full access: every file the account can open, its cookies, and Figma's own requests. Run only code you trust.
- `capture` loads the page in a separate browser context without the Figma login. For a local HTML file, it serves the file's folder and everything below it to that page, so keep the page in a folder of its own.
- A tab takes one `run` or `eval` at a time, and a second one refuses. A write refuses when its file is open in two tabs, and when the tab no longer shows that file. A write that times out may still be running, so check `doctor` before you retry.
- `doctor` lists who else is in the file, when Figma reports it. Their edits can collide with a run.

## Requirements

- Node.js 22.1 or later, on Linux, macOS, or Windows.
- A Chromium-based browser. `d2f browser` looks for Chrome, Chromium, Edge, Brave, and Helium. Set `D2F_BROWSER` for any other.
- A Figma account that can edit the file. A run builds on a page of its own, so it needs one page more than the file has, after it removes the earlier draft of its name. Figma's free Starter plan allows three pages per file.

## Environment variables

- `D2F_FILE` names the Figma file, as `--file` does. `--file` wins when you give both.
- `D2F_BROWSER` is the path of the browser that `d2f browser` starts.
- `CDP_PORT` is the debugging port. The default is 9333.

## Limits

- The importer ignores CSS transforms other than `translateY` and rotation. It approximates background blur.
- `capture` converts SVG, WebP, AVIF, and GIF images to PNG, and leaves out an image it cannot read, with a warning.
- Translucent token colors stay raw paints, since Figma draws a variable-bound paint at full opacity inside instances.
- A text field's value or placeholder comes through as text.
- A spec resolves bare imports from `node_modules`. Under Yarn Plug'n'Play, a spec can import only `design-to-figma` and its own files.

## Contributing

Report bugs and propose changes through [GitHub issues](https://github.com/MahmoudOmiesh/design-to-figma/issues) and pull requests. A pull request must pass `bun run check`. [AGENTS.md](https://github.com/MahmoudOmiesh/design-to-figma/blob/main/AGENTS.md) lists the checks for engine changes. [CHANGELOG.md](CHANGELOG.md) lists what changed in each version. Report security problems as [SECURITY.md](https://github.com/MahmoudOmiesh/design-to-figma/blob/main/SECURITY.md) describes.

## License

[MIT](LICENSE)
