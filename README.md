# figdriver

Let your coding agent design in Figma, on the free plan. No MCP server, API token or paid seat needed.

- **Design from scratch.** Describe a screen and your agent builds it with real components, styles and variables.
- **Import a web page.** Turn a page you own into editable components.
- **Edit existing files.** Change a design, then check that nothing else moved.

[![A coding agent builds a sign-up screen and its components in an empty Figma file, then recolors the screen and rounds the controls by changing three variables.](https://raw.githubusercontent.com/MahmoudOmiesh/figdriver/main/docs/from-scratch.webp)](https://github.com/MahmoudOmiesh/figdriver/blob/main/docs/from-scratch.mp4)

An agent built this from the two prompts shown, on a free Figma account. The first took about six minutes and the second about one. The video is sped up.

## Try it

You'll need Node.js 22.1 or later and a Chromium-based browser like Chrome. Start with a blank Figma Design file you can edit. Only import pages you own or have permission to use.

### With a coding agent

Install the [figdriver skill](https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/SKILL.md) in your project. The skill installer needs Node.js 22.20 or later.

```bash
npx skills add MahmoudOmiesh/figdriver
```

Give your agent the URL of your Figma file. Sign in to Figma once in the browser figdriver opens.

To design something new:

> Use figdriver to design a mobile sign-up screen in this Figma file. Make the buttons and inputs components, and show me a screenshot when you're done.

To import a page, add its URL:

> Use figdriver to import my pricing page into this Figma file. Leave out the header and footer. Make the plan cards instances of one component. Show me how the result compares with the page.

### From the terminal

Paste the full URL of your Figma file, including `https://`, between the quotes.

```bash
export FIGDRIVER_FILE="<Figma file URL>"
npx figdriver browser open "$FIGDRIVER_FILE"
```

Sign in once and keep the file visible in that window. Run `npx figdriver doctor` to confirm edit access.

Use your page's URL and a new folder for the capture.

```bash
npx figdriver import capture ./pricing http://localhost:3000/pricing
npx figdriver import preview ./pricing
```

The preview lists the components and how many times each one appears. If the list looks right, build the page in Figma.

```bash
npx figdriver import run ./pricing
```

## Import a web page

[![A web page imported into Figma. Editing one card component updates all four cards.](https://raw.githubusercontent.com/MahmoudOmiesh/figdriver/main/docs/import.webp)](https://github.com/MahmoudOmiesh/figdriver/blob/main/docs/import.mp4)

The four cards on this [shadcn/ui dashboard](https://github.com/shadcn-ui/ui/tree/main/apps/v4/app/%28app%29/examples/dashboard) become instances of one component. Change its fill and all four turn green. Each keeps its own numbers. [Example license](https://github.com/MahmoudOmiesh/figdriver/blob/main/docs/SHADCN-LICENSE)

## Edit an existing file

To change one price, give your agent the file URL and a request like this.

> Change the Pro plan from `$29/mo` to `$59/mo`. Keep the card linked to its component. Check what else changed on the page and show me the card before and after.

You can preview the edit and have figdriver skip it if someone already changed the price. After the edit, figdriver can check the whole page and show you which layers moved. A failed check leaves the edit in place.

## How it works

figdriver connects to your signed-in Figma tab in Chromium over the Chrome DevTools Protocol (CDP) and runs Figma's Plugin API there, with the same edit access you have. For imports, it also reads the rendered page and looks for repeated elements.

[Figma's MCP server](https://developers.figma.com/docs/figma-mcp-server/rate-limits-access/) limits free accounts to 20 read calls a month, and editing the canvas through it needs a paid or Education plan. figdriver doesn't use it.

## Reference

[Commands and examples](https://github.com/MahmoudOmiesh/figdriver/blob/main/docs/commands.md) · [Import guide](https://github.com/MahmoudOmiesh/figdriver/blob/main/skills/figdriver/references/import.md)

## Contributing

Run `bun run check` before opening a pull request.

[Contributing guide](https://github.com/MahmoudOmiesh/figdriver/blob/main/CONTRIBUTING.md) · [Agent instructions](https://github.com/MahmoudOmiesh/figdriver/blob/main/AGENTS.md) · [Changelog](https://github.com/MahmoudOmiesh/figdriver/blob/main/CHANGELOG.md) · [Security](https://github.com/MahmoudOmiesh/figdriver/blob/main/SECURITY.md)

## License

[MIT](https://github.com/MahmoudOmiesh/figdriver/blob/main/LICENSE)
