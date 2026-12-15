import { expect, test } from "bun:test";
import { verifyEdits } from "../cli/verify-edit";
import type { EditedLayer, Layer, EditAction } from "../src/core/protocol";

const page = { id: "1:1", name: "Page" };

const price: Layer = {
  id: "1:3",
  type: "TEXT",
  name: "Price",
  text: "$29",
  references: { characters: "Price#1:3" },
  at: [40, 0],
  size: [20, 12],
  positioning: "AUTO",
  runs: [{ start: 0, end: 3, font: ["Inter", "Regular", 12] }],
};

const button: Layer = { id: "1:4", type: "TEXT", name: "CTA", text: "Buy" };

const card: Layer = {
  id: "1:2",
  type: "INSTANCE",
  name: "Card",
  main: { id: "2:1", name: "Plan" },
  properties: { "Price#1:3": "$29", CTA: "Buy" },
  children: [price, button],
};

const tree = (item: Layer): Layer => ({ ...page, type: "PAGE", children: [item] });
const intent: EditAction = { kind: "text", expect: "$29", value: "$100" };

const edit: EditedLayer = {
  page,
  node: price.id,
  target: card.id,
  changes: [{ field: "Price#1:3", before: "$29", after: "$100" }],
};

const check = (item: Layer, stable = false) => verifyEdits(tree(card), tree(item), [intent], [edit], stable);
const newPrice: Layer = { ...price, text: "$100", at: [35, 0], size: [30, 12], runs: [{ ...price.runs![0], end: 4 }] };
const updated: Layer = { ...card, properties: { "Price#1:3": "$100", CTA: "Buy" }, children: [newPrice, button] };

test("a different change inside the right card cannot verify a missing price edit", () => {
  const wrong = { ...card, children: [price, { ...button, text: "Join" }] };
  expect(check(wrong).unexpected.map((c) => c.id)).toEqual([card.id, price.id, button.id]);
  expect(check({ ...updated, children: card.children }).unexpected[0].id).toBe(price.id);
  expect(check({ ...updated, properties: card.properties }).unexpected[0].id).toBe(card.id);
});

test("verify the precise instance property, label, layout and preserved styling", () => {
  expect(check(updated).unexpectedCount).toBe(0);
  expect(check(updated, true).unexpected[0].fields).toContain("at");

  const bad: Layer[] = [
    { ...updated, children: [{ ...newPrice, name: "$100" }, button] },
    { ...updated, main: { id: "3:2", name: "Other" } },
    { ...updated, properties: { ...updated.properties, CTA: "Join" } },
    { ...updated, children: [{ ...newPrice, at: [120, 0] }, button] },
    { ...updated, children: [{ ...newPrice, runs: [{ start: 0, end: 4 }] }, button] },
    { ...updated, children: [newPrice, { ...button, visible: false as const }] },
  ];

  for (const change of bad) expect(check(change).unexpectedCount).toBeGreaterThan(0);
});

test("verify transparent fill opacity and detect an extra change beyond the listing limit", () => {
  const fill = { ...button, type: "RECTANGLE", fills: [{ color: "#11223380" }] };
  const more = Array.from({ length: 60 }, (_, i) => ({ ...button, id: `3:${i}` }));

  const run = (color: string, others: Layer[]) =>
    verifyEdits(
      tree({ ...card, children: [fill, ...more] }),
      tree({ ...card, children: [{ ...fill, fills: [{ color }] }, ...others] }),
      [{ kind: "fill", color: "#123456" }],
      [{ page, node: fill.id, target: fill.id, changes: [] }],
    );

  expect(run("#12345680", more).unexpectedCount).toBe(0);
  expect(run("#123456", more).unexpectedCount).toBe(1);

  const failed = run(
    "#12345680",
    more.map((item) => ({ ...item, text: "Other" })),
  );

  expect(failed.unexpectedCount).toBe(60);
  expect(failed.truncated).toBe(true);
});

test("replacing part of a styled label shifts later ranges but cannot change their style", () => {
  const old: Layer = {
    ...button,
    text: "Buy now",
    textStyle: [
      [0, 3, "Bold"],
      [3, 7, "Body"],
    ],
  };

  const next: Layer = {
    ...button,
    text: "Order now",
    textStyle: [
      [0, 5, "Bold"],
      [5, 9, "Body"],
    ],
  };

  const verify = (layer: Layer) =>
    verifyEdits(
      tree(old),
      tree(layer),
      [{ kind: "text", replace: "Buy", value: "Order" }],
      [{ page, node: button.id, target: button.id, changes: [] }],
    );

  expect(verify(next).unexpectedCount).toBe(0);
  expect(verify({ ...next, textStyle: "Bold" }).unexpected[0].fields).toContain("textStyle");
});

test("filling an empty label must not add a link to the inserted text", () => {
  const empty: Layer = { ...button, text: "", runs: [] };
  const linked: Layer = { ...button, runs: [{ start: 0, end: 3, link: "https://example.org" }] };

  const result = verifyEdits(
    tree(empty),
    tree(linked),
    [{ kind: "text", value: "Buy" }],
    [{ page, node: button.id, target: button.id, changes: [] }],
  );

  expect(result.unexpected[0]?.fields).toContain("runs");
});
