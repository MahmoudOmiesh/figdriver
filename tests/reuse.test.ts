import { describe, expect, test } from "bun:test";
import { normalize } from "../src/core/layout";
import { reuseGap } from "../src/core/reuse";
import type { El, FrameEl } from "../src/core/snapshot";
import { assignRules, type ComponentRule } from "../src/core/spec";
import { block, page, words } from "./fixture";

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
      "a.button has another auto layout",
    ]);
    expect(gaps([btn("button", "Get started"), btn("button", "Learn more", 8.01)], [button])).toEqual([
      undefined,
      undefined,
    ]);
  });

  test("a descendant of another fixed size is a gap", () => {
    const withThumb = (w: number) => block("div.card", [sized(block("div.thumb"), w, w)]);
    expect(gaps([withThumb(40), withThumb(64)], [card])[1]).toBe("div.thumb has another size or position");
  });

  test("a layer that is a component in one occurrence and a plain frame in another is a gap", () => {
    const occurrences = [block("div.card", [btn("button", "Go")]), block("div.card", [btn("link", "Go")])];
    expect(gaps(occurrences, [card, button])[1]).toBe("a.link is an instance of another component");
  });

  test("a nested instance swapped to another variant must match that variant's main", () => {
    // The Ghost main comes from the standalone button, with wider padding than the ghost button inside the second card.
    const occurrences = [
      btn("button.ghost", "Ghost", 16),
      block("div.card", [btn("button", "Go")]),
      block("div.card", [btn("button.ghost", "Go")]),
    ];

    expect(gaps(occurrences, [card, button], card)).toEqual([undefined, "a.button.ghost has another auto layout"]);
  });
});
