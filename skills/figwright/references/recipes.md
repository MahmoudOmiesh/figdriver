# Edit recipes

Replace ids at the top of each snippet with ids from `npx figwright inspect`, then run via `npx figwright eval <file.js>` or `npx figwright eval -` (for `.ts` or `--bundle` files, wrap the snippet in `export default async function () { ... }`; see `npx figwright --help` for flags).

## fw helpers

`eval` scripts get a global `fw` with the edits below done safely. Each takes a node or its id.

- `await fw.find(root, (n) => ...)` lists every descendant of `root` (a node, an id, or `null` for `fw.page`) the predicate accepts, skipping leaves instead of calling `findAll` on them.
- `fw.page` is the page `eval` runs on: `--page`'s, or the current one.
- `await fw.mainOf(instance)` reads the main component without the deprecated `mainComponent` getter.
- `await fw.replaceText(text, next, { replace: "old" | /old/, range: [start, end] })` loads every font of the node, then replaces the first match, the range, or (with neither) all of it, keeping every other styled span. Returns the new `characters`.
- `await fw.setProps(instance, { Style: "Ghost", "Label#1:304": "Watch" })` sets properties and returns each property's value.
- `await fw.setSlot(instance, "Content", (slot) => [nodeA, nodeB])` clears the slot and fills it with what the callback returns or appends; `null` instead of a callback resets the slot. `setProperties` cannot set `SLOT` properties.
- `await fw.placeInstance(component, parent, { index, fillX, fillY, props })` places an instance (a set's default variant) into `parent` before setting `FILL` sizing and properties, and returns it.
- `await fw.bindColor(node, variable, { field: "fills" | "strokes", index, force })` binds a paint to a color variable using its resolved color, keeping opacity, visibility, and blend mode, and refuses translucent or non-solid paints unless `force` is set.

```js
const card = await fw.placeInstance("1:6294", "1:6341", { index: 2, fillX: true, props: { "Title#1:308": "Growth" } });
const [title] = await fw.find(card, (n) => n.type === "TEXT" && n.name === "Title");
await fw.replaceText(title, "Scale", { replace: "Growth" });
await fw.bindColor(card, "VariableID:1:6251");
return card.id;
```

## Record top-level bounds before editing

```bash
npx figwright eval --read-only -e 'figma.currentPage.children.map((n) => [n.id, n.type, n.name, n.x, n.y, n.width, n.height, n.visible])'
```

## Export variables as CSS custom properties

`npx figwright inspect --css tokens.css` (or `npx figwright tokens export tokens.css`) exports color and number variables:

- A variable whose WEB code syntax names a custom property (`var(--brand)` or `--brand`) exports as that property. Other names lowercase and collapse non-alphanumeric runs (other than `-` and `_`) into `-` (`palette/Primary 500` becomes `--palette-primary-500`). When two variables export as one property, the first keeps it and the other is left out with a warning.
- Default mode exports under `:root`; other modes export under `[data-theme="<slugged-mode>"]`.
- Aliases follow the target's id, so variables sharing a name in different collections never swap. They emit `var(--...)` when the target is exported, inline the value of a target left out (such as one in a collection `--collection` skips), and skip external library aliases with a warning. `--strict` fails instead of leaving any variable out.
- Number variables receive `px` unless scoped exclusively to `FONT_WEIGHT` or `OPACITY`.
- `tokens export --format tailwind` writes the default mode under `@theme`, prefixing colors with `--color-` and single-scope numbers with their Tailwind namespace (`--radius-`, `--spacing-`, `--text-`). `--format dtcg` writes a group per collection, with each mode and the variable id under `$extensions["com.figwright"]`.
- `tokens import` reads `:root`/`@theme` as the default mode and `[data-theme="<mode>"]` as other modes (matched to existing modes case-insensitively), or DTCG `color`, `dimension`, and `number` tokens with `{path}` aliases. It updates variables of the same name or the same CSS property, so a CSS export imports back onto its variables, and converts `rem` at 16px.

## Change text while preserving mixed styles

If `inspect` shows `references.characters` on the text node, update the component property on its parent instance instead.

```js
const id = "I1:6351;1:6310";
const text = "Ship calmer releases";
const node = await figma.getNodeByIdAsync(id);
await Promise.all(node.getRangeAllFontNames(0, node.characters.length).map((font) => figma.loadFontAsync(font)));
const old = node.characters.length;
node.insertCharacters(0, text, "AFTER");
node.deleteCharacters(text.length, text.length + old);
return node.characters;
```

## Swap a variant and set instance properties

Read property keys from the instance's `properties` field in `figwright inspect`. Variant keys use plain names; other properties end in `#<id>`.

```js
const id = "I1:6351;1:6313";
const props = { Style: "Ghost", "Label#1:304": "Watch the tour" };
const instance = await figma.getNodeByIdAsync(id);
instance.setProperties(props);
return Object.fromEntries(Object.entries(instance.componentProperties).map(([key, p]) => [key, p.value]));
```

## Bind a fill to a variable

Read variable ids from `collections` in `figwright inspect`. Strokes follow the same pattern via `node.strokes`. Skip translucent paints (`(p.opacity ?? 1) < 1`) when binding to opaque color variables so tints do not turn solid.

```js
const nodeId = "1:6351";
const variableId = "VariableID:1:6251";
const node = await figma.getNodeByIdAsync(nodeId);
const variable = await figma.variables.getVariableByIdAsync(variableId);
const raw = Object.values(variable.valuesByMode)[0];
const color = raw && "r" in raw ? { r: raw.r, g: raw.g, b: raw.b } : { r: 0, g: 0, b: 0 };
const existing = Array.isArray(node.fills) && node.fills[0]?.type === "SOLID" ? node.fills[0] : null;
if (existing && (existing.opacity ?? 1) < 1) throw new Error("Skipping translucent paint; keep translucent tints raw.");
const base = existing ? { ...existing, color } : { type: "SOLID", color };
node.fills = [figma.variables.setBoundVariableForPaint(base, "color", variable)];
return node.fills.map((p) => p.boundVariables?.color?.id);
```

## Place an instance inside an auto-layout frame

Read component ids from `components` in `figwright inspect`. Target frame must sit outside an instance.

```js
const componentId = "1:6293";
const frameId = "1:6341";
const index = 2;
const component = await figma.getNodeByIdAsync(componentId);
const frame = await figma.getNodeByIdAsync(frameId);
const instance = (component.type === "COMPONENT_SET" ? component.defaultVariant : component).createInstance();
frame.insertChild(index, instance);
instance.layoutSizingHorizontal = "FILL";
return instance.id;
```

## Build a screen from existing components and variables

```js
const navbarId = "1:6300";
const cardId = "1:6294";
const backgroundId = "VariableID:1:6251";
const titleKey = "Title#1:308";
const bodyKey = "Body#1:309";
const [navbar, card] = await Promise.all([navbarId, cardId].map((id) => figma.getNodeByIdAsync(id)));
const background = await figma.variables.getVariableByIdAsync(backgroundId);
const bgRaw = Object.values(background.valuesByMode)[0];
const bgColor = bgRaw && "r" in bgRaw ? { r: bgRaw.r, g: bgRaw.g, b: bgRaw.b } : { r: 1, g: 1, b: 1 };
const right = Math.max(0, ...figma.currentPage.children.map((n) => n.x + n.width));

const screen = figma.createFrame();
screen.name = "Pricing";
screen.layoutMode = "VERTICAL";
screen.primaryAxisSizingMode = "AUTO";
screen.counterAxisSizingMode = "FIXED";
screen.resize(1440, screen.height);
screen.x = right + 200;
screen.y = 0;
screen.fills = [figma.variables.setBoundVariableForPaint({ type: "SOLID", color: bgColor }, "color", background)];

const nav = navbar.createInstance();
screen.appendChild(nav);
nav.layoutSizingHorizontal = "FILL";

const row = figma.createFrame();
row.name = "Plans";
row.layoutMode = "HORIZONTAL";
row.itemSpacing = 32;
row.paddingTop = row.paddingBottom = 96;
row.paddingLeft = row.paddingRight = 80;
row.fills = [];
screen.appendChild(row);
row.layoutSizingHorizontal = "FILL";
row.layoutSizingVertical = "HUG";
for (const [title, body] of [
  ["Starter", "For one team shipping weekly."],
  ["Growth", "For several teams and services."],
  ["Scale", "For an engineering org."],
]) {
  const plan = card.createInstance();
  row.appendChild(plan);
  plan.layoutSizingHorizontal = "FILL";
  plan.setProperties({ [titleKey]: title, [bodyKey]: body });
}
return screen.id;
```

## Remove one import's nodes from the current page

```bash
npx figwright eval -e 'for (const n of figma.currentPage.children) if (n.type !== "INSTANCE" && n.getSharedPluginData("figwright", "owner") === "Acme") n.remove();'
```
