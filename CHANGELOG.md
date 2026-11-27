# Changelog

## 0.1.0

First release of figwright, a CLI and design-system importer that drives Figma through its Plugin API.

### Core CLI and browser automation

- `figwright browser [url | stop]` starts or stops a Chromium browser with an isolated profile (`~/.cache/figwright-profile`), detecting system Chromium browsers and Playwright's cached Chromium (`FIGWRIGHT_BROWSER=playwright`).
- `figwright tabs`, idempotent `figwright open <url>`, and `figwright close [url|key|tab-id] [--duplicates]` list open tabs with duplicate-file warnings, focus existing tabs without opening duplicates, and close specific or duplicate tabs.
- `figwright` detects view-only Figma files early and suggests duplicating to drafts instead of waiting the full startup timeout.
- `figwright doctor` verifies the browser profile, Figma file, edit access, active collaborators, figwright-built designs, and in-progress writes.
- `figwright inspect` reads pages, variables, styles, and components as JSON, inspects layer trees with `--node` or `--selection`, and exports color and number variables as CSS custom properties with `--css`. When a variable aliases an unexported local variable, `--css` inlines that target's value or skips external aliases with a warning.
- `figwright eval` executes Plugin API code in the open file, awaits promises, and prints JSON. Supports `--bundle` (automatic for `.ts`) to bundle multi-file imports in-process, and `--read-only` for non-mutating queries.
- `figwright shot` exports one node, multiple `--node` ids in a single connection, or the tab itself; `figwright export [--page]` exports figwright screens or any page's frames; `figwright audit` and `figwright tree` check builds and dump stable trees.
- Write commands (`run` and `eval`) require `--file` or `FIGWRIGHT_FILE`, enforce a per-tab write lock, verify the debugging browser's profile via `chrome://version`, and reject files open in multiple tabs.

### Web-to-Figma import and safe reruns

- `figwright capture` captures a URL, local HTML file, or Figma Make embed into `snapshot.json`, images, `ref/page.png`, and a starter `index.ts`. Runs in an ephemeral headless Chromium automatically when `figwright browser` is not running.
- `figwright outline` prints a collapsed tree of tags, classes, icon paths, and color tokens for writing specs.
- `figwright run` builds components, variants, text properties, color variables, text and effect styles, and auto layout in Figma, audits the build, exports screens, and records the build in `out/design.json`.
- Safe reruns replace existing output only when the build is clean, the existing output is unedited, and every external instance, variable binding, style binding, and prototype link can migrate unambiguously. Otherwise the new build stays on a draft page and leaves existing work intact. Failures before deleting old output roll back automatically.
- `figwright parity` compares each rebuilt section against `ref/page.png` and writes side-by-side diff sheets.

### Packaging and agent tooling

- `figwright build` bundles a spec in-process with `esbuild-wasm` into an offline console script and development plugin, resolving browser entries and pnpm stores.
- `figwright example` copies the Lumen landing-page example into a new directory.
- `figwright skill` installs the agent skill (`SKILL.md`, Plugin API reference, edit recipes, and import guide) into `.claude/skills/figwright` or a custom directory.
- Ships typed `--json` result definitions under `figwright/result` (`cli/result.ts`), `index.d.ts`, and supports Node 22+ across npm, pnpm, Yarn Plug'n'Play, and Bun.
