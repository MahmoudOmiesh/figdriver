# figdriver recipes

## Build components

For TypeScript or `--bundle`, put each stage in `export default async function () { ... }`. The JavaScript fragments below use live objects. Resolve saved IDs again in each script.

### Bind foundations

Use `figma.variables.createVariable(name, collection, type)` and `v.setValueForMode(collection.defaultModeId, value)`. Create base colors before aliases (`figma.variables.createVariableAlias(base)`). Use `COLOR` for paints and `FLOAT` for spacing and radii, scoped to `GAP` and `CORNER_RADIUS` respectively. Set font, size and line height on each `figma.createTextStyle()`.

Look up live variables and styles with `await figma.variables.getLocalVariablesAsync()` and `await figma.getLocalTextStylesAsync()`. Bind each control as you build it.

```js
await fd.bindColor(control, surface);
control.setBoundVariable("itemSpacing", gap);
for (const edge of ["paddingLeft", "paddingRight"]) control.setBoundVariable(edge, inset);
for (const corner of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"])
  control.setBoundVariable(corner, radius);

await figma.loadFontAsync(style.fontName);
const label = figma.createText();
await label.setTextStyleIdAsync(style.id);
label.characters = defaultLabel;
await fd.bindColor(label, ink);
control.appendChild(label);
```

### Wire variants

Name each variant with a unique combination of `Property=Value` pairs. Arrange them so each state is visible. `combineAsVariants` keeps their relative positions but moves them to the set's top-left corner, so add outer padding afterwards. Wire the same property key to the styled label in each variant.

```js
const set = figma.combineAsVariants(variants, section);
set.name = family;
const key = set.addComponentProperty("Label", "TEXT", defaultLabel);
for (const label of labels) label.componentPropertyReferences = { characters: key };
return { id: set.id, variants: set.children.map((v) => v.name), keys: Object.keys(set.componentPropertyDefinitions) };
```

Use `visible` for a `BOOLEAN` property and `mainComponent` for `INSTANCE_SWAP`. Keep both references when one child supports both.

### Place instances

`fd.placeInstance` starts from the default variant. Pass the returned keys and intended variant values in `props`. Here both the screen and row use auto layout.

```js
screen.appendChild(row);
row.layoutSizingHorizontal = "FILL";
const instance = await fd.placeInstance(setId, row, { fillX: true, props });
return { id: instance.id, main: (await fd.mainOf(instance))?.id };
```

## Edit existing layers

1. **Target.** Copy requested wording exactly, including punctuation and case. Preview with `--dry-run --json`. A preview can infer the file from a layer link, even in a batch. For writes, specify the file and use the returned `node` IDs so a page switch cannot redirect the edit.
   - For `edit text`, target a unique label with `--under` and the full original `--expect`. Use `--replace` within one style to preserve surrounding spans. Keep `--expect` if the result still contains the search text.
   - For several labels, use one `edit batch` for one undo step. Get the input shape from `schema edit batch`. Give repeated labels explicit IDs. If a replacement matches another scoped edit's original label, give both edits IDs. A `node` resolves independently of `under`. Omit `under` if all edits have IDs. In Bash, single-quote values or the heredoc delimiter (`<<'JSON'`) to preserve `$`.
   - For `edit props`, disambiguate names with the exact `Name#id` from `find`. For variant switches, `--verify` refuses the edit. Follow the [snapshot workflow](../SKILL.md#edit-and-verify) instead. For `edit fill`, quote the hex color.
2. **Apply.** Keep the original `--expect` for text edits. Replace `--dry-run` with `--verify` to check the whole page. For screenshots, add `--out <new-dir>` for the smallest layer containing the scope and all edits. For a larger frame, `export` it separately before and after. Open both images before the next edit.
3. **Review.** Require `ok: true` and `verified: true`. An `unchanged` outcome means the requested value was already present. Check `verification.reflow` visually for wrapping and grids. Auto layout shifts are bounded by size changes on each axis. Fixed text dimensions must hold. Report movement when asked using `reflowCount` since lists stop at 50 layers. Use `--stable-layout` when even reflow must fail.

### Refusals and retries

- `BOUND_VALUE` means a style or variable controls the value. Leave it intact and report the binding.
- `STALE_VALUE` means a specific node no longer matches. Ask before overwriting someone else's change.
- `AMBIGUOUS_TARGET` or `TARGET_NOT_FOUND` requires checking `candidates` or using `find`. Resolve by ID or longer path. A scoped search can miss a changed label. Confirm the live value before claiming success.
- Follow [failed writes](../SKILL.md#failed-writes) first. For a safe retry use the original ID and full `--expect`, since text edits can change paths.

## Check a scripted edit

For component swaps, slots or custom logic, use `eval`. After the change, run `diff before.json` against each page snapshot. Differences exit 0. To require changes in specific existing subtrees and nowhere else, run `verify before.json` with one `--only <id>` per subtree. Review every changed field inside them. Add `--stable-layout` to catch movement, resizing and reordering.

Snapshots contain private design data and cannot restore the file. They cover text runs, component links and positions rounded to 0.01 px. Check variable definitions, omitted Plugin API fields and rendered pixels separately.

## Token rules

- Preview `tokens import` with `--dry-run`. It matches by name or CSS property, converts `rem` at 16px and reads DTCG `color`, `dimension` and `number` with `{path}` aliases.
- For CSS, `tokens export` uses a valid WEB `codeSyntax` property or lowercases names, replaces runs outside `[a-z0-9_-]` with `-` and trims outer hyphens. Collisions keep the first variable and warn. Use `--strict` to fail on skips or collisions.
- The default mode goes under `:root` or Tailwind `@theme` with `--color-`, `--radius-`, `--spacing-` and `--text-` prefixes. Other modes use `[data-theme="<slug>"]`.
- Aliases to unexported local variables inline their values. Library aliases warn and drop. Numbers get `px` unless scoped only to `FONT_WEIGHT` or `OPACITY`.
