import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { previewOf } from "../src/core/preview";
import type { El } from "../src/core/snapshot";
import type { ImportSpec } from "../src/core/spec";
import { block, flex, page, words } from "./fixture";

const byClass = (cls: string) => (el: El) => el.cls.includes(cls);

const button = (cls: string, label: string, pad = 8) =>
  flex(`a.${cls}`, [words("span", label)], { pad: [pad, pad, pad, pad], bg: "rgb(0, 0, 0)" });

const preview = (children: El[], components: ImportSpec["components"]) =>
  previewOf({
    name: "Test",
    snapshot: page(block("body", [block("main.page", children)])),
    images: {},
    sections: [{ name: "Home", match: byClass("page") }],
    components,
  });

describe("previewOf", () => {
  const style = { property: "Style", value: (el: El) => (el.cls.includes("ghost") ? "Ghost" : "Primary") };

  test("counts each variant's elements and gives the text its main shows by default", () => {
    const { sections, rules, repeated, warnings } = preview(
      [button("button", "Buy"), button("button.ghost", "Learn"), button("button", "Go")],
      [{ name: "Button", match: byClass("button"), variant: style, text: { Label: "Button" } }],
    );

    expect(sections).toEqual(["Home"]);
    expect(rules).toEqual([
      {
        name: "Button",
        count: 3,
        property: "Style",
        variants: [
          { value: "Primary", count: 2, text: { Label: "Button" } },
          { value: "Ghost", count: 1, text: { Label: "Button" } },
        ],
        gaps: [],
      },
    ]);
    expect([repeated, warnings]).toEqual([[], []]);
  });

  test("elements that cannot be instances are counted by reason, and not again inside a card that reuses its main", () => {
    const odd = () => block("div.card", [button("button", "Go", 16)]);

    const { rules } = preview(
      [button("button", "Buy"), button("button", "A", 16), button("button", "B", 16), odd(), odd()],
      [
        { name: "Button", match: byClass("button") },
        { name: "Card", match: byClass("card") },
      ],
    );

    const gap = {
      variant: "",
      selector: "a.button",
      reason: "a.button has another auto layout (padding 16 16 16 16, the main has 8 8 8 8)",
    };

    expect(rules.map((r) => [r.name, r.gaps])).toEqual([
      ["Button", [{ ...gap, count: 3 }]],
      ["Card", []],
    ]);
  });

  test("repeated elements are listed only where no rule matches them or a component around them", () => {
    const card = (cls: string) =>
      block(`div.${cls}`, [button("inner", "Go"), words("p", "Copy")], { bg: "rgb(9, 9, 9)" });

    const children = [
      card("card"),
      card("card"),
      button("buy", "A"),
      button("buy", "B"),
      button("odd", "C"),
      button("odd", "D", 20),
    ];

    expect(preview(children, [{ name: "Card", match: byClass("card") }]).repeated).toEqual([
      { name: "Buy", selector: "a.buy", count: 2, reason: null },
      {
        name: "Odd",
        selector: "a.odd",
        count: 2,
        reason: "a.odd has another auto layout (padding 20 20 20 20, the main has 8 8 8 8)",
      },
    ]);
  });

  test("warns when a variant's main shows a label that none of its instances shows, unless the rule set it", () => {
    const children = [button("button", "Buy"), button("button", "Go"), button("button.ghost", "Learn")];
    const rule = { name: "Button", match: byClass("button"), variant: style };

    expect(preview(children, [rule]).warnings).toEqual([
      'Button: the main of Style=Ghost shows "Buy" in Label, while its instances show "Learn". Set the rule\'s text: { "Label": "…" } to a placeholder that fits every variant.',
    ]);
    expect(preview(children, [{ ...rule, text: { Label: "Button" } }]).warnings).toEqual([]);
  });

  test("names what else would leave the run on a draft: text defaults for no layer, and content in no section", () => {
    const rule = { name: "Button", match: byClass("button"), text: { Title: "Button" } };
    const spec = { name: "Test", images: {}, sections: [{ name: "Home", match: byClass("page") }], components: [rule] };

    const snapshot = page(
      block("body", [block("main.page", [button("button", "Buy")]), block("footer", [words("p", "Legal")])]),
    );

    expect(previewOf({ ...spec, snapshot }).problems).toEqual([
      'Button has no text layer "Title". Its text layers: Label',
      expect.stringMatching(/^body > footer was dropped: no section rule matches it/),
    ]);
  });

  test("long selectors in a reason are cut", () => {
    const long = `button.${Array.from({ length: 30 }, (_, i) => `utility-${i}`).join(".")}`;

    const { rules } = preview(
      [button(long, "A"), button(long, "B", 20)],
      [{ name: "Button", match: byClass("button") }],
    );

    const [gap] = rules[0].gaps;

    expect(gap.selector).toMatch(/^a\.button\.utility-0.*…$/);
    expect(gap.reason).toMatch(
      /^a\.button\.utility-0.*… has another auto layout \(padding 20 20 20 20, the main has 8 8 8 8\)$/,
    );
    expect(gap.reason.length).toBeLessThan(145);
  });
});

describe("import preview", () => {
  const SPEC = `import { importDesign } from "figdriver";
import snapshot from "./snapshot.json";

importDesign({
  name: "Shop",
  snapshot,
  images: {},
  sections: [{ name: "Home", match: (el) => el.cls.includes("page") }],
  components: [{ name: "Button", match: (el) => el.cls.includes("button") }],
});
`;

  function run(source: string | undefined, ...children: El[]) {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-preview-"));

    try {
      writeFileSync(join(dir, "snapshot.json"), JSON.stringify(page(block("body", [block("main.page", children)]))));

      if (source !== undefined) writeFileSync(join(dir, "index.ts"), source);

      const { status, stdout, stderr } = spawnSync(
        "bun",
        [resolve(import.meta.dirname, "../cli/main.ts"), "import", "preview", dir, "--json"],
        { encoding: "utf8", env: { ...process.env, CDP_PORT: "1" } },
      );

      return {
        status,
        result: JSON.parse(stdout),
        noBrowser: (stdout + stderr).includes("No Chromium-based browser found"),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("exits 1 with PREVIEW_FAILED and the gaps when a rule matches an element that cannot be an instance", () => {
    const passed = run(SPEC, button("button", "Buy"), button("button", "Go"));

    if (passed.noBrowser) return;
    expect(passed).toMatchObject({ status: 0, result: { ok: true, command: "import preview", design: "Shop" } });

    const { status, result } = run(SPEC, button("button", "Buy"), button("button", "Go", 20));
    expect(status).toBe(1);
    expect(result).toMatchObject({
      ok: false,
      code: "PREVIEW_FAILED",
      rules: [
        {
          name: "Button",
          count: 2,
          gaps: [{ count: 1, reason: "a.button has another auto layout (padding 20 20 20 20, the main has 8 8 8 8)" }],
        },
      ],
    });
  }, 30000);

  test("spec code cannot reach Node, and a spec must call importDesign once", () => {
    const probe = run(SPEC.replace('"Shop"', "`process: ${'process' in globalThis}`"), button("button", "Buy"));

    if (probe.noBrowser) return;
    expect(probe.result.design).toBe("process: false");
    expect(run('import "figdriver";', button("button", "Buy")).result.error).toContain("never called importDesign");
    expect(run(`${SPEC}${SPEC.slice(SPEC.indexOf("importDesign({"))}`).result.error).toContain(
      "calls importDesign 2 times",
    );
    expect(run(undefined).result.error).toContain("A design needs an index.ts entry");
  }, 30000);
});
