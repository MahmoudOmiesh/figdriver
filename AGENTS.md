# design-to-figma

Builds Figma files through the Plugin API of a logged-in browser tab. To use it, follow "Rebuild a page" in `README.md`.

- **Check your work:** `bun run check` runs the type-checks and the tests.
- **Ask the person before `bun d2f run --force`.** It replaces output of the same spec name that someone edited.
- **One writer per Figma file.** `bun d2f doctor` lists who else is in it.
- **Look before you report.** Open the PNGs in `<dir>/out/screens/` and `<dir>/out/parity/`. The summary numbers hide misplaced blocks.
- **Before writing a `bun d2f eval` script or changing `src/import.ts` or `src/kit.ts`,** read `docs/figma-api.md`. It lists the Plugin API behaviours that cost earlier sessions the most time.
- **The engine's contract is the file it builds.** For any change under `src/`, open an empty Figma file and run `D2F_FILE=<its key> bun run pin out/before`, make the change, run the same with `out/after`, then `diff -r out/before out/after`. A refactor shows no diff. A behaviour change shows only the diff you meant.

Where things run: `src/` in the Figma tab (`src/capture.ts` in the captured page), `cli/` in Bun, `examples/<name>/` is one design. `src/layout.ts`, `css.ts`, `naming.ts`, `foundations.ts`, `spec.ts`, `reuse.ts`, and `rerun.ts` make no Figma calls, and `tests/` covers them.
