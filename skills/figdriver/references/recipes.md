# Edit recipes

`eval --help` lists every `fd` helper signature. Each node or variable argument takes a live object or an id string. Wrap `.ts` and `--bundle` scripts in `export default async function () { ... }`.

Start with [edit and verify](../SKILL.md#edit-and-verify) for text, instance properties and fills. Use `eval` for component swaps, slots and custom logic across layers.

## `fd` helpers

Prefer `fd` over raw Plugin API calls. The helpers load fonts, skip leaf nodes, and avoid the paint-binding traps in [figma-api.md](figma-api.md).

- `fd.replaceText` keeps the styles of spans around the replaced text. Assigning `characters` flattens them.
- `fd.setProps` takes the exact `Name#id` keys that `find` prints.
- If `inspect` shows `references.characters` on a text node inside an instance, call `fd.setProps` on the parent instance in place of editing `characters`.
- `fd.placeInstance` places a component set's default variant. It appends before it applies `fillX` and `fillY`.
- `fd.bindColor` refuses translucent paints unless you pass `force: true`.

```js
const [summary] = await fd.find(null, (n) => n.type === "TEXT" && n.name === "Summary");
await fd.replaceText(summary, "Annual billing saves 20%", { replace: "Monthly billing" });

const card = await fd.placeInstance("1:6294", "1:6341", {
  index: 2,
  fillX: true,
  props: { "Plan#1:308": "Enterprise", "Price#1:309": "$299" },
});
await fd.setProps("I1:6351;1:6313", { Variant: "Secondary", "Show icon#1:305": false, "Label#1:304": "Contact Sales" });
await fd.bindColor(card, "VariableID:1:6251");
return card.id;
```

## Check a scripted edit

Take a page `snapshot` before running the script. Use `verify` with one `--only` per intended subtree and review every changed field. Add `--stable-layout` to catch movement, resizing and reordering.

The comparison includes positions rounded to 0.01 px, text runs, fills and component links. It cannot rule out changes to other pages, omitted Plugin API fields, variable definitions or rendered pixels.

## Token rules

- `tokens export` names a variable by its WEB `codeSyntax` when set. Otherwise it lowercases the name and turns each run of other characters into `-`. A duplicate name keeps the first variable and warns. `--strict` fails instead.
- The default mode exports under `:root`, or `@theme` for `tailwind` with `--color-`, `--radius-`, `--spacing-`, and `--text-` prefixes. Other modes export under `[data-theme="<slug>"]`.
- An alias to an unexported local variable inlines its value. An alias to a library variable warns and drops.
- Numbers get `px` unless their only scope is `FONT_WEIGHT` or `OPACITY`.
- `tokens import` reads DTCG `color`, `dimension`, and `number` tokens with `{path}` aliases. It converts CSS `rem` at 16px and matches existing variables by name or CSS property. Run it with `--dry-run` first.

## Build a screen from components and variables

```js
const [navbarId, cardId, bgId] = ["1:6300", "1:6294", "VariableID:1:6251"];
const right = Math.max(0, ...fd.page.children.map((n) => n.x + n.width));

const screen = figma.createFrame();
screen.name = "Pricing";
screen.layoutMode = "VERTICAL";
screen.primaryAxisSizingMode = "AUTO";
screen.counterAxisSizingMode = "FIXED";
screen.resize(1440, screen.height);
screen.x = right + 200;
screen.y = 0;
await fd.bindColor(screen, bgId);

await fd.placeInstance(navbarId, screen, { fillX: true });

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
  await fd.placeInstance(cardId, row, { fillX: true, props: { "Title#1:308": title, "Body#1:309": body } });
}
return screen.id;
```

## Remove one import's nodes from the current page

```bash
npx figdriver eval -e 'for (const n of fd.page.children) if (n.type !== "INSTANCE" && n.getSharedPluginData("figdriver", "owner") === "Acme") n.remove();'
```
