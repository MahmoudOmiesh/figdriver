import { describe, expect, test } from "bun:test";
import { exportTokens, parseTokensFile } from "../cli/tokens";
import type { Collection } from "../src/core/protocol";
import { previewTokenImport, reconcileTokenImport } from "../src/core/tokens";

type Var = Collection["variables"][number];

const variable = (
  name: string,
  type: VariableResolvedDataType,
  values: Var["values"],
  scopes?: VariableScope[],
  extra: Partial<Var> = {},
): Var => ({ name, id: `VariableID:${name}`, type, values, scopes, ...extra });

describe("variables as CSS", () => {
  const theme: Collection = {
    name: "Theme",
    id: "c1",
    modes: ["Light", "Dark Contrast"],
    variables: [
      variable("Brand/Primary 500", "COLOR", { Light: "#4f46e5", "Dark Contrast": "#818cf8" }),
      variable("Surface", "COLOR", {
        Light: "#ffffff80",
        "Dark Contrast": { alias: "Brand/Primary 500", id: "VariableID:Brand/Primary 500" },
      }),
    ],
  };

  test("puts the default mode under :root and each other mode under its data-theme, aliases as var()", () => {
    expect(exportTokens([theme], "css").text).toBe(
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

    const { text: css, count } = exportTokens([theme, sizes], "css");
    expect(css).toContain("  --surface: #ffffff80;\n  --space-4: 16px;\n  --radius: 8px;\n  --weight-bold: 700;\n}");
    expect(css).not.toContain("--font");
    expect(css).not.toContain("--flag");
    expect(count).toBe(5);
  });

  test("keeps the first of two variables that slug alike, and names the one left out", () => {
    const other: Collection = {
      name: "Other",
      id: "c3",
      modes: ["Default"],
      variables: [variable("brand/primary-500", "COLOR", { Default: "#000000" })],
    };

    const { text: css, warnings } = exportTokens([theme, other], "css");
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
      variables: [variable("gap", "FLOAT", { Default: 12 }), variable("size", "FLOAT", { Default: 4 })],
    };

    const brand: Collection = {
      name: "Brand",
      id: "c5",
      modes: ["Default"],
      variables: [
        variable("brand", "COLOR", { Default: { alias: "Library/Primary", id: "VariableID:remote" } }),
        variable("space", "FLOAT", { Default: { alias: "gap", id: "VariableID:gap" } }),
        variable("tight", "FLOAT", { Default: { alias: "size", id: "VariableID:size" } }),
      ],
    };

    expect(exportTokens([words, brand], "css").text).toBe(
      ":root {\n  --gap: 12px;\n  --size: 4px;\n  --space: var(--gap);\n  --tight: var(--size);\n}\n",
    );

    const { text: css, warnings } = exportTokens([words, brand], "css", { collection: "Brand" });
    expect(css).toBe(":root {\n  --space: 12px;\n  --tight: 4px;\n}\n");
    expect(warnings).toEqual([
      "Brand/brand is left out of :root: it aliases Library/Primary, which this file does not hold, such as a library's variable.",
    ]);
  });
});

describe("aliases that share a name across collections", () => {
  // A number and a color both named `brand`, in two collections, with a third collection's color aliasing the color.
  const numbers: Collection = {
    name: "Numbers",
    id: "c1",
    modes: ["Default"],
    variables: [variable("brand", "FLOAT", { Default: 4 }, undefined, { id: "VariableID:1:1" })],
  };

  const colors: Collection = {
    name: "Colors",
    id: "c2",
    modes: ["Default"],
    variables: [variable("brand", "COLOR", { Default: "#ff0000" }, undefined, { id: "VariableID:2:1" })],
  };

  const semantic: Collection = {
    name: "Semantic",
    id: "c3",
    modes: ["Default"],
    variables: [variable("accent", "COLOR", { Default: { alias: "brand", id: "VariableID:2:1" } })],
  };

  test("never points a color's var() at the number that took its property, and inlines the color instead", () => {
    const { text: css, warnings } = exportTokens([numbers, colors, semantic], "css");
    expect(css).toBe(":root {\n  --brand: 4px;\n  --accent: #ff0000;\n}\n");
    expect(warnings).toEqual(["Colors/brand is left out of :root: --brand already holds another variable."]);
  });

  test("matches an alias without an id by name among variables of its own type only", () => {
    const legacy: Collection = {
      ...semantic,
      variables: [variable("accent", "COLOR", { Default: { alias: "brand" } })],
    };

    expect(exportTokens([numbers, colors, legacy], "css").text).toContain("--accent: #ff0000;");
  });

  test("exports both under the properties their WEB code syntax names, and aliases the color's", () => {
    const named: Collection = {
      ...colors,
      variables: [{ ...colors.variables[0], codeSyntax: { WEB: "var(--color-brand)" } }],
    };

    const { text: css, warnings } = exportTokens([numbers, named, semantic], "css");
    expect(css).toBe(":root {\n  --brand: 4px;\n  --color-brand: #ff0000;\n  --accent: var(--color-brand);\n}\n");
    expect(warnings).toEqual([]);
  });

  test("--strict fails on a variable left out, and --collection takes a name or an id and rejects any other", () => {
    expect(() => exportTokens([numbers, colors, semantic], "css", { strict: true })).toThrow(
      /--strict: Colors\/brand is left out/,
    );
    expect(exportTokens([numbers, colors, semantic], "css", { collection: "c3", strict: true }).text).toBe(
      ":root {\n  --accent: #ff0000;\n}\n",
    );
    expect(() => exportTokens([numbers], "css", { collection: "Nope" })).toThrow(
      /no variable collection named "Nope".*"Numbers" \(c1\)/,
    );
  });
});

describe("token formats", () => {
  const primitives: Collection = {
    name: "Primitives",
    id: "c1",
    modes: ["Light", "Dark"],
    variables: [
      variable("brand/primary", "COLOR", { Light: "#4f46e5", Dark: "#818cf8" }),
      variable("radius/md", "FLOAT", { Light: 8, Dark: 8 }, ["CORNER_RADIUS"]),
      variable("opacity/muted", "FLOAT", { Light: 0.5, Dark: 0.5 }, ["OPACITY"]),
      variable("surface", "COLOR", {
        Light: "#ffffff",
        Dark: { alias: "brand/primary", id: "VariableID:brand/primary" },
      }),
    ],
  };

  test("tailwind puts the default mode under @theme with Tailwind namespaces, and other modes under data-theme", () => {
    const { text, count } = exportTokens([primitives], "tailwind");
    expect(text).toBe(
      "@theme {\n  --color-brand-primary: #4f46e5;\n  --radius-md: 8px;\n  --opacity-muted: 0.5;\n  --color-surface: #ffffff;\n}\n\n" +
        '[data-theme="dark"] {\n  --color-brand-primary: #818cf8;\n  --radius-md: 8px;\n  --opacity-muted: 0.5;\n  --color-surface: var(--color-brand-primary);\n}\n',
    );
    expect(count).toBe(4);
  });

  test("dtcg writes a group per collection, typed tokens, path aliases, and every mode with the variable id", () => {
    const { text, count } = exportTokens([primitives], "dtcg");
    const tokens = JSON.parse(text);

    expect(count).toBe(4);
    expect(tokens.Primitives.$extensions).toEqual({ "com.figdriver": { id: "c1", modes: ["Light", "Dark"] } });
    expect(tokens.Primitives.brand.primary).toEqual({
      $type: "color",
      $value: "#4f46e5",
      $extensions: {
        "com.figdriver": { id: "VariableID:brand/primary", modes: { Light: "#4f46e5", Dark: "#818cf8" } },
      },
    });
    expect(tokens.Primitives.radius.md).toMatchObject({ $type: "dimension", $value: "8px" });
    expect(tokens.Primitives.opacity.muted).toMatchObject({ $type: "number", $value: 0.5 });
    expect(tokens.Primitives.surface.$extensions["com.figdriver"].modes).toEqual({
      Light: "#ffffff",
      Dark: "{Primitives.brand.primary}",
    });
  });

  test("a dtcg export reads back as the same collection, modes, values, and aliases", () => {
    const { plan, warnings } = parseTokensFile(exportTokens([primitives], "dtcg").text, "dtcg");

    expect(warnings).toEqual([]);
    expect(plan.collection).toBe("Primitives");
    expect(plan.modes).toEqual(["Light", "Dark"]);
    expect(plan.variables).toEqual([
      { name: "brand/primary", type: "COLOR", values: { Light: "#4f46e5", Dark: "#818cf8" } },
      { name: "radius/md", type: "FLOAT", values: { Light: 8, Dark: 8 }, scopes: ["CORNER_RADIUS"] },
      { name: "opacity/muted", type: "FLOAT", values: { Light: 0.5, Dark: 0.5 }, scopes: ["OPACITY"] },
      { name: "surface", type: "COLOR", values: { Light: "#ffffff", Dark: { alias: "brand/primary" } } },
    ]);
  });

  test("reads plain dtcg files: inherited group types, rem, object colors, aliases, and skips other token types", () => {
    const file = JSON.stringify({
      color: {
        $type: "color",
        blue: { $value: { colorSpace: "srgb", components: [0, 0, 1], alpha: 0.5, hex: "#0000ff" } },
        link: { $value: "{color.blue}" },
      },
      space: {
        sm: { $type: "dimension", $value: "0.5rem" },
        md: { $type: "dimension", $value: { value: 12, unit: "px" } },
      },
      font: { body: { $type: "fontFamily", $value: "Inter" } },
    });

    const { plan, warnings } = parseTokensFile(file, "dtcg", "Brand");
    expect(plan).toEqual({
      collection: "Brand",
      modes: ["Default"],
      variables: [
        { name: "color/blue", type: "COLOR", values: { Default: "#0000ff80" } },
        { name: "color/link", type: "COLOR", values: { Default: { alias: "color/blue" } } },
        { name: "space/sm", type: "FLOAT", values: { Default: 8 } },
        { name: "space/md", type: "FLOAT", values: { Default: 12 } },
      ],
    });
    expect(warnings).toEqual([
      "font/body is left out: figdriver imports color, dimension, and number tokens, not fontFamily.",
    ]);
    expect(() => parseTokensFile("{", "dtcg")).toThrow(/not JSON/);
  });

  test("a dtcg file of several collections needs --collection, and rejects one it lacks", () => {
    const both = exportTokens([primitives, { ...primitives, name: "Copy", id: "c2" }], "dtcg").text;

    expect(() => parseTokensFile(both, "dtcg")).toThrow(/several collections.*Primitives, Copy/);
    expect(() => parseTokensFile(both, "dtcg", "Nope")).toThrow(/no collection "Nope"/);
    expect(parseTokensFile(both, "dtcg", "Copy").plan.collection).toBe("Copy");
  });

  test("reads CSS custom properties per mode, types aliases by their targets, and names what it cannot read", () => {
    const css = `/* tokens */
:root {
  --brand: #4F46E5;
  --ink: rgb(0 0 0 / 50%);
  --space-2: 8px;
  --weight: 700;
  --accent: var(--brand);
  --font: "Inter", sans-serif;
  --ghost: var(--nowhere);
}
[data-theme="dark"] {
  --brand: #818cf8;
  --space-2: #000000;
}`;

    const { plan, warnings } = parseTokensFile(css, "css", "Brand");
    expect(plan).toEqual({
      collection: "Brand",
      modes: ["Default", "dark"],
      variables: [
        {
          name: "brand",
          type: "COLOR",
          values: { Default: "#4f46e5", dark: "#818cf8" },
          codeSyntaxWeb: "var(--brand)",
        },
        { name: "ink", type: "COLOR", values: { Default: "#00000080" }, codeSyntaxWeb: "var(--ink)" },
        { name: "space-2", type: "FLOAT", values: { Default: 8 }, codeSyntaxWeb: "var(--space-2)" },
        { name: "weight", type: "FLOAT", values: { Default: 700 }, codeSyntaxWeb: "var(--weight)" },
        { name: "accent", type: "COLOR", values: { Default: { alias: "brand" } }, codeSyntaxWeb: "var(--accent)" },
      ],
    });
    expect(warnings).toEqual([
      '--font is left out of Default: figdriver imports colors, lengths, numbers, and var() aliases, not "Inter", sans-serif.',
      "space-2 keeps no dark value: #000000 is not a number.",
      "ghost is left out: it only aliases variables the file does not define, so its type is unknown. Give it a $type, or define its target.",
    ]);
  });

  test("a dry run counts the variables an import creates and updates, the modes it adds, and what it cannot bind", () => {
    const existing: Collection = {
      name: "Brand",
      id: "c9",
      modes: ["Light", "Dark"],
      variables: [
        variable("Brand/Primary", "COLOR", { Light: "#000000", Dark: "#000000" }),
        variable("space-2", "COLOR", { Light: "#000000", Dark: "#000000" }),
      ],
    };

    const { plan } = parseTokensFile(
      ':root { --brand-primary: #4f46e5; --space-2: 8px; }\n[data-theme="dark"] { --brand-primary: #fff; }\n[data-theme="contrast"] { --brand-primary: #000; }',
      "css",
      "Brand",
    );

    const summary = previewTokenImport(
      {
        ...plan,
        variables: [...plan.variables, { name: "link", type: "COLOR", values: { Default: { alias: "nowhere" } } }],
      },
      [existing],
    );

    expect(summary).toEqual({
      collection: "Brand",
      created: 1,
      updated: 1,
      modes: ["Light", "Dark", "contrast"],
      warnings: [
        "space-2 is left out: Brand/space-2 is a COLOR variable.",
        ...["Default", "dark", "contrast"].map(
          (mode) =>
            `link keeps its ${mode} value: it aliases nowhere, which neither the tokens file nor this Figma file holds.`,
        ),
      ],
    });
  });

  test("a dry run binds an alias to an upserted or existing variable of its type, never to one left out for a type clash", () => {
    const existing: Collection = {
      name: "Brand",
      id: "c9",
      modes: ["Default"],
      variables: [variable("gap", "COLOR", { Default: "#000000" }), variable("ink", "COLOR", { Default: "#000000" })],
    };

    const other: Collection = {
      name: "Other",
      id: "c8",
      modes: ["Default"],
      variables: [variable("space", "FLOAT", { Default: 4 })],
    };

    const summary = previewTokenImport(
      {
        collection: "Brand",
        modes: ["Default"],
        variables: [
          { name: "gap", type: "FLOAT", values: { Default: 8 } },
          { name: "ink", type: "COLOR", values: { Default: "#111111" } },
          { name: "pad", type: "FLOAT", values: { Default: { alias: "gap" } } },
          { name: "text", type: "COLOR", values: { Default: { alias: "ink" } } },
          { name: "inset", type: "FLOAT", values: { Default: { alias: "space" } } },
        ],
      },
      [existing, other],
    );

    expect(summary).toMatchObject({ created: 3, updated: 1 });
    expect(summary.warnings).toEqual([
      "gap is left out: Brand/gap is a COLOR variable.",
      "pad keeps its Default value: it aliases gap, which neither the tokens file nor this Figma file holds.",
    ]);
  });

  test("reconciles reordered plan modes against existing default modes without colliding", () => {
    const plan = {
      collection: "Theme",
      modes: ["Dark", "Light"],
      variables: [{ name: "bg", type: "COLOR" as const, values: { Dark: "#000000", Light: "#ffffff" } }],
    };

    const singleExisting = reconcileTokenImport(plan, [
      { name: "Theme", modes: [{ name: "Light", modeId: "m1" }], variables: [] },
    ]);

    expect(singleExisting.modeSteps).toEqual([
      { planMode: "Dark", action: "add" },
      { planMode: "Light", action: "use", existing: { name: "Light", modeId: "m1" } },
    ]);
    expect(singleExisting.summary.modes).toEqual(["Light", "Dark"]);

    const reversedExisting = reconcileTokenImport(plan, [
      {
        name: "Theme",
        modes: [
          { name: "Light", modeId: "m1" },
          { name: "Dark", modeId: "m2" },
        ],
        variables: [],
      },
    ]);

    expect(reversedExisting.modeSteps).toEqual([
      { planMode: "Dark", action: "use", existing: { name: "Dark", modeId: "m2" } },
      { planMode: "Light", action: "use", existing: { name: "Light", modeId: "m1" } },
    ]);
    expect(reversedExisting.summary.modes).toEqual(["Light", "Dark"]);
  });
});
