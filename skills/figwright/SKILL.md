---
name: figwright
description: Drive a Figma file from the terminal with figwright, which runs Plugin API code in a logged-in browser tab. Use to read, edit, script, or screenshot a Figma file, or to rebuild a web page or HTML design in Figma.
---

# figwright

figwright runs Figma's Plugin API in a browser tab where the person is logged in, so you can read and write any Figma file they can edit. You don't need an API token or an MCP server. Run it as `npx figwright` (`pnpm exec figwright`, `yarn figwright`, `bunx figwright`). Every command takes `--json` and prints one result object on stdout. Exit status 0 means `"ok": true`.

## Connect

1. Run `npx figwright browser "<file URL>"`. It opens Figma in a browser profile of its own. If Figma asks for a login, ask the person to log in there once.
2. Set `FIGWRIGHT_FILE="<file URL or key>"` in the environment of every command. `run` and `eval` write, so they refuse without it.
3. Run `npx figwright doctor`. You're connected when every line starts with `✓`. Otherwise it says what to fix. `doctor` also lists who else is in the file. Their edits can collide with yours, so tell the person when someone is.

## Read or edit an existing file

1. Read [references/figma-api.md](references/figma-api.md) before you write any `eval` script. Each item in it cost an earlier session a failed attempt.
2. Save a restore point: `npx figwright eval -e 'figma.saveVersionHistoryAsync("Before figwright")'`.
3. Read the file. `npx figwright inspect` prints pages, variables, styles, and components with their ids. `npx figwright inspect --node <id> --depth 3` prints layers as a tree.
4. Edit with `npx figwright eval edit.js`. [references/recipes.md](references/recipes.md) holds tested scripts for changing text, swapping variants, binding variables, and building a screen from existing components.
5. Export each node you changed with `npx figwright shot out/check.png <id>`, and open the PNG. You're done when the image shows the change and nothing else moved.

## Rebuild a web page in Figma

Follow [references/import.md](references/import.md): capture the page, write a spec, then run, audit, and compare. You're done when `run` exits 0 and you have opened every PNG in `<dir>/out/screens/` and `<dir>/out/parity/`. The summary numbers can hide a block that moved, so look at the images.

## Rules

- **Ask the person before `run --force`.** It replaces output that someone edited, and their edits are lost.
- **One writer per file and tab.** A second `run` or `eval` refuses while one is running. A write that timed out may still be running, so check `doctor` before you retry.
- **Keep the browser window visible.** Chromium throttles a background tab, and commands then time out.
