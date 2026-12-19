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

test("auto layout may grow and shift around a longer label, but only by what the label grew", () => {
  const label: Layer = { id: "4:2", type: "TEXT", name: "Status", text: "On", at: [10, 0], size: [17, 15] };
  const chip: Layer = { id: "4:1", type: "FRAME", name: "Chip", layout: { mode: "HORIZONTAL" }, size: [37, 15] };
  const dot: Layer = { id: "4:3", type: "ELLIPSE", name: "Dot", at: [27, 0], size: [6, 6] };
  const pin: Layer = { ...dot, id: "4:4", name: "Pin", positioning: "ABSOLUTE" };
  const row: Layer = { id: "4:0", type: "FRAME", name: "Row", layout: { mode: "VERTICAL" }, size: [300, 15] };

  const build = (
    text: string,
    width: number,
    chipWidth: number,
    dotAt: number,
    pinAt = 27,
    positioning: Layer["positioning"] = "AUTO",
  ): Layer => ({
    ...row,
    children: [
      {
        ...chip,
        size: [chipWidth, 15],
        children: [
          { ...label, text, size: [width, 15], positioning },
          { ...dot, at: [dotAt, 0] },
          { ...pin, at: [pinAt, 0] },
        ],
      },
    ],
  });

  const verify = (after: Layer, stable = false, positioning: Layer["positioning"] = "AUTO") =>
    verifyEdits(
      tree(build("On", 17, 37, 27, 27, positioning)),
      tree(after),
      [{ kind: "text", expect: "On", value: "Enabled" }],
      [{ page, node: label.id, target: label.id, changes: [{ field: "text", before: "On", after: "Enabled" }] }],
      stable,
    );

  const grown = verify(build("Enabled", 60, 80, 70));
  expect(grown.unexpectedCount).toBe(0);
  expect(grown.reflow.map((c) => c.id).sort()).toEqual([chip.id, dot.id]);
  expect(
    verify(build("Enabled", 60, 80, 70), true)
      .unexpected.map((c) => c.id)
      .sort(),
  ).toEqual([chip.id, label.id, dot.id]);
  expect(verify(build("Enabled", 60, 90, 70)).unexpected.map((c) => c.id)).toEqual([chip.id]);
  expect(verify(build("Enabled", 60, 80, 70, 50)).unexpected.map((c) => c.id)).toEqual([pin.id]);
  expect(verify({ ...build("Enabled", 60, 80, 70), size: [360, 15] }).unexpected.map((c) => c.id)).toEqual([row.id]);
  expect(
    verify(build("Enabled", 60, 80, 70, 27, "ABSOLUTE"), false, "ABSOLUTE")
      .unexpected.map((c) => c.id)
      .sort(),
  ).toEqual([chip.id, dot.id]);
});

test("a retried label edit that is already applied verifies with no changes", () => {
  const done = { ...button, text: "Order" };

  const result = verifyEdits(
    tree({ ...card, children: [price, done] }),
    tree({ ...card, children: [price, done] }),
    [{ kind: "text", expect: "Buy", value: "Order" }],
    [{ page, node: button.id, target: button.id, changes: [] }],
  );

  expect(result.unexpectedCount).toBe(0);
  expect(result.total).toBe(0);
});

test("reflow accounts for both edited labels and rejects unrelated movement on either axis", () => {
  const row = (text: string, width: number, at: [number, number], total: number) =>
    tree({
      id: "5:1",
      type: "FRAME",
      name: "Row",
      layout: { mode: "HORIZONTAL" },
      size: [total, 20],
      children: [
        { ...button, text, at: [0, 0], size: [width, 20] },
        { ...button, id: "5:2", text, at: [width, 0], size: [width, 20] },
        { id: "5:3", type: "ELLIPSE", name: "Dot", at, size: [10, 10] },
      ],
    });

  const checkRow = (at: [number, number], total = 70) =>
    verifyEdits(
      row("Buy", 20, [40, 0], 50),
      row("Order", 30, at, total),
      [button.id, "5:2"].map(() => ({ kind: "text", expect: "Buy", value: "Order" })),
      [button.id, "5:2"].map((node) => ({
        page,
        node,
        target: node,
        changes: [{ field: "text", before: "Buy", after: "Order" }],
      })),
    );

  expect(checkRow([60, 0]).unexpectedCount).toBe(0);
  expect(checkRow([60, 0], 71).unexpected.map((c) => c.id)).toEqual(["5:1"]);

  const shifted: [number, number][] = [
    [600, 0],
    [60, 20],
  ];

  for (const at of shifted) {
    expect(checkRow(at).unexpected.map((c) => c.id)).toEqual(["5:3"]);
  }
});

test("editing a fixed-width label cannot authorize a wider frame or shift a sibling", () => {
  const row = (text: string, width: number) =>
    tree({
      id: "5:7",
      name: "Footer",
      type: "FRAME",
      layout: { mode: "HORIZONTAL" },
      size: [width + 10, 20],
      children: [
        { ...button, text, textAutoResize: "HEIGHT", size: [width, 20] },
        { id: "5:8", name: "Icon", type: "ELLIPSE", at: [width, 0] },
      ],
    });

  const result = verifyEdits(
    row("Buy", 20),
    row("Get", 50),
    [{ kind: "text", value: "Get" }],
    [{ page, node: button.id, target: button.id, changes: [{ field: "text", before: "Buy", after: "Get" }] }],
  );

  expect(result.unexpected.map((c) => c.id)).toEqual(["5:7", button.id, "5:8"]);
});

test("reflowCount includes all moving siblings when the listing is truncated", () => {
  const row = (text: string, width: number) =>
    tree({
      id: "5:1",
      name: "Row",
      type: "FRAME",
      layout: { mode: "HORIZONTAL" },
      children: [
        { ...button, text, size: [width, 20] },
        ...Array.from({ length: 52 }, (_, i): Layer => ({
          id: `6:${i}`,
          name: "Tick",
          type: "LINE",
          at: [width + i, 0],
        })),
      ],
    });

  const result = verifyEdits(
    row("Buy", 20),
    row("Order", 50),
    [{ kind: "text", value: "Order" }],
    [{ page, node: button.id, target: button.id, changes: [{ field: "text", before: "Buy", after: "Order" }] }],
  );

  expect(result.reflowCount).toBe(52);
  expect(result.reflow).toHaveLength(50);
  expect(result.unexpectedCount).toBe(0);
  expect(result.truncated).toBe(true);
});
