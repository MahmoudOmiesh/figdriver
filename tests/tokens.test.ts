import { describe, expect, test } from "bun:test";
import { cssOf } from "../cli/tokens";
import type { Collection } from "../src/figma/read";

const variable = (
  name: string,
  type: VariableResolvedDataType,
  values: Collection["variables"][number]["values"],
  scopes?: VariableScope[],
) => ({ name, id: `VariableID:${name}`, type, values, scopes });

describe("variables as CSS", () => {
  const theme: Collection = {
    name: "Theme",
    id: "c1",
    modes: ["Light", "Dark Contrast"],
    variables: [
      variable("Brand/Primary 500", "COLOR", { Light: "#4f46e5", "Dark Contrast": "#818cf8" }),
      variable("Surface", "COLOR", { Light: "#ffffff80", "Dark Contrast": { alias: "Brand/Primary 500" } }),
    ],
  };

  test("puts the default mode under :root and each other mode under its data-theme, aliases as var()", () => {
    expect(cssOf([theme]).css).toBe(
      ":root {\n  --brand-primary-500: #4f46e5;\n  --surface: #ffffff80;\n}\n\n" +
        '[data-theme="dark-contrast"] {\n  --brand-primary-500: #818cf8;\n  --surface: var(--brand-primary-500);\n}\n',
    );
  });

  test("gives numbers pixels unless they only set weight or opacity, and leaves out strings and booleans", () => {
    const sizes: Collection = {
      name: "Size",
      id: "c2",
      modes: ["Base"],
      variables: [
        variable("space/4", "FLOAT", { Base: 16 }),
        variable("radius", "FLOAT", { Base: 8 }, ["CORNER_RADIUS"]),
        variable("weight/bold", "FLOAT", { Base: 700 }, ["FONT_WEIGHT"]),
        variable("font", "STRING", { Base: "Inter" }),
        variable("flag", "BOOLEAN", { Base: true }),
      ],
    };

    const { css } = cssOf([theme, sizes]);
    expect(css).toContain("  --surface: #ffffff80;\n  --space-4: 16px;\n  --radius: 8px;\n  --weight-bold: 700;\n}");
    expect(css).not.toContain("--font");
    expect(css).not.toContain("--flag");
  });

  test("keeps the first of two variables that slug alike, and names the one left out", () => {
    const other: Collection = {
      name: "Other",
      id: "c3",
      modes: ["Default"],
      variables: [variable("brand/primary-500", "COLOR", { Default: "#000000" })],
    };

    const { css, warnings } = cssOf([theme, other]);
    expect(css).toContain("--brand-primary-500: #4f46e5;");
    expect(css).not.toContain("#000000");
    expect(warnings).toEqual([
      "Other/brand/primary-500 is left out of :root: --brand-primary-500 already holds another variable.",
    ]);
  });

  test("gives an alias to a variable the CSS does not declare that variable's value, or leaves it out and says so", () => {
    const words: Collection = {
      name: "Words",
      id: "c4",
      modes: ["Default"],
      variables: [variable("gap", "STRING", { Default: "12" }), variable("size", "FLOAT", { Default: 4 })],
    };

    const brand: Collection = {
      name: "Brand",
      id: "c5",
      modes: ["Default"],
      variables: [
        variable("brand", "COLOR", { Default: { alias: "Library/Primary" } }),
        variable("space", "FLOAT", { Default: { alias: "gap" } }),
        variable("tight", "FLOAT", { Default: { alias: "size" } }),
      ],
    };

    const { css, warnings } = cssOf([words, brand]);
    expect(css).toBe(":root {\n  --size: 4px;\n  --space: 12;\n  --tight: var(--size);\n}\n");
    expect(warnings).toEqual([
      "Brand/brand is left out of :root: it aliases Library/Primary, which this file does not hold, such as a library's variable.",
    ]);
  });
});
