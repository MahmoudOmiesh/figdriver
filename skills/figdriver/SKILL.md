---
name: figdriver
description: Design screens from scratch in Figma, import web pages or Figma Make embeds, edit existing Figma, FigJam or Slides files, inspect layers, export assets or screenshots, and sync design tokens.
---

# figdriver

Prefix commands with `npx figdriver`. Use `<command> --help` for usage, `schema` for result codes and `schema <command>` for repeatable flags (`multiple`). Save large `--json` reports to a file before selecting fields. On exit 1, read `code`, `error` and `next`.

## Connect

1. Run `npx figdriver browser open "<full https URL>"`. For a new draft, open `https://www.figma.com/design/new` with `--new-window` and read the resulting file key from `browser tabs`. Ask the user to sign in if prompted.
2. Keep the signed-in window visible. Figma returns 403 to headless browsers and Chromium throttles hidden tabs. Give parallel agents on different files separate windows with `--new-window`. For a stuck or view-only tab, check `browser screenshot tab.png`.
3. Set `export FIGDRIVER_FILE="<URL or key>"` or pass `--file`. Use layer links from that file. Run `npx figdriver doctor --json` and confirm `ok: true`, empty `warnings` and the required capabilities. Dev Mode is read-only.

## Before writing

- Require `capabilities.write: true`. **If `users` is non-empty, ask the user before editing.** Writes refuse duplicate tabs. Close extras with `browser close --duplicates`.
- Run one write at a time per file. If `writing` is non-null, wait or pass `--wait`. Reserve `eval --read-only` for queries. It bypasses the write lock and still allows mutations.
- Before large edits, save a restore point with `npx figdriver eval -e 'figma.saveVersionHistoryAsync("Before figdriver")'`.

## Design from scratch

Build directly in Figma. Read the [Plugin API notes](references/figma-api.md) and [component recipes](references/recipes.md#build-components). Use one small script per stage or component family (`npx figdriver eval ./stage.js --page "<page ID>" --json`). Check the result and pass IDs forward. Repair the affected nodes in place.

1. **Inventory.** Run `inspect --json` and examine nearby screens. Identify an open area on the target page and record the IDs of reusable variables, styles, components and icons. If the page is empty, still check for definitions elsewhere in the file.
2. **Direction.** Choose a visual direction for the product and audience, even with a sparse brief. Decide the target size, primary task, reading order, type hierarchy, palette and density. Identify one distinctive visual choice tied to the product and confirm the font faces are available.
3. **Foundations.** Reuse matching definitions. Before creating layers, add missing semantic color variables, spacing and radius variables, and named text styles. Rerun `inspect` and confirm each role has an ID and the intended value or style.
4. **Controls.** Build missing reusable controls with auto layout in a named section beside the screen. Bind variables and apply text styles as you build. Give each family variants for meaningful states and properties for editable content and optional parts. Inspect each set for the planned variants, property keys and layer bindings.
5. **Composition.** Build the screen with nested auto layout, explicit hug, fill or fixed sizing, and absolute positioning only for intentional overlaps. Place every reusable control as an instance with realistic content. Check the frame dimensions and account for every requested element.
6. **Structure.** Run `audit` and resolve findings in scope. Use `eval --read-only` to check each instance against its intended main and flag unstyled text or missing bindings on opaque solid paints, gaps, padding and corners. Check auto layout directly since the authored audit allows free positioning. Resolve every unintended exception.
7. **Visual review.** Run `npx figdriver export screen.png <screen-id>` and export any new component section too. **Open each PNG.** Check hierarchy, contrast, alignment, wrapping, clipping and every state at actual size. If a successful export shows noise, export again and compare. Fix defects at their source, recheck structure and reopen fresh exports until the images are clean. Include the final reviewed screenshot in the reply.

## Import a web page or Make embed

Follow the [import guide](references/import.md). Given the source and destination, derive the selector, snapshot and spec yourself.

## Edit and verify

- For text, instance properties or fills, follow the [guarded edit workflow](references/recipes.md#edit-existing-layers).
- For variant switches or custom edits, take a private `snapshot` per affected page first. Read the [Plugin API notes](references/figma-api.md) before scripting with `eval`. After the change, [review the diff or verify the intended subtrees](references/recipes.md#check-a-scripted-edit).

## Inspect and export

- Use `find` for known layers. Quote nested IDs like `'I1:20;1:24'`. Name paths run outer to inner and can skip levels. Use IDs when a path also matches a literal name, or a name looks like an ID.
- For unfamiliar trees, start with `inspect --node "<layer>" --budget-kib 4 --json`. A `layout-only` result omits appearance. For a `section-plan`, follow IDs or repeat with `--offset <nextOffset>`. Raw JSON is unbounded.
- For code generation, reuse the project's tokens, components and icons. Check [CSS and image fidelity](references/figma-api.md#figma-to-css) before extracting fills with `export --images`.
- For design tokens, follow the [token rules](references/recipes.md#token-rules).
- For a reference PNG, run `parity <node-id> <ref.png> --json`. Use `--max-local-mismatch <pct>` to limit differences in any 32×32 window. Open the comparison and inspect the `hotspot`. Without thresholds, success only confirms the comparison ran.

## Failed writes

- `VERIFICATION_FAILED` leaves edits applied. Report `verification.unexpected` for an edit or `unexpected` and `unchanged` for standalone verification. **Do not undo or retry.**
- `OUTPUT_FAILED` means the edit succeeded. Recover the output without repeating the edit.
- Other failed or timed-out writes may be partial, including `WRITE_UNCERTAIN` from `eval` or errors with `applied: true` or `null`. Wait until `doctor --json` shows `writing: null`. Inspect affected layers and their parents, retry only missing changes and remove only nodes you can identify as created by the failed run.
