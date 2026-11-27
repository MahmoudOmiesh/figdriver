# Recipes for an existing Figma file

Replace the node, component, variable, and property ids at the top of each script with ids from `npx figwright inspect`, then run `npx figwright eval <file.js>`. The example ids below come from the Lumen example (`npx figwright example`).

## Record unowned top-level nodes before editing

Save top-level geometry before editing a shared file so you can restore positions if asked:

```bash
npx figwright eval -e 'figma.currentPage.children.map((n) => [n.id, n.type, n.name, n.x, n.y, n.width, n.height, n.visible])'
```

## Export variables as CSS custom properties

Run `npx figwright inspect --css tokens.css` to export color and number variables as CSS custom properties:

- Variable names are lowercased and non-alphanumeric runs (other than `-` and `_`) collapse into a single `-` (`palette/Primary 500` becomes `--palette-primary-500`).
- The default mode exports under `:root`, and additional modes export under `[data-theme="<slugged-mode>"]`.
- Aliases emit `var(--...)` when the target is exported, inline the resolved value when the target is local but unexported, or skip with a warning for external library targets.
- Number variables receive `px` unless scoped exclusively to `FONT_WEIGHT` or `OPACITY`.

## Change text while preserving mixed styles

Assigning `characters` clears mixed styles. This script inserts the new text with the first character's style and deletes the old range. If `inspect` shows `references.characters` on the text node, set the component property on its parent instance instead.

```js
(async () => {
  const id = "I1:6351;1:6310";
  const text = "Ship calmer releases with Lumen";
  const node = await figma.getNodeByIdAsync(id);
  await Promise.all(node.getRangeAllFontNames(0, node.characters.length).map((font) => figma.loadFontAsync(font)));
  const old = node.characters.length;
  node.insertCharacters(0, text, "AFTER");
  node.deleteCharacters(text.length, text.length + old);
  return node.characters;
})();
```

## Swap an instance's variant and set its properties

Read property keys from the instance's `properties` field in `figwright inspect`. Variant keys use plain names; other properties end in `#<id>`.

```js
(async () => {
  const id = "I1:6351;1:6313";
  const props = { Style: "Ghost", "Label#1:304": "Watch the tour" };
  const instance = await figma.getNodeByIdAsync(id);
  instance.setProperties(props);
  return Object.fromEntries(Object.entries(instance.componentProperties).map(([key, p]) => [key, p.value]));
})();
```

## Bind a fill to a variable

Read variable ids from `collections` in `figwright inspect`. Strokes work the same way through `node.strokes`. Resolve the variable's RGB as the base color so instance overrides matching the main component never fall back to black.

```js
(async () => {
  const nodeId = "1:6351";
  const variableId = "VariableID:1:6251";
  const node = await figma.getNodeByIdAsync(nodeId);
  const variable = await figma.variables.getVariableByIdAsync(variableId);
  const raw = Object.values(variable.valuesByMode)[0];
  const color = raw && "r" in raw ? { r: raw.r, g: raw.g, b: raw.b } : { r: 0, g: 0, b: 0 };
  node.fills = [figma.variables.setBoundVariableForPaint({ type: "SOLID", color }, "color", variable)];
  return node.fills.map((p) => p.boundVariables?.color?.id);
})();
```

## Place an instance inside an auto-layout frame

Read component ids from `components` in `figwright inspect`. A `COMPONENT_SET` id uses its default variant; a variant id uses that specific variant. The target frame must not sit inside an instance.

```js
(async () => {
  const componentId = "1:6293";
  const frameId = "1:6341";
  const index = 2;
  const component = await figma.getNodeByIdAsync(componentId);
  const frame = await figma.getNodeByIdAsync(frameId);
  const instance = (component.type === "COMPONENT_SET" ? component.defaultVariant : component).createInstance();
  frame.insertChild(index, instance);
  instance.layoutSizingHorizontal = "FILL";
  return instance.id;
})();
```

## Create a screen from existing components and variables

This script builds a 1440px-wide screen to the right of existing content on the current page: a navbar instance above a horizontal row of plan cards.

```js
(async () => {
  const navbarId = "1:6300";
  const cardId = "1:6294";
  const backgroundId = "VariableID:1:6251";
  const titleKey = "Title#1:308";
  const bodyKey = "Body#1:309";
  const [navbar, card] = await Promise.all([navbarId, cardId].map((id) => figma.getNodeByIdAsync(id)));
  const background = await figma.variables.getVariableByIdAsync(backgroundId);
  const right = Math.max(0, ...figma.currentPage.children.map((n) => n.x + n.width));

  const screen = figma.createFrame();
  screen.name = "Pricing";
  screen.layoutMode = "VERTICAL";
  screen.primaryAxisSizingMode = "AUTO";
  screen.counterAxisSizingMode = "FIXED";
  screen.resize(1440, screen.height);
  screen.x = right + 200;
  screen.y = 0;
  screen.fills = [
    figma.variables.setBoundVariableForPaint({ type: "SOLID", color: { r: 1, g: 1, b: 1 } }, "color", background),
  ];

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
})();
```

## Remove one import's nodes from the current page

Removes figwright-owned top-level nodes for a given spec `name` on the current page. Its variables and styles stay until the next run of that `name` replaces them:

```bash
npx figwright eval -e '(() => { for (const n of figma.currentPage.children) if (n.type !== "INSTANCE" && n.getSharedPluginData("figwright", "owner") === "Acme") n.remove(); })()'
```
