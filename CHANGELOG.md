# Changelog

## Unreleased

## 0.1.0

First release of figwright.

### CLI and browser automation

- Added `browser`, `tabs`, `open`, `close`, and `doctor` to manage an isolated Chromium profile at `~/.cache/figwright-profile`, detect system and Playwright Chromium builds, deduplicate tabs, and verify file edit access.
- Added `inspect` to read pages, variables, styles, components, and layer trees as JSON, and `--css` to export color and number variables as CSS custom properties.
- Added `eval` to run Plugin API code in the open file, with `--bundle` for multi-file TypeScript and JavaScript imports and `--read-only` for non-mutating queries.
- Added `shot`, `export`, `audit`, and `tree` to export nodes or pages as PNGs, audit builds, and print stable JSON trees.
- Enforced `--file` or `FIGWRIGHT_FILE` on write commands, a per-tab write lock, `chrome://version` profile verification, early view-only detection, and duplicate-tab rejection on writes.

### Web-to-Figma import

- Added `capture` to render a URL, local HTML file, or Figma Make embed into `snapshot.json`, images, `ref/page.png`, and a starter `index.ts`. Runs headless when `figwright browser` is not open.
- Added `outline`, `run`, `parity`, and `build` to inspect captured trees, build Figma components and tokens, compare rebuilt sections against `ref/page.png`, and bundle offline scripts or development plugins.
- Added safe reruns that replace prior output only when the build is clean, the existing output is unedited, and every external reference migrates unambiguously. Failed replacements roll back automatically before removing old output.

### Packaging and agent skill

- Shipped the agent skill in `skills/figwright/` for installation with `npx skills add MahmoudOmiesh/figwright`.
- Shipped TypeScript types in `index.d.ts` and JSON result types under `figwright/result` (`cli/result.ts`), targeting Node.js 22.1 or later across npm, pnpm, Yarn Plug'n'Play, and Bun.
