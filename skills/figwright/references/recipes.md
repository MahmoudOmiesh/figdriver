# Recipes for an existing Figma file

Each recipe is one `npx figwright eval` script. Save it as a file, replace the ids at its top with ids from `npx figwright inspect`, and run `npx figwright eval <file> --file <link>`. Set `FIGWRIGHT_FILE=<link>` once instead to leave `--file` out. The ids below come from the Lumen example (`npx figwright example`), so they differ in your file.

Before you edit a file a person owns, save a restore point and read [figma-api.md](figma-api.md). After an edit, export what you changed and look at it: `npx figwright shot out/check.png <id>`.

## Read the file first

- `npx figwright inspect` prints the pages, variables with each mode's value, styles, and components with their property keys and ids.
- `npx figwright inspect --node <id> --depth 3` prints a frame as a tree: layout, fills with their variables, text with its style, and each instance's main and property values. `--selection` reads what the person selected.
- `npx figwright inspect --css tokens.css` writes the color and number variables as CSS custom properties. Each variable's name is lowercased, and each run of characters other than letters, digits, `-` and `_` becomes one dash: `palette/Primary 500` gives `--palette-primary-500`. The default mode is under `:root`, and every other mode under `[data-theme="<mode>"]`, its name slugged the same way. An alias becomes `var(--…)`. Numbers get `px`, unless the variable is scoped only to font weight or opacity.

## Change a text and keep its styles

Setting `characters` resets mixed styles. This inserts the new text with the style of the first character, then deletes the old text. A text that the inspect tree shows with `references.characters` is bound to a component property: set the property on its instance instead, as in the next recipe.

```js
(async () => {
  const id = "I1:6351;1:6310",
    text = "Ship calmer releases with Lumen";
  const node = await figma.getNodeByIdAsync(id);
  await Promise.all(node.getRangeAllFontNames(0, node.characters.length).map((font) => figma.loadFontAsync(font)));
  const old = node.characters.length;
  node.insertCharacters(0, text, "AFTER");
  node.deleteCharacters(text.length, text.length + old);
  return node.characters;
})();
```

## Swap an instance's variant and set its properties

Property keys come from the instance's `properties` in the inspect tree. A variant property's key is its plain name. Every other key ends in `#` and an id.

```js
(async () => {
  const id = "I1:6351;1:6313";
  const instance = await figma.getNodeByIdAsync(id);
  instance.setProperties({ Style: "Ghost", "Label#1:304": "Watch the tour" });
  return Object.fromEntries(Object.entries(instance.componentProperties).map(([key, p]) => [key, p.value]));
})();
```

## Bind a fill to a variable

The variable's id comes from `collections` in `npx figwright inspect`. Strokes work the same way through `node.strokes`. Instances draw a variable-bound paint at full opacity, so keep translucent colors as raw paints.

```js
(async () => {
  const nodeId = "1:6351",
    variableId = "VariableID:1:6251";
  const node = await figma.getNodeByIdAsync(nodeId);
  const variable = await figma.variables.getVariableByIdAsync(variableId);
  node.fills = [
    figma.variables.setBoundVariableForPaint({ type: "SOLID", color: { r: 0, g: 0, b: 0 } }, "color", variable),
  ];
  return node.fills.map((p) => p.boundVariables?.color?.id);
})();
```

## Place an instance of a component in an auto-layout frame

The component id comes from `components` in `npx figwright inspect`. A component set's id gives its default variant, and a variant's id gives that variant. The frame cannot sit inside an instance. To stretch the instance, set `instance.layoutSizingHorizontal = "FILL"` after `insertChild`: before, it throws.

```js
(async () => {
  const componentId = "1:6293",
    frameId = "1:6341",
    index = 2;
  const component = await figma.getNodeByIdAsync(componentId);
  const frame = await figma.getNodeByIdAsync(frameId);
  const instance = (component.type === "COMPONENT_SET" ? component.defaultVariant : component).createInstance();
  frame.insertChild(index, instance);
  return instance.id;
})();
```

## Create a screen from existing components and variables

This builds a 1440-wide screen to the right of everything on the current page: the navbar section, then a row of cards that share the width. Change the names, ids and texts to your file's. Then export it with `npx figwright shot out/pricing.png <id>` and look at it.

```js
(async () => {
  const navbarId = "1:6300",
    cardId = "1:6294",
    backgroundId = "VariableID:1:6251";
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
    plan.setProperties({ "Title#1:308": title, "Body#1:309": body });
  }
  return screen.id;
})();
```
