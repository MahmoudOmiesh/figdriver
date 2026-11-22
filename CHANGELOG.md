# Changelog

## 0.1.0

First release of figwright, Playwright for Figma.

- `figwright browser` starts a Chromium-based browser with a profile of its own, for the Figma login.
- `figwright doctor` checks the browser, the Figma file, and edit access. It shows who else is in the file, what figwright built there, and any figwright write still running.
- `figwright capture` renders a URL, an HTML file, or a Figma Make embed, and records its layout, styles, images, and color tokens.
- `figwright outline` prints a captured page as a tree of tags and classes.
- `figwright run` rebuilds a captured page in a Figma file with components and variants, variables, text and effect styles, and auto layout. It audits the build and exports each screen.
- A rerun replaces earlier output of the same spec name only when the build is clean, nobody edited that output, and every layer, variable, style, and prototype link elsewhere that uses it can move to the one new part of its name. It moves them, then removes the old output. Otherwise it keeps the build on a draft page.
- A build that loses text or images inside a section stays a draft, and the result names them in `lost`.
- A spec with a blank name, or with two components or sections of one name, fails before anything in Figma changes. A spec that never calls `importDesign`, or calls it twice, builds nothing.
- A run needs one free page. It removes the earlier draft of its name before it builds, and when `--page` names a page the file does not have, its build page becomes that page. It never leaves an empty page behind.
- A run that fails part way returns `outcome: "failed"`, with each change that stayed and where the new build is.
- `out/design.json` records the file, page, and nodes of the build a run made, and `parity` compares that build.
- `figwright parity` compares each rebuilt section with the source page.
- `figwright audit`, `figwright export`, and `figwright shot` check and export what is in the file. `figwright tree` prints what figwright built, to compare two engine versions.
- `figwright inspect` reads any file you can edit as JSON, and `--css` writes its variables as CSS custom properties.
- `figwright eval` runs Plugin API code in the file. The agent skill's `references/recipes.md` holds tested scripts for common edits.
- `figwright build` writes a design as a console script and as a development plugin.
- `figwright example` copies the Lumen example design into a folder.
- `figwright skill` installs the agent skill, which covers connecting, the Plugin API's pitfalls, edit recipes, and the import workflow, into `.claude/skills/figwright` or another skills folder.
- `--json` prints one result object, and every error is one error object. `figwright --version` prints the version.
- `run` and `eval` need `--file` or `FIGWRIGHT_FILE`, and a Figma tab takes one of them at a time. They refuse a file open in two tabs, and a tab that navigated away from the file.
- `inspect --css` gives an alias to a variable it does not export that variable's value, or leaves it out with a warning.
- A spec can import a package that has dependencies of its own under pnpm.
- The package ships `cli/result.ts`, the types of every `--json` result, and this changelog.
- Commands send code only to a browser that runs with figwright's own profile.
