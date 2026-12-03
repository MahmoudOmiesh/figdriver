# Edit recipes

Locate ids with `npx figwright find` or `npx figwright inspect`, then run edits via `npx figwright eval <file.js>` or `npx figwright eval -` (for `.ts` or `--bundle` files, wrap in `export default async function () { ... }`).

## `fw` helpers (preferred)

Every `eval` script gets a global `fw` object that handles font loading, leaf guards, async main-component lookups, and variable-binding traps automatically. Every node or variable argument accepts a live object or its id string.

| Helper                                         | Purpose                                                                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `fw.page`                                      | Target `PageNode` (`--page` or current page)                                                                                            |
| `await fw.find(root, pred)`                    | Safe recursive search under `root` (`null` = `fw.page`); skips leaves                                                                   |
| `await fw.mainOf(inst)`                        | Calls `getMainComponentAsync()` without deprecation warnings                                                                            |
| `await fw.replaceText(text, next, opts?)`      | Loads all range fonts; replaces `{ replace: "old" \| /re/ }`, `{ range: [s, e] }`, or all text while preserving surrounding mixed spans |
| `await fw.setProps(inst, props)`               | Applies `setProperties(props)` and returns updated property values                                                                      |
| `await fw.setSlot(inst, slotName, fn \| null)` | Clears and populates a `SLOT` child (`null` resets the slot)                                                                            |
| `await fw.placeInstance(comp, parent, opts?)`  | Appends instance (or set's default variant) before applying `{ index, fillX, fillY, props }`                                            |
| `await fw.bindColor(node, varId, opts?)`       | Binds opaque solid `{ field: "fills" \| "strokes", index }` with resolved RGB; refuses translucent tints unless `force: true`           |

```js
// Mixed-style text edit, instance placement, variant swap, and color binding
const [summary] = await fw.find(null, (n) => n.type === "TEXT" && n.name === "Summary");
await fw.replaceText(summary, "Annual billing saves 20%", { replace: "Monthly billing" });

const card = await fw.placeInstance("1:6294", "1:6341", {
  index: 2,
  fillX: true,
  props: { "Plan#1:308": "Enterprise", "Price#1:309": "$299" },
});
await fw.setProps("I1:6351;1:6313", { Variant: "Secondary", "Show icon#1:305": false, "Label#1:304": "Contact Sales" });
await fw.bindColor(card, "VariableID:1:6251");
return card.id;
```

If `inspect` shows `references.characters` on a text node inside an instance, update the component property with `fw.setProps` on its parent instance instead of editing `characters`.

## Record top-level bounds before editing

```bash
npx figwright eval --read-only -e 'fw.page.children.map((n) => [n.id, n.type, n.name, n.x, n.y, n.width, n.height, n.visible])'
```

## Token export and import rules

`npx figwright tokens export <file> [--format css|tailwind|dtcg] [--collection <name|id>] [--strict]` (or `inspect --css <file>`):

- Uses a variable's WEB `codeSyntax` (`var(--brand)` or `--brand`) when set; otherwise lowercases and collapses non-alphanumeric runs to `-`. Duplicate slugs keep the first and warn (`--strict` fails).
- Default mode exports under `:root` (or `@theme` in `tailwind`, with `--color-`, `--radius-`, `--spacing-`, `--text-` prefixes); other modes export under `[data-theme="<slug>"]`.
- Aliases resolve by variable ID so cross-collection name collisions never mix types. Unexported local targets inline their value; external library aliases warn and skip.
- Numbers get `px` unless scoped exclusively to `FONT_WEIGHT` or `OPACITY`.
- `tokens import <file> --collection <name>` reads CSS (`:root`/`@theme`/`[data-theme]`, converting `rem` at 16px) or DTCG JSON (`color`/`dimension`/`number` with `{path}` aliases), matching existing variables by name or CSS property. Run with `--dry-run` first.

## Build a screen from existing components and variables

```js
const [navbarId, cardId, bgId] = ["1:6300", "1:6294", "VariableID:1:6251"];
const right = Math.max(0, ...fw.page.children.map((n) => n.x + n.width));

const screen = figma.createFrame();
screen.name = "Pricing";
screen.layoutMode = "VERTICAL";
screen.primaryAxisSizingMode = "AUTO";
screen.counterAxisSizingMode = "FIXED";
screen.resize(1440, screen.height);
screen.x = right + 200;
screen.y = 0;
await fw.bindColor(screen, bgId);

await fw.placeInstance(navbarId, screen, { fillX: true });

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
  await fw.placeInstance(cardId, row, { fillX: true, props: { "Title#1:308": title, "Body#1:309": body } });
}
return screen.id;
```

## Remove one import's nodes from the current page

```bash
npx figwright eval -e 'for (const n of fw.page.children) if (n.type !== "INSTANCE" && n.getSharedPluginData("figwright", "owner") === "Acme") n.remove();'
```
