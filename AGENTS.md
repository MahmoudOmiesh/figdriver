# figdriver

Run the CLI locally with `bun cli/main.ts <command>`. Update `docs/commands.md`, `skills/figdriver/`, and `.claude/settings.json` (read-only commands) in the same diff as any command, flag, or behavior change. Add user-visible changes to `CHANGELOG.md` under `## Unreleased`.

## Runtime boundaries

- `src/core/` is pure TypeScript shared by Node, the Figma tab, and tests (`tsconfig.core.json`, no DOM or Figma typings).
- `src/core/protocol.ts` owns every type that crosses between the Figma tab and the CLI. Type tab return values against it so a renamed field fails typecheck instead of breaking `--json` output.
- `src/figma/` runs in the Figma browser tab with `@figma/plugin-typings`.
- `src/page/capture.ts` runs in the captured web page (`tsconfig.page.json`, DOM typings only).
- `cli/` runs in Node (`tsconfig.cli.json`, no `@figma/plugin-typings`). Keep `cli/result.ts` types-only.
- `scripts/` holds dev and release harnesses excluded from the npm tarball.

## One way to implement changes

- **CLI command or flag**: declare in `cli/main.ts` (`OPTIONS`, `VALUES`, `COMMANDS` with usage flags matching `flags`), implement in the matching `cli/commands/<group>.ts` using `say`, `withFigma`/`withWrite` (`cli/session.ts`), and `cli/shared.ts`, and type `--json` output in `cli/result.ts`.
- **Tab ↔ CLI RPC**: add the method to `InspectApi` in `src/core/protocol.ts`, implement in `src/figma/inspect.ts` or `src/figma/read.ts` (shared Figma node helpers live in `src/figma/owned.ts`), and call via `inspect(s, ...)` (reads) or `withWriteInspect(...)` (writes) in `cli/`. Use `NodeTarget` for `--node` / `--selection` / `--page` targets.
- **CSS, color, and paint math**: `src/core/color.ts` + `src/core/css.ts` (`parseColor`, `rgb`, `rgbaOf`, `hexOf`, `hexAlphaOf`, `cssGradientAngle`, `cssCropTransform`).
- **Canonical types**: spec and snapshot types come from `src/core/types.ts`; protocol types come from `src/core/protocol.ts`.
- **Comments**: write self-explanatory code with almost no comments. Keep only required `// SAFETY:` assertions and public API contract JSDoc in `index.d.ts`, `cli/result.ts`, and `src/core/types.ts`.

## Verification

- Run `bun run format` to auto-fix spacing and formatting, then `bun run check` before committing; fix remaining lint findings in code rather than disabling rules.
- Unit tests cover pure `src/core/` invariants, CLI contracts, security boundaries, and protocol types. Keep Figma Plugin API nodes unmocked. Prove Figma behavior with `pin` and `e2e`.
- Run `bun run gradients` after changing `src/core/color.ts` or `src/core/css.ts`.
- Run `bun run geometry <design-dir>...` before and after changing `src/core/layout.ts`. It reports the containers whose inferred auto layout would misplace children; `-v` shows where.
- Run `bun run smoke` after packaging, bundling, `index.d.ts`, or CLI export changes.
- Before an engine refactor under `src/`, run `FIGDRIVER_FILE=<scratch> bun run pin out/before <design-dir>...`. Re-run into `out/after` and confirm `diff -r out/before out/after` shows only intended changes.
- Run `FIGDRIVER_FILE=<scratch> bun run e2e` after changing `src/core/rerun.ts`, `src/figma/rerun.ts`, `src/figma/migrate.ts`, `src/figma/owned.ts`, `fingerprintOf` in `src/figma/review.ts`, or the write lock in `cli/cdp.ts`.

## Figma work

- Follow [skills/figdriver/SKILL.md](skills/figdriver/SKILL.md) when running `figdriver` against a Figma file.
- Read [skills/figdriver/references/figma-api.md](skills/figdriver/references/figma-api.md) before changing node-building code in `src/figma/`.
