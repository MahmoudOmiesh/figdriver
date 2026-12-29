# Figma Plugin API notes

## Script boundaries

- Check `doctor --json` for editor capabilities, including FigJam, Slides and Buzz. Starter allows 3 pages per file and 1 mode per variable collection. Adding another mode with `addMode` throws `Limited to 1 modes only`.
- Prefer the `fd` helpers in `eval --help`. Await every `*Async` call before accessing fields. Use `await figma.getNodeByIdAsync(id)` and `await fd.mainOf(instance)` or `await instance.getMainComponentAsync()`. The synchronous `mainComponent` is deprecated.
- Return IDs and plain objects. Live node proxies do not serialize. `eval` returns the Symbol `figma.mixed` as `"MIXED"`, but interpolation throws. Test `value === figma.mixed` first.
- Leaf nodes lack `findAll`. Use `fd.find` or guard with `"findAll" in node`.
- `getVariableByIdAsync` still resolves removed variables. Confirm membership with `getLocalVariablesAsync()`.
- Without a plugin ID, `getPluginData` and `setPluginData` throw. Use `getSharedPluginData` and `setSharedPluginData`. Clones copy shared data and instances inherit it. Skip `INSTANCE` nodes when identifying figdriver output and check provenance before cleanup.
- Before `page.remove()`, move local components that `await comp.getInstancesAsync()` reports in use.

## Text

- Check exact family and style names with `await figma.listAvailableFontsAsync()`. Families vary between `"Semi Bold"` and `"SemiBold"`. Call `await figma.loadFontAsync(fontName)` before setting `characters` or `fontName`. For mixed styles, load every font in `node.getRangeAllFontNames(0, node.characters.length)`.
- Assigning `characters` flattens mixed spans. Use `fd.replaceText(node, next, { replace: "old" })`. If `inspect` shows `references.characters`, use `fd.setProps` on the owning instance.
- Setting `textTruncation` resets `maxLines` to `1`. Set truncation first.
- Figma glyphs render wider and about 1px taller than Chromium. Use `textAutoResize = "WIDTH_AND_HEIGHT"` for single-line labels.

## Layout

- Setting `layoutMode` preserves earlier sizing modes. A new frame or component starts auto layout with the primary axis `"AUTO"` and the counter axis `"FIXED"` at 100 px. Set `counterAxisSizingMode = "AUTO"` to hug both axes.
- `resize()` switches only axes whose size changes to `"FIXED"`. Restore `"AUTO"` on each axis that should hug. For a vertical screen that hugs content, set `minHeight` to the device height so it can grow. Keep its children on hug, since a child with `layoutGrow = 1` holds the screen at `minHeight` and overflows.
- Append children to an auto-layout frame before setting `layoutSizingHorizontal = "FILL"` or it throws. `fd.placeInstance` handles this order.
- Tracks created in a hugging grid default to `HUG`. Switch columns to `FLEX` after setting grid width.
- `strokeAlign = "INSIDE"` shrinks wrapped rows' inner width. Subtract the stroke weight from fixed child widths.
- Negative padding throws. Use parent padding or absolute positioning.
- Resize `SECTION` nodes with `resizeWithoutConstraints`. Set their fill, since the default can be dark gray (`#444`) and hide dark icons.
- Mirrored nodes report rotation `-180`. Correct them through `relativeTransform`.

## Components and slots

- Give `TEXT` properties placeholder defaults. Matching text carries no override and follows main edits. Binding rewrites the text in one style, so keep mixed-style text unbound.
- A shared `TEXT` or `INSTANCE_SWAP` property copies the first variant's value across variants. Compare overrides against the live instance.
- After an `INSTANCE_SWAP`, a color override stays only on inner layers whose names match in both icons. Use one layer name across icons that should take the control's color, and a different name in multicolor logos. Setting the default icon again also drops the override. Check the swapped icon's colors and layer name.
- `setProperties` cannot set `SLOT` properties. Use `fd.setSlot(instance, name, callback)`.
- `instance.rescale()` detaches text styles. Use a size variant or explicit frame.
- `isExposedInstance` throws until the instance sits inside its parent component.

## Paints and effects

- Prefer `fd.bindColor`. Raw `setBoundVariableForPaint` needs the variable's resolved RGB as the base color. Black renders black inside instances.
- Keep translucent paints (`(p.opacity ?? 1) < 1`) unbound. Instances render bound solid paints at 100% opacity. `fd.bindColor` refuses translucent paints unless forced.
- Drop shadow `spread` on frames and components renders only with `clipsContent = true`. Otherwise Figma logs a warning.
- `BACKGROUND_BLUR` requires `blurType`.
- Above about 16 gradient stops, unstable float32 sorting can swap equal-position hard stops. Increase `gradientStops` positions by at least `1e-5` each.

## Prototypes

- `inspect --include prototype` preserves branch order, `hasCondition` and nested `actions` in `conditionalBlocks`. Read original reactions with `eval --read-only` for full expressions before editing.
- A page allows one flow starting point per node. The first reaction on a top-level frame creates one. Replace existing entries in `flowStartingPoints`.

## Figma to CSS

- For `colorProfile: "DISPLAY_P3"`, emit `color(display-p3 r g b)`. sRGB hex dulls these colors.
- Use `blur(radius * 0.43)` for layer and background blur, and `radius * 0.85` in `box-shadow` for drop and inner shadow blur. Omit `backdrop-filter` for `drawn: false` because background blur requires a drawn fill.
- Use the aspect-ratio-corrected CSS `angle` in degrees for linear gradients. Apply an image fill's `crop` transform to an `<img>` sized to the layer box with `transform-origin: 0 0`.
- For `filtersApplied: true`, export the composited layer. Raw `export --images` bytes omit color adjustments. For vector geometry read `vectorNetwork`, since `exportAsync({ format: "JSON_REST_V1" })` omits paths.
