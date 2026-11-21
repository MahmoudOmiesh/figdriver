# design-to-figma

Builds Figma files through the Plugin API of a logged-in browser tab. To use it, follow "Rebuild a page" in `README.md`.

- **Check your work:** `bun run check` runs the type-checks and the tests.
- **A run replaces earlier output of the same spec name, hand edits included.** Before `bun d2f run` on a file a person has worked in, ask them.
- **One writer per Figma file.** `bun d2f doctor` lists who else is in it.
- **Look before you report.** Open the PNGs in `<dir>/out/screens/` and `<dir>/out/parity/`. The summary numbers hide misplaced blocks.
- **Before writing a `bun d2f eval` script or changing `src/import.ts` or `src/kit.ts`,** read `docs/figma-api.md`. It lists the Plugin API behaviours that cost earlier sessions the most time.
- **The engine's contract is the file it builds.** For any change under `src/`, open an empty Figma file and run `bun run pin out/before`, make the change, run `bun run pin out/after`, then `diff -r out/before out/after`. A refactor shows no diff. A behaviour change shows only the diff you meant.

Where things run: `src/` in the Figma tab (`src/capture.ts` in the captured page), `cli/` in Bun, `examples/<name>/` is one design. `src/layout.ts`, `css.ts`, `naming.ts`, `foundations.ts`, `spec.ts`, and `reuse.ts` make no Figma calls, and `tests/` covers them.
