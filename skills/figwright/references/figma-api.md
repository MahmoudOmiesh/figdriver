# Figma Plugin API reference

Plugin API behaviors that differ from browser or DOM assumptions. Consult this before writing `figwright eval` scripts or changing node-building code in `src/figma/`.

### Access

- FigJam boards use the same workflow and report `figma.editorType === "figjam"`.

### Plugin data

- `clone()` and canvas duplication copy shared plugin data. A duplicated figwright node still reports the original owner.
- An `INSTANCE` inherits shared plugin data from its main component. Skip `INSTANCE` nodes when searching for figwright-owned output.

### Results and serialization

- `node.exportAsync({ format: "JSON_REST_V1" })` returns the node's REST representation without vector paths. Read `vectorNetwork` for vector geometry.
- `figma.variables.getVariableByIdAsync` still resolves removed variables. Check `getLocalVariablesAsync()` to confirm a variable still exists.
- `figma.mixed` is a Symbol. `figwright eval` serializes it as `"MIXED"`.
- Return JSON-serializable values (ids, numbers, strings, plain objects) from `eval`, not live Figma node proxies.
- Check `"characters" in node` (or `node.type === "TEXT"`) before reading `characters`.

### Text

- Load fonts before setting `characters` or `fontName`: `await figma.loadFontAsync(node.fontName)`. For mixed-style text, load every font returned by `node.getRangeAllFontNames(0, node.characters.length)`.
- Font style names vary by family (`"Semi Bold"` in Inter, `"SemiBold"` in Readex Pro). List a family's styles with:
  `npx figwright eval -e '(async () => (await figma.listAvailableFontsAsync()).filter((f) => f.fontName.family === "Readex Pro").map((f) => f.fontName.style))()'`
- Assigning `characters` resets mixed text styles. To preserve styles, call `insertCharacters(0, text, "AFTER")` at index `0` (or `"BEFORE"` at `index > 0`) and delete the old range with `deleteCharacters`.
- Setting `textTruncation` resets `maxLines` to `1`. Set `textTruncation` before `maxLines`.
- Figma renders glyphs slightly wider and lines about 1px taller than Chromium. Single-line text nodes must hug their content (`textAutoResize = "WIDTH_AND_HEIGHT"`) or they wrap.

### Layout

- Setting `layoutMode` resets `primaryAxisSizingMode` and `counterAxisSizingMode` to `"AUTO"`. Set sizing modes before calling `resize()`, or the explicit size is lost.
- `layoutSizingHorizontal = "FILL"` throws until the node is a child of an auto-layout frame. Append the child first.
- Grid tracks created while the grid hugs default to `HUG`. Switch columns to `FLEX` after setting the grid's width.
- Use non-negative padding values; Figma throws on negative padding. Emulate negative offsets with parent padding or absolute positioning.
- Resize `SECTION` nodes with `resizeWithoutConstraints`.
- A mirrored node appears with rotation `-180` and a negative transform determinant. Fix it by setting `relativeTransform`.

### Components

- An instance whose text equals the component property's default carries no override and updates whenever the main component changes. Give `TEXT` properties a placeholder default so instance labels stay independent.
- A `TEXT` or `INSTANCE_SWAP` property shared across variants copies the first variant's value to every variant. Compare overrides against the live instance node, not against the source element.
- Swapping a nested icon via an `INSTANCE_SWAP` property (`setProperties`) drops color overrides on the icon and renames the layer. Snapshot and reapply icon fill or stroke overrides after calling `setProperties`.
- Calling `instance.rescale()` detaches text styles inside the instance. Create a size variant or draw an explicit frame instead of rescaling instances that hold styled text.
- Binding a `TEXT` property rewrites the text node in a single style. Leave mixed-style text unbound.
- `isExposedInstance` throws unless the instance is already inside its parent component.

### Prototypes

- A page allows one flow starting point per node. Passing duplicate `nodeId` entries to `flowStartingPoints` throws `"Found duplicate input nodeIds"`.
- Adding the first reaction to a top-level frame automatically creates a flow starting point there. Replace that entry instead of appending a duplicate.

### Paints and effects

- Pass the variable's resolved RGB as the base color in `figma.variables.setBoundVariableForPaint`. If you pass `{ r: 0, g: 0, b: 0 }` and bind an instance override to the same variable as its main component, Figma renders the base color (black) instead of the variable color.
- Instances render variable-bound solid paints at 100% opacity regardless of the main component's paint opacity. Keep translucent colors as raw paints.
- A `BACKGROUND_BLUR` effect requires `blurType`.

### Figma Make embeds

- A Make embed is a `CODE_INSTANCE` node. It has no `resize` method and iframe screenshots fail, but `exportAsync` succeeds.
- Export the reference PNG for `figwright parity` before the first run hides the embed:

```bash
npx figwright eval -e 'figma.currentPage.findOne((n) => n.type === "CODE_INSTANCE").id'
npx figwright shot <dir>/ref/page.png <id>
```
