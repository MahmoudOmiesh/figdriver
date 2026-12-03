import { describe, expect, test } from "bun:test";
import { normalize } from "../src/core/layout";
import { childPairs, counterpart, reuseGap } from "../src/core/reuse";
import type { El, FrameEl } from "../src/core/snapshot";
import { assignRules, type ComponentRule } from "../src/core/spec";
import { block, icon, page, words } from "./fixture";

const byClass = (cls: string) => (el: El) => el.cls.includes(cls);

const button: ComponentRule = {
  name: "Button",
  match: byClass("button"),
  variant: { property: "Style", value: (el) => (el.cls.includes("ghost") ? "Ghost" : "Primary") },
};

const card: ComponentRule = { name: "Card", match: byClass("card") };

/** The gap each occurrence of `rule` has against its variant's main, in page order. */
function gaps(children: El[], components: ComponentRule[], rule = components[0]) {
  const root = normalize(block("div.page", children));

  const rules = assignRules(
    {
      name: "Test",
      snapshot: page(root),
      images: {},
      sections: [{ name: "Page", match: byClass("page") }],
      components,
    },
    root,
  );

  return rules.occurrences.get(rule)!.map(({ el, value }) => reuseGap(rules.mains.get(rule)!.get(value)!, el, rules));
}

const sized = (el: FrameEl, w: number, h: number): FrameEl => ({ ...el, box: [0, 0, w, h] });

const btn = (cls: string, label: string, pad = 8) =>
  block(`a.${cls}`, [words("span", label)], { pad: [pad, pad, pad, pad] });

describe("reuseGap", () => {
  test("text, paints, corners and shadows differ freely, since the instance overrides them", () => {
    const other = block("a.button", [words("span", "Learn more", { color: "rgb(255, 0, 0)" })], {
      pad: [8, 8, 8, 8],
      bg: "rgb(0, 0, 255)",
      radius: [12, 12, 12, 12],
      shadow: "rgba(0, 0, 0, 0.2) 0px 4px 8px 0px",
    });

    expect(gaps([btn("button", "Get started"), other], [button])).toEqual([undefined, undefined]);
  });

  test("padding that differs from the main is a gap that names the element, a sub-pixel difference is not", () => {
    expect(gaps([btn("button", "Get started"), btn("button", "Learn more", 16)], [button])).toEqual([
      undefined,
      "a.button has another auto layout (padding)",
    ]);
    expect(gaps([btn("button", "Get started"), btn("button", "Learn more", 8.01)], [button])).toEqual([
      undefined,
      undefined,
    ]);
  });

  test("another auto layout names each property that differs, and only those", () => {
    const row = (pad: number, justify = "flex-start", flexDirection = "row") =>
      block("div.card", [words("span", "A"), words("span", "B")], {
        display: "flex",
        flexDirection,
        pad: [pad, pad, pad, pad],
        justify,
      });

    expect(gaps([row(8), row(16, "center")], [card])[1]).toBe("div.card has another auto layout (align, padding)");
    expect(gaps([row(8), row(16, "center", "column")], [card])[1]).toBe("div.card has another auto layout (mode)");
  });

  test("a descendant of another fixed size is a gap", () => {
    const withThumb = (w: number) => block("div.card", [sized(block("div.thumb"), w, w)]);
    expect(gaps([withThumb(40), withThumb(64)], [card])[1]).toBe("div.thumb has another size or position");
  });

  test("a layer that is a component in one occurrence and a plain frame in another is a gap", () => {
    const occurrences = [block("div.card", [btn("button", "Go")]), block("div.card", [btn("link", "Go")])];
    expect(gaps(occurrences, [card, button])[1]).toBe("a.link is an instance of another component");
  });

  test("other children are a gap that lists both sets, and another kind of element names both", () => {
    const occurrences = [
      block("div.card", [words("h3.card__title", "One"), words("p.card__body", "Body")]),
      block("div.card", [words("h3.card__title", "Two")]),
      block("div.card", [block("div.card__title"), words("p.card__body", "Body")]),
    ];

    expect(gaps(occurrences, [card])).toEqual([
      undefined,
      "div.card has other children: the main has 2 (h3.card__title, p.card__body), this has 1 (h3.card__title)",
      "div.card__title is frame <div> where the main has text <h3>",
    ]);
  });

  test("an optional child a rule's booleans name may be left out, and nothing else may", () => {
    const badged = (...extra: El[]) =>
      block("div.card", [words("h3.card__title", "Title"), ...extra], { display: "flex", flexDirection: "column" });

    const optional: ComponentRule = { ...card, booleans: { Badge: (el) => el.cls.includes("card__badge") } };
    const badge = () => words("span.card__badge", "New");

    expect(gaps([badged(badge()), badged()], [optional])).toEqual([undefined, undefined]);
    expect(gaps([badged(badge()), badged()], [card])[1]).toContain("has other children");
    expect(gaps([badged(badge()), badged(words("p.card__body", "x"))], [optional])[1]).toBe(
      "p.card__body is text <p> where the main has text <span>",
    );
  });

  test("an instance cannot swap one logo for another, only one icon for another", () => {
    const logo = (fill: string) => ({
      ...icon("M0 0"),
      svg: `<svg><path fill="${fill}"></path><path fill="#000000"></path></svg>`,
    });

    const occurrences = [block("div.card", [logo("#ff0000")]), block("div.card", [logo("#00ff00")])];
    expect(gaps(occurrences, [card])[1]).toBe("svg.icon draws another SVG, and an instance can swap only icons");
    const icons = [block("div.card", [icon("M5 12h14")]), block("div.card", [icon("M1 1h2")])];
    expect(gaps(icons, [card])).toEqual([undefined, undefined]);
  });

  test("a nested instance swapped to another variant must match that variant's main", () => {
    // The Ghost main comes from the standalone button, with wider padding than the ghost button inside the second card.
    const occurrences = [
      btn("button.ghost", "Ghost", 16),
      block("div.card", [btn("button", "Go")]),
      block("div.card", [btn("button.ghost", "Go")]),
    ];

    expect(gaps(occurrences, [card, button], card)).toEqual([
      undefined,
      "a.button.ghost has another auto layout (padding)",
    ]);
  });
});

test("the layer of an occurrence that stands for a layer of the main skips an optional layer it leaves out", () => {
  const optional = (el: El) => el.cls.includes("badge");
  const main = block("div.card", [words("span.badge", "New"), words("h3", "Title"), words("p", "Body")]);
  const want = block("div.card", [words("h3", "Other"), words("p", "Copy")]);

  expect(childPairs(main, want, optional)).toEqual([undefined, 0, 1]);
  expect(counterpart(main, want, [0], optional)).toBeUndefined();
  expect(counterpart(main, want, [2], optional)).toBe(want.children[1]);
  expect(childPairs(main, block("div.card", [words("p", "Copy")]), optional)).toBeUndefined();
});
