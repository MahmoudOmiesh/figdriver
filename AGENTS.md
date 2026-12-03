# figwright

Run the CLI locally with `bun cli/main.ts <command>` or `bun run --silent figwright <command>`. Update `README.md` and `skills/figwright/` in the same diff as any command, flag, or behavior change. Add user-visible changes to `CHANGELOG.md` under `## Unreleased`.

## Runtime boundaries

- `src/core/` holds pure TypeScript shared across Node, the Figma tab, and tests (`tsconfig.core.json`, zero DOM or Figma typings).
- `src/core/protocol.ts` owns every type crossing between the Figma tab and the CLI. Type tab return values against it so renamed fields fail typecheck instead of breaking `--json` output.
- `src/figma/` runs inside the Figma browser tab with `@figma/plugin-typings`.
- `src/page/capture.ts` runs inside the captured web page (`tsconfig.page.json`, DOM typings only).
- `cli/` runs in Node (`tsconfig.cli.json`, zero `@figma/plugin-typings`). Keep `cli/result.ts` types-only; put shared CLI runtime helpers in `cli/shared.ts`.
- `scripts/` holds dev and release harnesses excluded from the npm tarball.

## Verification

- Run `bun run check` before committing. Fix lint findings in code rather than disabling rules.
- Unit tests cover pure `src/core/` invariants, CLI contracts/security boundaries, and protocol types. Keep Figma Plugin API nodes unmocked in unit tests; prove Figma behavior with `pin` and `e2e`.
- Run `bun run smoke` after packaging, bundling, `index.d.ts`, or CLI export changes.
- Run `FIGWRIGHT_FILE=<scratch> bun run pin out/before <design-dir>...` before engine refactors under `src/`, re-run into `out/after`, and confirm `diff -r out/before out/after` shows only intended changes.
- Run `FIGWRIGHT_FILE=<scratch> bun run e2e` after changing `src/core/rerun.ts`, `src/figma/rerun.ts`, `src/figma/migrate.ts`, `src/figma/owned.ts`, `fingerprintOf` in `src/figma/review.ts`, or the write lock in `cli/cdp.ts`.

## Figma work

- Follow [skills/figwright/SKILL.md](skills/figwright/SKILL.md) when running `figwright` against a Figma file.
- Read [skills/figwright/references/figma-api.md](skills/figwright/references/figma-api.md) before changing node-building code in `src/figma/`.
