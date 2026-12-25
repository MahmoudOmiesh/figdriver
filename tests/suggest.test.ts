import { describe, expect, test } from "bun:test";
import { normalize } from "../src/core/layout";
import { reuseGap } from "../src/core/reuse";
import { textOf, walk, type Box, type El, type FrameEl } from "../src/core/snapshot";
import { assignRules } from "../src/core/spec";
import { ruleOf, suggestComponents } from "../src/core/suggest";
import { block, flex, icon, page, words } from "./fixture";

const slotted = <E extends El>(slot: string, el: E): E => ({ ...el, slot });

const painted = { bg: "rgb(240, 240, 240)" };

const button = (cls: string, label: string, pad = 8, bg = painted.bg) =>
  flex(`button.${cls}`, [words("span", label)], { pad: [pad, pad, pad, pad], bg });

const badge = (label: string, path: string) =>
  slotted("badge", flex("span", [icon(path), words("#text", label)], painted));

function toPageCoordinates(el: El, x = 0, y = 0): El {
  const [left, top, w, h] = el.box;
  const box: Box = [x + left, y + top, w, h];

  return el.kind === "text"
    ? { ...el, box, content: box }
    : el.kind === "frame"
      ? { ...el, box, children: el.children.map((c) => toPageCoordinates(c, box[0], box[1])) }
      : { ...el, box };
}

function applied(...children: El[]) {
  const root = normalize(toPageCoordinates(block("body", [flex("main.page", children, { flexDirection: "column" })])));
  const { suggestions, misses } = suggestComponents(root);
  const components = suggestions.map(ruleOf);

  const rules = assignRules(
    {
      name: "Test",
      snapshot: page(root),
      images: {},
      sections: [{ name: "Page", match: (el) => el.tag === "main" }],
      components,
    },
    root,
  );

  const textsOf = (el: El) => {
    const out: string[] = [];
    walk(el, (d) => d.kind === "text" && out.push(textOf(d)));

    return out.join(" ");
  };

  const found = suggestions.map(({ name }, i) => ({
    name,
    matches: (rules.occurrences.get(components[i]) ?? []).map((o) => (o.value ? `${o.value}: ` : "") + textsOf(o.el)),
  }));

  const gaps = [...rules.occurrences].flatMap(([rule, all]) =>
    all.flatMap(({ el, value }) => reuseGap(rules.mains.get(rule)!.get(value)!, el, rules) ?? []),
  );

  return { found, gaps, misses };
}

describe("suggested components", () => {
  const metric = (title: string) =>
    slotted(
      "card",
      flex(
        "div",
        [
          slotted("card-title", words("div", title)),
          slotted("card-footer", flex("div", [words("p", "a"), words("p", "b")])),
        ],
        {
          ...painted,
          flexDirection: "column",
        },
      ),
    );

  test("repeated cards that share a key with an unrelated one are matched without it, named after what they alone hold", () => {
    const chart = slotted(
      "card",
      block("div", [slotted("card-title", words("div", "Chart")), block("div.plot", [words("p", "x")])], painted),
    );

    expect(applied(metric("One"), metric("Two"), chart, metric("Three")).found).toEqual([
      { name: "Card with Footer", matches: ["One a b", "Two a b", "Three a b"] },
    ]);
  });

  test("badges whose repeated labels each have an icon of their own are the states of one component, apart from other badges", () => {
    const plain = (label: string) => slotted("badge", flex("span", [words("#text", label)], painted));

    const { found, gaps } = applied(
      badge("Done", "M1 1"),
      badge("In Process", "M2 2"),
      badge("Done", "M1 1"),
      badge("In Process", "M2 2"),
      plain("Cover"),
      plain("Summary"),
    );

    expect(found).toEqual([
      {
        name: "Badge Status",
        matches: ["Done: Done", "In Process: In Process", "Done: Done", "In Process: In Process"],
      },
      { name: "Badge", matches: ["Cover", "Summary"] },
    ]);
    expect(gaps).toEqual([]);
  });

  test("labels that never repeat are no states, however different the icons", () => {
    expect(applied(badge("Home", "M1 1"), badge("Team", "M2 2"), badge("Help", "M3 3")).found).toEqual([
      { name: "Badge", matches: ["Home", "Team", "Help"] },
    ]);
  });

  test("modifier classes name the variants of one component", () => {
    const { found } = applied(
      button("button.button--primary", "Buy", 8, "rgb(0, 0, 200)"),
      button("button.button--primary", "Go", 8, "rgb(0, 0, 200)"),
      button("button", "Cancel"),
    );

    expect(found).toEqual([{ name: "Button", matches: ["Primary: Buy", "Primary: Go", "Default: Cancel"] }]);
  });

  test("a differing padding splits one key into variants that each reuse their main", () => {
    const { found, gaps } = applied(
      ...["A", "B"].map((label) => slotted("menu-button", button("x", label, 8))),
      ...["C", "D"].map((label) => slotted("menu-button", button("x", label, 16))),
    );

    expect(found).toEqual([{ name: "Menu Button", matches: ["8: A", "8: B", "16: C", "16: D"] }]);
    expect(gaps).toEqual([]);
  });

  test("on utility classes, elements that share only some of them stay apart", () => {
    const pill = (label: string) => button("flex.items-center.rounded-md.px-4", label);

    const tile = (label: string) =>
      block("div.flex.items-center.rounded-md.p-6", [words("h3", label), words("p", "Copy")], painted);

    const { found, gaps } = applied(pill("Yes"), pill("No"), tile("One"), tile("Two"));
    expect(found.map((f) => f.matches)).toEqual([
      ["Yes", "No"],
      ["One Copy", "Two Copy"],
    ]);
    expect(gaps).toEqual([]);
  });

  test("icons, table cells, wrappers of one element and unpainted wrappers of one leaf are left out", () => {
    const twice = (make: () => El) => [make(), make()];
    const row = (el: FrameEl): FrameEl => ({ ...el, style: { ...el.style, display: "table-row" } });

    expect(
      applied(
        ...twice(() => icon("M1 1")),
        ...twice(() => row(block("div.holder", [block("td.cell", [words("p", "1"), words("p", "2")], painted)]))),
        ...twice(() => block("div.label-box", [words("p", "Only text")])),
      ).found,
    ).toEqual([]);

    expect(applied(...twice(() => block("li.item", [button("action", "Go")]))).found.map((f) => f.name)).toEqual([
      "Action",
    ]);
  });

  test("a component inside others stays one, while an unpainted part of a suggested component does not become one", () => {
    const names = applied(
      ...["One", "Two"].map((title) =>
        block(
          "article.plan",
          [words("h2", title), block("div.plan__copy", [words("p", "a"), words("p", "b")]), button("buy", "Buy")],
          painted,
        ),
      ),
    ).found.map((f) => f.name);

    expect(names).toEqual(["Plan", "Buy"]);
  });

  test("alike elements that cannot share a main are reported with what differs", () => {
    const { found, misses } = applied(
      slotted("tile", button("x", "A", 8)),
      slotted("tile", block("button.x", [words("span", "B")], { pad: [9, 1, 2, 3] })),
    );

    expect(found).toEqual([]);
    expect(misses.map((m) => [m.name, m.els.length, m.reason])).toEqual([
      ["Tile", 2, "button.x has another auto layout (mode)"],
    ]);
  });
});
