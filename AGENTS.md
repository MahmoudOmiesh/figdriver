# figdriver

Run the CLI locally with `bun cli/main.ts <command>`. Update `README.md` and `skills/figdriver/` in the same diff as any command, flag, or behavior change. Add user-visible changes to `CHANGELOG.md` under `## Unreleased`.

## Runtime boundaries

- `src/core/` is pure TypeScript shared by Node, the Figma tab, and tests (`tsconfig.core.json`, no DOM or Figma typings).
- `src/core/protocol.ts` owns every type that crosses between the Figma tab and the CLI. Type tab return values against it so a renamed field fails typecheck instead of breaking `--json` output.
- `src/figma/` runs in the Figma browser tab with `@figma/plugin-typings`.
- `src/page/capture.ts` runs in the captured web page (`tsconfig.page.json`, DOM typings only).
- `cli/` runs in Node (`tsconfig.cli.json`, no `@figma/plugin-typings`). Keep `cli/result.ts` types-only. Put shared CLI runtime helpers in `cli/shared.ts`.
- `scripts/` holds dev and release harnesses excluded from the npm tarball.

## Verification

- Run `bun run check` before committing. Fix lint findings in code, never by disabling rules.
- Unit tests cover pure `src/core/` invariants, CLI contracts, security boundaries, and protocol types. Keep Figma Plugin API nodes unmocked. Prove Figma behavior with `pin` and `e2e`.
- Run `bun run smoke` after packaging, bundling, `index.d.ts`, or CLI export changes.
- Before an engine refactor under `src/`, run `FIGDRIVER_FILE=<scratch> bun run pin out/before <design-dir>...`. Re-run into `out/after` and confirm `diff -r out/before out/after` shows only intended changes.
- Run `FIGDRIVER_FILE=<scratch> bun run e2e` after changing `src/core/rerun.ts`, `src/figma/rerun.ts`, `src/figma/migrate.ts`, `src/figma/owned.ts`, `fingerprintOf` in `src/figma/review.ts`, or the write lock in `cli/cdp.ts`.

## Figma work

- Follow [skills/figdriver/SKILL.md](skills/figdriver/SKILL.md) when running `figdriver` against a Figma file.
- Read [skills/figdriver/references/figma-api.md](skills/figdriver/references/figma-api.md) before changing node-building code in `src/figma/`.
