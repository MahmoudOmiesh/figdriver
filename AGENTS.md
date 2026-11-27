# figwright

figwright is a CLI that runs Figma Plugin API code in a logged-in Chromium tab over the Chrome DevTools Protocol. In this repo, invoke commands as `bun run --silent figwright <command>` (or `bun cli/main.ts <command>`) so Bun does not echo the script command to stderr. Update `README.md` and `skills/figwright/` in the same diff as any command, flag, or behavior change.

## Runtime boundaries

- `src/core/` holds pure TypeScript logic shared across Node, the Figma tab, and tests. It compiles with no DOM or Figma typings (`tsconfig.core.json`).
- `src/core/protocol.ts` owns all types that cross between the Figma tab and the CLI. Type tab return values against it so renamed fields fail type-checking instead of breaking `--json` output.
- `src/figma/` runs inside the Figma browser tab with `@figma/plugin-typings`.
- `src/page/capture.ts` runs inside the captured web page with DOM typings only (`tsconfig.page.json`).
- `cli/` runs in Node with zero `@figma/plugin-typings` (`tsconfig.cli.json`). Workflow modules are `cdp.ts` (browser/CDP), `bundle.ts` (esbuild-wasm), `capture.ts`, `parity.ts`, `outline.ts`, `tokens.ts`, `fs.ts`, `result.ts`, and `main.ts` (dispatch).
- `scripts/` holds dev and release harnesses (`smoke.ts`, `pin.ts`, `e2e.ts`, `scratch.ts`) that do not ship in the npm package.

## Verification

- **`bun run check`** is the CI gate (5 tsconfigs, oxlint with anti-slop rules, oxfmt, and unit tests). Fix lint findings in code. Never disable a rule.
- **Unit tests** cover pure `src/core/` invariants, CLI security boundaries, and protocol contracts. Never mock Figma Plugin API nodes in unit tests; prove Figma behavior with `pin` and `e2e`.
- **`bun run smoke`** packs the tarball and verifies installation, `tsc --noEmit` (including `figwright/result`), headless capture, and spec builds across npm, pnpm, Yarn Plug'n'Play, Bun, `npx`, `pnpm dlx`, and `yarn dlx`.
- **`bun run pin`** verifies engine refactors under `src/`. Capture `FIGWRIGHT_FILE=<scratch> bun run pin out/before <design-dir>...` before editing, re-run into `out/after`, and confirm `diff -r out/before out/after` shows only intended changes.
- **`bun run e2e`** is the live-Figma release check for reruns and write safety. Run it after changing `src/core/rerun.ts`, `src/figma/rerun.ts`, `src/figma/migrate.ts`, `src/figma/owned.ts`, `fingerprintOf` in `src/figma/review.ts`, or the write lock in `cli/cdp.ts`.
- `pin` and `e2e` both require `bun figwright browser` running, logged in, with an empty scratch file open. Ask the user for `FIGWRIGHT_FILE` if unset.

## Working in Figma

- When running `bun figwright` against a Figma file, follow `skills/figwright/SKILL.md`.
- Before changing node-building code in `src/figma/`, read `skills/figwright/references/figma-api.md`.
