# figwright

Playwright for Figma: a CLI that runs Plugin API code in a logged-in Figma browser tab over the Chrome DevTools Protocol. In this repo, run it as `bun figwright <command>`. Its users, people and coding agents, learn it from `README.md` and from the shipped skill in `skills/figwright/`. Change those in the same diff as any command, flag or behaviour they describe.

## Where code runs

- `src/core/`: pure logic. It runs in Node, in the tab and in tests, and is type-checked without Figma or DOM typings. Put logic here when it can be unit-tested.
- `src/figma/`: the Figma tab. `import.ts` builds a design, `rerun.ts` replaces or drafts earlier output, `inspect.ts` and `read.ts` are the read API.
- `src/page/capture.ts`: the captured web page.
- `cli/`: Node. `main.ts` holds the commands, and `cdp.ts` connects to the browser.
- `src/core/protocol.ts` types what crosses from the tab to the CLI. Type the tab's return values against it, so a renamed field breaks the type-check rather than the `--json` output.

## Checks

- **`bun run check`** runs the type-checks, oxlint with the anti-slop rules, the oxfmt check, and the tests. It is the CI gate. Fix a lint finding in the code. Never disable a rule. `bun run lint --fix` and `bun run format` apply the mechanical fixes.
- **Unit tests cover `src/core/` and CLI plumbing, and assert what a user sees.** What happens in Figma is proven by the two checks below, not by mocks.
- **The engine's contract is the file it builds.** For any change under `src/`, run `FIGWRIGHT_FILE=<empty scratch file> bun run pin out/before` on the base, make the change, run it again into `out/after`, then `diff -r out/before out/after`. A refactor shows no diff. A behaviour change shows only the diff you meant.
- **`bun run e2e` is the release check.** It proves in Figma that a rerun replaces clean output, refuses each kind of edit, moves what uses the old output, and leaves a person's work alone. Run it after changing the rerun lifecycle (`src/*/rerun.ts`, `migrate.ts`, `owned.ts`, `fingerprintOf`) or the write lock in `cli/cdp.ts`. It takes about 4 minutes. CI cannot run it, since it needs a Figma login.
- Both need `bun figwright browser` running, logged in, with an empty scratch file open. Ask the person for the file if `FIGWRIGHT_FILE` isn't set.

## Working in Figma

- **Before writing an `eval` script or code that builds nodes, read `skills/figwright/references/figma-api.md`.** It lists the Plugin API behaviours that cost earlier sessions the most time.
- **Ask the person before `run --force`.** It discards edits someone made to the output.
- **One writer per Figma file.** `bun figwright doctor` lists who else is in it.
- **Look before you report.** Open the PNGs in `<dir>/out/screens/` and `<dir>/out/parity/`. The summary numbers hide misplaced blocks.
