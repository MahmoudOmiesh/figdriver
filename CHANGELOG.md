# Changelog

## 0.1.0

First release.

- `d2f browser` starts a Chromium-based browser with a profile of its own, for the Figma login.
- `d2f doctor` checks the browser, the Figma file, and edit access. It shows who else is in the file, what d2f built there, and any d2f write still running.
- `d2f capture` renders a URL, an HTML file, or a Figma Make embed, and records its layout, styles, images, and color tokens.
- `d2f outline` prints a captured page as a tree of tags and classes.
- `d2f run` rebuilds a captured page in a Figma file with components and variants, variables, text and effect styles, and auto layout. It audits the build and exports each screen.
- A rerun replaces earlier output of the same spec name only when the build is clean, nobody edited that output, and every layer, variable, style, and prototype link elsewhere that uses it can move to the one new part of its name. It moves them, then removes the old output. Otherwise it keeps the build on a draft page.
- A build that loses text or images inside a section stays a draft, and the result names them in `lost`.
- A spec with a blank name, or with two components or sections of one name, fails before anything in Figma changes. A spec that never calls `importDesign`, or calls it twice, builds nothing.
- A run needs one free page. It removes the earlier draft of its name before it builds, and when `--page` names a page the file does not have, its build page becomes that page. It never leaves an empty page behind.
- A run that fails part way returns `outcome: "failed"`, with each change that stayed and where the new build is.
- `out/design.json` records the file, page, and nodes of the build a run made, and `parity` compares that build.
- `d2f parity` compares each rebuilt section with the source page.
- `d2f audit`, `d2f export`, and `d2f shot` check and export what is in the file. `d2f tree` prints what d2f built, to compare two engine versions.
- `d2f inspect` reads any file you can edit as JSON, and `--css` writes its variables as CSS custom properties.
- `d2f eval` runs Plugin API code in the file. `docs/recipes.md` holds tested scripts for common edits.
- `d2f build` writes a design as a console script and as a development plugin.
- `d2f example` copies the Lumen example design into a folder.
- `--json` prints one result object, and every error is one error object. `d2f --version` prints the version.
- `run` and `eval` need `--file` or `D2F_FILE`, and a Figma tab takes one of them at a time. They refuse a file open in two tabs, and a tab that navigated away from the file.
- `inspect --css` gives an alias to a variable it does not export that variable's value, or leaves it out with a warning.
- A spec can import a package that has dependencies of its own under pnpm.
- The package ships `cli/result.ts`, the types of every `--json` result, and this changelog.
- Commands send code only to a browser that runs with d2f's own profile.
