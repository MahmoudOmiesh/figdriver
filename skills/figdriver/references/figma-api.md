# Figma Plugin API traps

Read before writing raw Plugin API code in `figdriver eval`. Prefer the `fd` helpers in [recipes.md](recipes.md) where they fit.

## General

- FigJam, Slides, Buzz, and Dev Mode share the CLI. Dev Mode is read-only. Check `capabilities` in `doctor --json` first.
- Figma's Starter plan allows 3 pages per file and 1 mode per variable collection. Past that, `addMode` throws `Limited to 1 modes only`.
- Return JSON-serializable values from `eval`, such as ids and plain objects. Live node proxies do not serialize.
- `figma.mixed` is a Symbol. `eval` returns it as `"MIXED"`, but a template string throws on it. Guard with `value === figma.mixed`.
- `getPluginData` and `setPluginData` throw without a plugin ID. Use `getSharedPluginData` and `setSharedPluginData`.
- Leaf nodes such as `TEXT`, `VECTOR`, and `RECTANGLE` have no `findAll`. Use `fd.find`, or check `"findAll" in node` first.
- `exportAsync({ format: "JSON_REST_V1" })` omits vector paths. Read `vectorNetwork` for geometry.
- `getVariableByIdAsync` still resolves removed variables. Confirm with `getLocalVariablesAsync()`.
- `clone()` copies shared plugin data, and instances inherit it from their main component. Skip `INSTANCE` nodes when you search for figdriver output.
- Before `page.remove()`, move local components that `await comp.getInstancesAsync()` reports in use.

## Async API

- Look nodes up with `await figma.getNodeByIdAsync(id)`.
- Use `await instance.getMainComponentAsync()` or `await fd.mainOf(instance)`. `instance.mainComponent` is deprecated.
- An un-awaited `*Async` call returns a Promise, so its fields read as `undefined`.

## Text

- Load fonts before you set `characters` or `fontName`. For mixed styles, load every font in `node.getRangeAllFontNames(0, node.characters.length)`.
- Style names vary by family, such as `"Semi Bold"` in Inter and `"SemiBold"` in Readex Pro. List them with:
  `npx figdriver eval --read-only -e '(await figma.listAvailableFontsAsync()).filter((f) => f.fontName.family === "Inter").map((f) => f.fontName.style)'`
- Assigning `characters` flattens mixed spans to one style. Use `fd.replaceText(node, next, { replace: "old" })`.
- Setting `textTruncation` resets `maxLines` to `1`. Set `textTruncation` first.
- Figma glyphs render wider and about 1px taller than Chromium. Set `textAutoResize = "WIDTH_AND_HEIGHT"` on single-line text so it stays on one line.

## Layout

- Setting `layoutMode` resets both axis sizing modes to `"AUTO"`. Set sizing modes after `layoutMode` and before `resize()`.
- `layoutSizingHorizontal = "FILL"` throws until the child sits in an auto-layout frame. Append first, or use `fd.placeInstance`.
- Grid tracks created while the grid hugs default to `HUG`. Switch columns to `FLEX` after you set the grid width.
- `strokeAlign = "INSIDE"` shrinks the inner width of wrapped rows. Subtract the stroke weight from fixed child widths.
- Negative padding throws. Use parent padding or absolute positioning.
- Resize `SECTION` nodes with `resizeWithoutConstraints`.
- Mirrored nodes report rotation `-180`. Fix them through `relativeTransform`.

## Components and slots

- An instance whose text equals the property default carries no override and follows main edits. Give `TEXT` properties a placeholder default.
- A `TEXT` or `INSTANCE_SWAP` property shared across variants copies the first variant's value to all of them. Compare overrides against the live instance.
- Swapping an icon through `INSTANCE_SWAP` drops its color overrides and renames the layer. Snapshot fills and strokes, then reapply them.
- `setProperties` cannot set `SLOT` properties. Use `fd.setSlot(instance, name, callback)`.
- `instance.rescale()` detaches text styles. Use a size variant or an explicit frame.
- Binding a `TEXT` property rewrites the text in one style. Leave mixed-style text unbound.
- `isExposedInstance` throws until the instance sits inside its parent component.

## Prototypes, paints, and Make embeds

- `inspect --include prototype` preserves branch order in `conditionalBlocks`. Each block reports `hasCondition` and its nested `actions`. Read the original reactions with `eval --read-only` for the full expressions before editing.
- A page allows one flow starting point per node. Replace entries in `flowStartingPoints` in place of appending. The first reaction on a top-level frame creates one.
- `setBoundVariableForPaint` needs the variable's resolved RGB as the base color. Black renders black inside instances.
- Keep translucent paints, where `(p.opacity ?? 1) < 1`, unbound. Figma renders bound solid paints at 100% opacity inside instances. `fd.bindColor` handles both traps.
- `BACKGROUND_BLUR` requires `blurType`.
- Figma's gradient renderer sorts `gradientStops` unstably in float32 above ~16 stops, which can swap equal-position hard stops. Keep stop positions strictly increasing by at least `1e-5`.
- A Figma Make embed is a `CODE_INSTANCE`. It has no `resize`, and iframe screenshots fail. `figdriver export` works. See [import.md](import.md).

## Figma to CSS

- When `inspect` reports `colorProfile: "DISPLAY_P3"`, colors come from a Display P3 file: emit raw colors as `color(display-p3 r g b)` rather than plain sRGB hex, which renders visibly duller.
- Figma effect radii do not match CSS 1:1: emit a layer/background blur as `blur(radius * 0.43)` and a drop/inner shadow blur as `radius * 0.85` in `box-shadow`.
- Figma paints a `BACKGROUND_BLUR` only behind a layer with at least one drawn fill; when `inspect` marks `drawn: false`, omit `backdrop-filter`.
- Linear gradient paints include an aspect-ratio-corrected CSS `angle` in degrees, and `IMAGE` `CROP` fills include a `crop` CSS transform for an `<img>` sized to the layer box with `transform-origin: 0 0`.
- When an `IMAGE` paint reports `filtersApplied: true`, Figma's in-fill color adjustments are not baked into `export --images` raw bytes; export the composited layer instead.
