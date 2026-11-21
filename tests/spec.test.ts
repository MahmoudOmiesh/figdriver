import { describe, expect, test } from "bun:test";
import type { El } from "../src/snapshot";
import { assignRules, type ComponentRule, type ImportSpec } from "../src/spec";
import { block, page } from "./fixture";

const byClass = (cls: string) => (el: El) => el.cls.includes(cls);
const assign = (root: El, components: ComponentRule[], sections = [{ name: "Page", match: byClass("page") }]) =>
  assignRules({ name: "Test", snapshot: page(root), images: {}, sections, components } satisfies ImportSpec, root);

describe("assignRules", () => {
  const root = block("div.page", [block("div.card", [block("span.badge")])]);

  test("a component inside another is an instance in it", () => {
    const { assignments, libraryRules } = assign(root, [{ name: "Card", match: byClass("card") }, { name: "Badge", match: byClass("badge") }]);
    expect(libraryRules.map((r) => r.name)).toEqual(["Card", "Badge"]);
    expect(assignments.get((root.children[0] as typeof root).children[0])?.rule.name).toBe("Badge");
  });

  test("a rule that matches nothing is skipped with a warning that names it", () => {
    const { libraryRules, warnings } = assign(root, [{ name: "Card", match: byClass("card") }, { name: "Hero", match: byClass("hero") }]);
    expect(libraryRules.map((r) => r.name)).toEqual(["Card"]);
    expect(warnings).toEqual([expect.stringContaining('"Hero" matches no element')]);
  });

  test("a page no section matches fails before any write, naming the sections", () => {
    expect(() => assign(root, [], [{ name: "Hero", match: byClass("hero") }])).toThrow(/No section rule matches .* Section\/Hero/);
  });

  test("a rule whose main holds another of its matches fails, naming the rule and the elements", () => {
    const nested = block("div.page", [block("ul.menu", [block("li", [block("ul.menu.sub")])])]);
    expect(() => assign(nested, [{ name: "Menu", match: byClass("menu") }])).toThrow('"Menu" holds "Menu" (ul.menu contains ul.menu.sub)');
  });
});
