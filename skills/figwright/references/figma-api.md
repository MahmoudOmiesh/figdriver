# Figma Plugin API reference

Plugin API behaviors that differ from browser or DOM assumptions. Read before writing `figwright eval` scripts.

## General and serialization

- FigJam boards use the same workflow and report `figma.editorType === "figjam"`.
- Return JSON-serializable values (ids, primitives, plain objects) from `eval`, rather than live Figma node proxies.
- `figma.mixed` is a Symbol. `figwright eval` serializes it as `"MIXED"` on return, but inside your script interpolating a mixed property (such as `fontSize`, `fontWeight`, `fills`, `cornerRadius`, `strokeWeight`, `textStyleId`) into a template string throws `TypeError: Cannot convert a Symbol value to a string`. Guard with `value === figma.mixed` or `typeof value === "symbol"`.
- `getPluginData` and `setPluginData` throw under figwright (`Cannot get private plugin data in a plugin without an ID`). Use `getSharedPluginData(namespace, key)` and `setSharedPluginData(namespace, key, value)` instead.
- Check `"characters" in node` or `node.type === "TEXT"` before reading `characters`, and check `"findAll" in node` before calling `findAll` (leaf nodes like `TEXT`, `VECTOR`, and `RECTANGLE` have no `findAll`).
- `node.exportAsync({ format: "JSON_REST_V1" })` omits vector paths; read `vectorNetwork` for vector geometry.
- `figma.variables.getVariableByIdAsync` still resolves removed variables; confirm existence with `getLocalVariablesAsync()`.
- `clone()` and canvas duplication copy shared plugin data. `INSTANCE` nodes inherit shared plugin data from their main component; skip `INSTANCE` nodes when searching for figwright-owned output.
- Before calling `page.remove()`, find local `COMPONENT` nodes on that page and check `await comp.getInstancesAsync()` so you move any component still referenced by instances on other pages.

## Text

- Load fonts before setting `characters` or `fontName`: `await figma.loadFontAsync(node.fontName)`. For mixed-style text, load every font from `node.getRangeAllFontNames(0, node.characters.length)`.
- Font style names vary by family (`"Semi Bold"` in Inter, `"SemiBold"` in Readex Pro). List a family's styles with:
  `npx figwright eval --read-only -e '(await figma.listAvailableFontsAsync()).filter((f) => f.fontName.family === "Inter").map((f) => f.fontName.style)'`
- Assigning `characters` clears mixed styles. Preserve styles by calling `insertCharacters(0, text, "AFTER")` at index `0` (or `"BEFORE"` at `index > 0`), then deleting the old range with `deleteCharacters`.
- Setting `textTruncation` resets `maxLines` to `1`. Set `textTruncation` before `maxLines`.
- Figma renders glyphs slightly wider and lines about 1px taller than Chromium. Set `textAutoResize = "WIDTH_AND_HEIGHT"` on single-line text so it does not wrap.

## Layout

- Setting `layoutMode` resets `primaryAxisSizingMode` and `counterAxisSizingMode` to `"AUTO"`. Set sizing modes before calling `resize()`.
- `layoutSizingHorizontal = "FILL"` throws until the node is inside an auto-layout frame. Append the child first.
- Grid tracks created while the grid hugs default to `HUG`. Switch columns to `FLEX` after setting grid width.
- A frame's inside stroke (`strokeAlign = "INSIDE"`) reduces inner width in auto-layout wrapping calculations; subtract stroke weight when computing fixed child widths in wrapped rows.
- Figma throws on negative padding. Emulate negative offsets with parent padding or absolute positioning.
- Resize `SECTION` nodes with `resizeWithoutConstraints`.
- Mirrored nodes report rotation `-180` and a negative transform determinant. Fix them via `relativeTransform`.

## Components

- An instance whose text equals the component property's default carries no override and follows main-component edits. Give `TEXT` properties a placeholder default so instance labels stay independent.
- A `TEXT` or `INSTANCE_SWAP` property shared across variants copies the first variant's value to every variant. Compare overrides against the live instance node.
- Swapping a nested icon via `INSTANCE_SWAP` (`setProperties`) drops icon color overrides and renames the layer. Snapshot and reapply fill or stroke overrides afterward.
- `instance.rescale()` detaches text styles inside the instance. Use a size variant or an explicit frame instead.
- Binding a `TEXT` property rewrites the text node in a single style; leave mixed-style text unbound.
- Use `await instance.getMainComponentAsync()` instead of `instance.mainComponent`, which is deprecated in dynamic-page mode and logs warnings on every access.
- `isExposedInstance` throws unless the instance is already inside its parent component.

## Prototypes

- A page allows one flow starting point per node. Duplicate `nodeId` entries in `flowStartingPoints` throw `"Found duplicate input nodeIds"`.
- Adding the first reaction to a top-level frame creates a flow starting point automatically; replace that entry instead of appending a duplicate.

## Paints and effects

- Pass the variable's resolved RGB as the base color in `figma.variables.setBoundVariableForPaint`. Passing `{ r: 0, g: 0, b: 0 }` renders black when an instance override binds to the same variable as its main component.
- Never bind translucent fills or strokes (`(paint.opacity ?? 1) < 1`) to opaque color variables without checking: passing a fresh `{ type: "SOLID", color }` resets `opacity` to `1`, and Figma renders variable-bound solid paints at 100% opacity inside instances regardless of paint opacity. Keep translucent tints as raw paints, and preserve `opacity`, `visible`, and `blendMode` when rebinding opaque paints.
- A `BACKGROUND_BLUR` effect requires `blurType`.

## Figma Make embeds

- A Make embed is a `CODE_INSTANCE` node. It has no `resize` method and iframe screenshots fail, while `exportAsync` (used by `figwright shot <out.png> <id>`) succeeds. See [import.md](import.md) for capturing and exporting reference screenshots from a Make embed.
