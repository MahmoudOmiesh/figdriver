# Changelog

## 0.1.0

First release.

- `d2f browser` starts a Chromium-based browser with a profile of its own, for the Figma login.
- `d2f doctor` checks the browser, the Figma file, and edit access. It shows who else is in the file, what d2f built there, and any d2f write still running.
- `d2f capture` renders a URL, an HTML file, or a Figma Make embed, and records its layout, styles, images, and color tokens.
- `d2f outline` prints a captured page as a tree of tags and classes.
- `d2f run` rebuilds a captured page in a Figma file with components and variants, variables, text and effect styles, and auto layout. It audits the build and exports each screen.
- A rerun replaces earlier output of the same spec name only when the build is clean, nobody edited that output, and every layer, variable, style, and prototype link elsewhere that uses it can move to the new parts. It moves them, then removes the old output. Otherwise it keeps the build on a draft page.
- `d2f parity` compares each rebuilt section with the source page.
- `d2f audit`, `d2f export`, and `d2f shot` check and export what is in the file. `d2f tree` prints what d2f built, to compare two engine versions.
- `d2f inspect` reads any file you can edit as JSON, and `--css` writes its variables as CSS custom properties.
- `d2f eval` runs Plugin API code in the file. `docs/recipes.md` holds tested scripts for common edits.
- `d2f build` writes a design as a console script and as a development plugin.
- `d2f example` copies the Lumen example design into a folder.
- `--json` prints one result object, and every error is one error object. `d2f --version` prints the version.
- `run` and `eval` need `--file` or `D2F_FILE`, and a Figma tab takes one of them at a time.
- Commands send code only to a browser that runs with d2f's own profile.
