import { describe, expect, test } from "bun:test";
import type { El } from "../src/snapshot";
import { assignRules, droppedContent, type ComponentRule, type ImportSpec } from "../src/spec";
import { block, frame, page, words } from "./fixture";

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

describe("droppedContent", () => {
  const at = <E extends El>(el: E, box: [number, number, number, number]): E => ({ ...el, box });
  const title = at(words("h1.hero__title", "Build faster"), [0, 0, 400, 40]);
  const note = at(words("p.hero__note", "Lost inside"), [0, 50, 400, 20]);
  const hero = at(block("section.hero", [title, note]), [0, 0, 1440, 400]);
  const footer = at(block("footer.footer", [at(words("p", "© Acme"), [0, 410, 200, 20]), { ...at(block("img.logo"), [0, 440, 40, 40]), kind: "image", image: "logo" }]), [0, 400, 1440, 100]);
  const skip = at(words("a.skip", "Skip to content"), [-9999, 0, 120, 20]);
  const root = at(frame("body", [0, 0, 1440, 500], {}, [skip, hero, footer]), [0, 0, 1440, 500]);

  test("names a block no section holds, with what it held", () => {
    const { sections } = droppedContent(root, new Set([hero, title, note]));
    expect(sections).toEqual([expect.stringMatching(/^body > footer\.footer was dropped: .*1 text run and 1 image \("© Acme"\)/)]);
  });

  test("names content lost inside a block the build drew, apart from dropped sections", () => {
    const { sections, elements } = droppedContent(root, new Set([hero, title, footer, ...footer.children]));
    expect(sections).toEqual([]);
    expect(elements).toEqual([expect.stringMatching(/^body > section\.hero > p\.hero__note: 1 text run \("Lost inside"\)/)]);
  });

  test("counts nothing hidden off the page's edge", () => {
    expect(droppedContent(root, new Set([hero, title, note, footer, ...footer.children]))).toEqual({ sections: [], elements: [] });
  });
});
