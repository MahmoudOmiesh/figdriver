# Figma Plugin API reference

Plugin API behaviors that differ from browser or DOM assumptions. Read before writing raw `figwright eval` scripts (prefer `fw` helpers in [recipes.md](recipes.md) when they fit).

## General, plan limits, and serialization

- FigJam (`figma.editorType === "figjam"`), Slides (`"slides"`), Buzz (`"buzz"`), and Dev Mode (`"dev"`, read-only) share the same CLI; check `doctor --json` `capabilities` first.
- Figma's Starter plan allows **3 pages per file** (`run` needs 1 spare staging page) and **1 mode per variable collection** (`addMode` throws `Limited to 1 modes only`).
- Return JSON-serializable values (ids, primitives, plain objects) from `eval`, never live Figma node proxies.
- `figma.mixed` is a Symbol. `eval` serializes it as `"MIXED"` on return, but interpolating it in a template string throws `TypeError: Cannot convert a Symbol value to a string`. Guard with `value === figma.mixed`.
- `getPluginData` / `setPluginData` throw without a plugin ID. Use `getSharedPluginData(namespace, key)` and `setSharedPluginData(namespace, key, value)`.
- Check `"characters" in node` before reading `characters` and `"findAll" in node` before calling `findAll` (leaf nodes like `TEXT`, `VECTOR`, `RECTANGLE` have no `findAll` — use `fw.find` instead).
- `node.exportAsync({ format: "JSON_REST_V1" })` omits vector paths; read `vectorNetwork` for vector geometry.
- `figma.variables.getVariableByIdAsync` still resolves removed variables; confirm existence with `getLocalVariablesAsync()`.
- `clone()` and duplication copy shared plugin data, and `INSTANCE` nodes inherit it from their main component; skip `INSTANCE` nodes when searching for figwright-owned output.
- Before calling `page.remove()`, check `await comp.getInstancesAsync()` on local `COMPONENT` nodes so referenced components move first.

## Text

- Load fonts before setting `characters` or `fontName`: `await figma.loadFontAsync(node.fontName)`, or every font from `node.getRangeAllFontNames(0, node.characters.length)` for mixed-style text.
- Style names vary by family (`"Semi Bold"` in Inter, `"SemiBold"` in Readex Pro). List styles with:
  `npx figwright eval --read-only -e '(await figma.listAvailableFontsAsync()).filter((f) => f.fontName.family === "Inter").map((f) => f.fontName.style)'`
- Assigning `characters` or replacing from index `0` flattens mixed spans to one style. Use `await fw.replaceText(node, next, { replace: "old" })` (or edit only the changed range with `insertCharacters` + `deleteCharacters`) to keep surrounding styled spans intact.
- Setting `textTruncation` resets `maxLines` to `1`; set `textTruncation` before `maxLines`.
- Figma glyphs render slightly wider and ~1px taller than Chromium. Set `textAutoResize = "WIDTH_AND_HEIGHT"` on single-line text so it does not wrap.

## Layout

- Setting `layoutMode` resets `primaryAxisSizingMode` and `counterAxisSizingMode` to `"AUTO"`; set sizing modes before `resize()`.
- `layoutSizingHorizontal = "FILL"` throws until the child is inside an auto-layout frame. Append first (or use `fw.placeInstance`).
- Grid tracks created while hugging default to `HUG`; switch columns to `FLEX` after setting grid width.
- Inside strokes (`strokeAlign = "INSIDE"`) reduce inner width in wrapped rows; subtract stroke weight when computing fixed child widths.
- Negative padding throws; use parent padding or absolute positioning.
- Resize `SECTION` nodes with `resizeWithoutConstraints`. Mirrored nodes report rotation `-180` and negative determinant; fix via `relativeTransform`.

## Components and slots

- An instance whose text equals the property's default carries no override and follows main edits; give `TEXT` properties a placeholder default.
- A `TEXT` or `INSTANCE_SWAP` property shared across variants copies the first variant's value to every variant; compare overrides against the live instance.
- Swapping an icon via `INSTANCE_SWAP` (`setProperties`) drops icon color overrides and renames the layer; snapshot and reapply fill/stroke overrides afterward.
- `SLOT` properties cannot be set via `setProperties`; mutate slot children directly or use `await fw.setSlot(instance, name, callback)`.
- `instance.rescale()` detaches text styles; use a size variant or explicit frame instead.
- Binding a `TEXT` property rewrites text in one style; leave mixed-style text unbound.
- Use `await instance.getMainComponentAsync()` (or `await fw.mainOf(instance)`) instead of deprecated `instance.mainComponent`.
- `isExposedInstance` throws until the instance is inside its parent component.

## Prototypes, paints, and Make embeds

- A page allows one flow starting point per node; replace existing entries in `flowStartingPoints` instead of appending duplicates (adding the first reaction to a top-level frame creates one automatically).
- Pass the variable's resolved RGB as base color in `setBoundVariableForPaint` (passing black renders black inside instances), and keep translucent paints (`(p.opacity ?? 1) < 1`) raw because Figma renders variable-bound solid paints at 100% opacity inside instances. Use `fw.bindColor` to enforce both automatically.
- `BACKGROUND_BLUR` requires `blurType`.
- A Figma Make embed is a `CODE_INSTANCE` node: no `resize` method and iframe screenshots fail, while `exportAsync` (`figwright export`) succeeds. See [import.md](import.md).
