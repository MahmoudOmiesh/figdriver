import { describe, expect, test } from "bun:test";
import type { Layer } from "../src/core/protocol";
import { compareLayers } from "../cli/changes";

const text: Layer = { id: "1:3", type: "TEXT", name: "Price", text: "$29", size: [32, 16], at: [8, 8] };

const pro: Layer = {
  id: "1:2",
  type: "INSTANCE",
  name: "Pro",
  main: { id: "3:4", name: "Card" },
  properties: { Price: "$29" },
  children: [text],
};

const title: Layer = { id: "1:4", type: "TEXT", name: "Heading", text: "Plans" };
const page = (...children: Layer[]): Layer => ({ id: "0:1", type: "PAGE", name: "Page 1", children });
const before = page(pro, title);
const updated = { ...pro, properties: { Price: "$59" }, children: [{ ...text, text: "$59" }] };

describe("structural verification", () => {
  test("a bound edit changes the instance and label inside a single permitted card", () => {
    const report = compareLayers(before, page(updated, title), [pro.id]);
    expect(report.unexpected).toEqual([]);
    expect(report.changes[1].values).toEqual([{ field: "text", before: "$29", after: "$59" }]);
    expect(report.unchanged).toEqual([]);
    expect(report.changes.map((c) => [c.id, c.fields])).toEqual([
      [pro.id, ["properties"]],
      [text.id, ["text"]],
    ]);
  });
  test("detects unrelated movement and missing requested changes", () => {
    const report = compareLayers(before, page(pro, { ...title, at: [20, 0] }), [pro.id]);
    expect(report.unexpected).toEqual([title.id]);
    expect(report.unchanged).toEqual([pro.id]);
    expect(report.layout).toEqual([title.id]);
  });
  test("insertion does not imply every following sibling moved", () => {
    const report = compareLayers(before, page({ ...title, id: "2:1" }, pro, title), []);
    expect(report.changes.map((c) => c.kind)).toEqual(["added"]);
    expect(report.unexpected).toEqual(["2:1"]);
  });
  test("a sibling reorder and a component swap are visible", () => {
    const report = compareLayers(before, page(title, { ...pro, main: { id: "4:5", name: "Card" } }), []);
    expect(report.changes.find((c) => c.id === pro.id)?.fields).toContain("main");
    expect(report.layout.length).toBeGreaterThan(0);
  });
  test("moving an unrelated layer into an allowed card is still unexpected", () => {
    const report = compareLayers(before, page({ ...pro, children: [text, title] }), [pro.id]);
    expect(report.unexpected).toContain(title.id);
  });
  test("diff reports edits without treating them as failed expectations", () => {
    const report = compareLayers(before, page(updated, title));
    expect(report.changes.map((c) => c.id)).toEqual([pro.id, text.id]);
    expect(report.unexpected).toEqual([]);
  });
  test("a change in a nested scope also satisfies its parent", () => {
    const card = { ...pro, children: [{ ...text, text: "$39" }] };
    const report = compareLayers(before, page(card, title), [pro.id, text.id]);
    expect(report.unchanged).toEqual([]);
    expect(report.unexpected).toEqual([]);
  });
  test("adding and removing children is allowed, moving a child outside is not", () => {
    const card = { ...pro, children: [{ ...text, id: "2:1" }] };
    const report = compareLayers(before, page(card, title), [pro.id]);
    expect(report.unexpected).toEqual([]);
    expect(report.layout).toEqual([text.id, "2:1"]);
    expect(compareLayers(before, page(card, title, text), [pro.id]).unexpected).toEqual([text.id]);
  });
  test("a removed target cannot pass as a successful edit", () => {
    const report = compareLayers(before, page(title), [pro.id]);
    expect(report.unexpected).toContain(pro.id);
    expect(report.changes.some((c) => c.id === text.id && c.kind === "removed")).toBe(true);
  });
  test("compares long labels beyond the preview and reports truncation", () => {
    const prefix = "a".repeat(150);
    const result = compareLayers({ ...text, text: prefix + "b" }, { ...text, text: prefix + "c" }, []);
    expect(result.unexpected).toEqual([text.id]);
    expect(result.changes[0].values?.[0].truncated).toBe(true);
  });
  test("rejects unknown scopes, incomplete snapshots and duplicate ids", () => {
    expect(() => compareLayers(before, before, ["7:7"])).toThrow(/7:7/);
    expect(() => compareLayers(page({ ...pro, childCount: 4 }), before, [])).toThrow(/incomplete/i);
    expect(() => compareLayers(page(pro, pro), before, [])).toThrow(/duplicate/i);
  });
});
