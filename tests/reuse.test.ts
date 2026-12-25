import { describe, expect, test } from "bun:test";
import { normalize } from "../src/core/layout";
import { childPairs, counterpart, reuseGap, textDefaults } from "../src/core/reuse";
import type { Box, El, FrameEl, Style } from "../src/core/snapshot";
import { assignRules, type ComponentRule } from "../src/core/spec";
import { block, flex, icon, page, words } from "./fixture";

const byClass = (cls: string) => (el: El) => el.cls.includes(cls);

const button: ComponentRule = {
  name: "Button",
  match: byClass("button"),
  variant: { property: "Style", value: (el) => (el.cls.includes("ghost") ? "Ghost" : "Primary") },
};

const card: ComponentRule = { name: "Card", match: byClass("card") };

function assign(children: El[], components: ComponentRule[]) {
  const root = normalize(block("div.page", children));

  return assignRules(
    {
      name: "Test",
      snapshot: page(root),
      images: {},
      sections: [{ name: "Page", match: byClass("page") }],
      components,
    },
    root,
  );
}

function gaps(children: El[], components: ComponentRule[], rule = components[0]) {
  const rules = assign(children, components);

  return rules.occurrences.get(rule)!.map(({ el, value }) => reuseGap(rules.mains.get(rule)!.get(value)!, el, rules));
}

const sized = (el: FrameEl, w: number, h: number): FrameEl => ({ ...el, box: [0, 0, w, h] });

const btn = (cls: string, label: string, pad = 8) =>
  flex(`a.${cls}`, [words("span", label)], { pad: [pad, pad, pad, pad] });

describe("reuseGap", () => {
  test("text, paints, corners and shadows differ freely, since the instance overrides them", () => {
    const other = flex("a.button", [words("span", "Learn more", { color: "rgb(255, 0, 0)" })], {
      pad: [8, 8, 8, 8],
      bg: "rgb(0, 0, 255)",
      radius: [12, 12, 12, 12],
      shadow: "rgba(0, 0, 0, 0.2) 0px 4px 8px 0px",
    });

    expect(gaps([btn("button", "Get started"), other], [button])).toEqual([undefined, undefined]);
  });

  test("a label as wide as its grid column and a shorter one that fills it share a component", () => {
    const cell = (text: string, width: number, textAlign: string): El => ({
      ...words("span", text),
      box: [0, 0, 120, 20],
      content: [textAlign === "right" ? 120 - width : 0, 0, width, 20],
      style: { ...words("span", "").style, textAlign },
    });

    const grid = (text: string, width: number, textAlign = "right") =>
      sized(
        block("div.button", [cell(text, width, textAlign)], {
          display: "grid",
          gridCols: "120px 120px",
          gridRows: "20px",
        }),
        240,
        20,
      );

    expect(gaps([grid("1234567890", 120), grid("123", 36)], [button])).toEqual([undefined, undefined]);
    expect(gaps([grid("1234567890", 120), grid("123", 36, "left")], [button])[1]).toBeDefined();
  });

  test("a link and a button drawn alike are one component, a different tag inside is still a gap", () => {
    const item = (selector: string, label: string) => flex(selector, [words(label, "Inbox")], { pad: [8, 8, 8, 8] });

    expect(gaps([item("a.button", "span"), item("button.button", "span")], [button])).toEqual([undefined, undefined]);
    expect(gaps([item("a.button", "span"), item("a.button", "p")], [button])[1]).toBeDefined();
  });

  test("padding that differs from the main is a gap that names the element, a sub-pixel difference is not", () => {
    expect(gaps([btn("button", "Get started"), btn("button", "Learn more", 16)], [button])).toEqual([
      undefined,
      "a.button has another auto layout (padding 16 16 16 16, the main has 8 8 8 8)",
    ]);
    expect(gaps([btn("button", "Get started"), btn("button", "Learn more", 8.01)], [button])).toEqual([
      undefined,
      undefined,
    ]);
  });

  test("another auto layout names each property that differs, and only those", () => {
    const row = (pad: number, justify = "flex-start", flexDirection = "row") =>
      flex("div.card", [words("span", "A"), words("span", "B")], {
        flexDirection,
        pad: [pad, pad, pad, pad],
        justify,
      });

    expect(gaps([row(8), row(16, "center")], [card])[1]).toBe(
      "div.card has another auto layout (align, padding 16 16 16 16, the main has 8 8 8 8)",
    );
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
      flex("div.card", [words("h3.card__title", "Title"), ...extra], { flexDirection: "column" });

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
      "a.button.ghost has another auto layout (padding 8 8 8 8, the main has 16 16 16 16)",
    ]);
  });
});

describe("cards whose header is a grid", () => {
  const at = <E extends El>(el: E, box: Box): E => ({ ...el, box });

  const label = (box: Box) => ({ ...at(words("span", "+1%", { lineHeight: 100 }), box), content: box });

  const header = (gridTemplate: string | undefined, gridCols: string, badge: number, style: Partial<Style> = {}) =>
    at(
      block(
        "div.card",
        [
          at(block("div.title"), [0, 0, 200 - badge, 100]),
          at(block("div.badge", [label([200 - badge, 0, badge, 100])]), [200 - badge, 0, badge, 100]),
        ],
        { display: "grid", gridCols, gridRows: "100px", gridTemplate, ...style },
      ),
      [0, 0, 200, 100],
    );

  test("are one component though their content-sized columns differ, unless the page's columns were not captured", () => {
    const cards = (template?: string) => [header(template, "140px 60px", 60), header(template, "120px 80px", 80)];

    expect(gaps(cards("1fr auto"), [card])).toEqual([undefined, undefined]);
    expect(gaps(cards(), [card])[1]).toContain("(tracks)");
  });

  test("are not when a weight, a kind of track or a fixed width differs", () => {
    const main = header("1fr auto", "140px 60px", 60);
    const tracks = (other: FrameEl, first = main) => gaps([first, other], [card])[1];

    expect(tracks(header("1fr 60px", "140px 60px", 60))).toContain("(tracks)");
    expect(tracks(header("1fr 80px", "120px 80px", 80), header("1fr 60px", "140px 60px", 60))).toContain("(tracks)");
    expect(tracks(header("1.5fr 1fr", "120px 80px", 80), header("1fr 1fr", "100px 100px", 100))).toContain("(tracks)");
  });
});

describe("textDefaults", () => {
  const status = (state: string, label: string, ...more: El[]) =>
    flex(`span.status.${state}`, [words("span", label), ...more]);

  const rule: ComponentRule = {
    name: "Status",
    match: byClass("status"),
    variant: { property: "State", value: (el) => (el.cls.includes("done") ? "Done" : "In Process") },
  };

  const defaults = (children: El[], components = [rule]) =>
    [...textDefaults(components[0], assign(children, components))].map(([value, texts]) => [
      value,
      Object.fromEntries(texts.map((t) => [t.property, t.text])),
    ]);

  const pair = (state: string, a: string, b = a) => [status(state, a), status(state, b)];

  test("a label the variant decides gets a property per variant", () => {
    expect(defaults([...pair("open", "In Process"), ...pair("done", "Done")])).toEqual([
      ["In Process", { "In Process label": "In Process" }],
      ["Done", { "Done label": "Done" }],
    ]);
  });

  test("a label that varies inside a variant, or is seen repeating in only one, stays one shared property", () => {
    const shared = [
      ["In Process", { Label: "Open" }],
      ["Done", { Label: "Open" }],
    ];

    expect(defaults([...pair("open", "Open"), ...pair("done", "Done", "Closed")])).toEqual(shared);
    expect(defaults([...pair("open", "Open"), status("done", "Done")])).toEqual(shared);
  });

  test("the spec's own default keeps the property shared", () => {
    const children = [...pair("open", "Open"), ...pair("done", "Done")];
    expect(defaults(children, [{ ...rule, text: { Label: "Status" } }])).toEqual([
      ["In Process", { Label: "Status" }],
      ["Done", { Label: "Status" }],
    ]);
  });

  test("only the layer that follows the variant splits, and repeats are numbered in Figma's layer order", () => {
    const row = (state: string, label: string, who: string) => status(state, label, words("span", who));

    expect(
      defaults([
        row("open", "Open", "Ann"),
        row("open", "Open", "Bo"),
        row("done", "Done", "Cy"),
        row("done", "Done", "Di"),
      ]),
    ).toEqual([
      ["In Process", { "In Process label": "Open", "Label 2": "Ann" }],
      ["Done", { "Done label": "Done", "Label 2": "Ann" }],
    ]);

    const raised = {
      ...words("span", "Back"),
      style: { ...words("span", "").style, position: "absolute", zIndex: "-1" },
    };

    expect(defaults([status("open", "Front", raised)])).toEqual([
      ["In Process", { Label: "Back", "Label 2": "Front" }],
    ]);
  });

  test("two labels of the variant whose names differ only in case keep a property each", () => {
    const two = (state: string, a: string, b: string) =>
      flex(`span.status.${state}`, [words("span.x__id", a), words("span.x__ID", b)]);

    const [open] = defaults([
      two("open", "A", "B"),
      two("open", "A", "B"),
      two("done", "C", "D"),
      two("done", "C", "D"),
    ]);

    expect(open).toEqual(["In Process", { "In Process Id": "A", "In Process ID": "B" }]);
  });

  test("a layer named like another's number gets a name of its own", () => {
    const line = (slot: string, text: string) => ({ ...words("span", text), slot });
    const card = status("open", "Open", line("line", "Orange"), line("line", "Kiwi"), line("line-2", "Pear"));

    expect(defaults([card])).toEqual([
      ["In Process", { Label: "Open", Line: "Orange", "Line 2": "Kiwi", "Line 2 2": "Pear" }],
    ]);
  });

  test("text of a nested instance and text in several styles have no property", () => {
    const two = words("span", "Total ");
    two.runs.push({ ...two.runs[0], text: "$5", weight: 700 });
    const children = [status("open", "Open", two, btn("button", "Go"))];

    expect(defaults(children, [rule, button])).toEqual([["In Process", { Label: "Open" }]]);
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

describe("specs and mains", () => {
  const slotted = (slot: string, text: string): El => ({ ...words("span", text), slot });

  test("a rule's text defaults keep the layer names of 1.0 on a page captured with slots", () => {
    const row = (label: string) => flex("div.card", [slotted("card-label", label)]);

    const namesWith = (text?: Record<string, string>) => {
      const rule = { ...card, text };

      return [...textDefaults(rule, assign([row("A"), row("B")], [rule])).values()]
        .flat()
        .map((t) => [t.property, t.text]);
    };

    expect(namesWith()).toEqual([["Card Label", "A"]]);
    expect(namesWith({ "Card Label": "Name" })).toEqual([["Card Label", "Name"]]);
    expect(namesWith({ Label: "Name" })).toEqual([["Label", "Name"]]);
  });

  test("setting one text default keeps every other name, unless the names are only those of 1.0", () => {
    const metric = () =>
      flex("div.card", [
        slotted("card-title", "$1"),
        words("p", "Up"),
        slotted("card-note", "Now"),
        words("span", "+1%"),
      ]);

    const namesWith = (text: Record<string, string>) => {
      const rule = { ...card, text };

      return [...textDefaults(rule, assign([metric(), metric()], [rule])).values()].flat().map((t) => t.property);
    };

    expect(namesWith({ Label: "Trend" })).toEqual(["Card Title", "Paragraph", "Card Note", "Label"]);
    expect(namesWith({ Label: "Title", "Label 3": "Trend" })).toEqual(["Label", "Paragraph", "Label 2", "Label 3"]);
    expect(namesWith({ Label: "Trend", Typo: "?" })).toEqual(["Card Title", "Paragraph", "Card Note", "Label"]);
  });

  test("a label that wraps in a grid cell cannot be an instance of a main that sizes to one line", () => {
    const grid = { display: "grid", gridCols: "96px", gridRows: "80px" };

    const cell = (text: string, height: number): El => {
      const box: Box = [0, 0, 96, height];

      return {
        ...block("div.card", [{ ...words("span", text), box, content: box }], grid),
        box: [0, 0, 96, 80],
      };
    };

    const [line, wrapped] = [cell("MMMMMMMMMM", 24), cell("AAAAA BBBBB", 48)];
    const gap = (main: El, el: El) => reuseGap(main, el, assign([main, el], [card]));

    expect(gap(line, wrapped)).toBe("span wraps onto more lines than the main");
    expect(gap(wrapped, line)).toBeUndefined();
  });
});
