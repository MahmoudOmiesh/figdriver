import { describe, expect, test } from "bun:test";
import { aliasesIn, movableAlias } from "../src/figma/migrate";

describe("aliasesIn", () => {
  const alias = (id: string) => ({ type: "VARIABLE_ALIAS", id });

  test("finds an alias in each mode of a variable and nested in a style's paints and effects", () => {
    expect(aliasesIn({ valuesByMode: { "1:0": alias("a"), "1:1": { r: 0, g: 0, b: 0 }, "1:2": alias("b") } })).toEqual([
      { path: ["valuesByMode", "1:0"], id: "a" },
      { path: ["valuesByMode", "1:2"], id: "b" },
    ]);

    const paints = [
      { type: "SOLID", boundVariables: { color: alias("a") } },
      {
        type: "GRADIENT_LINEAR",
        gradientStops: [{ position: 0 }, { position: 1, boundVariables: { color: alias("b") } }],
      },
    ];

    const effects = [{ type: "DROP_SHADOW", boundVariables: { radius: alias("c") } }];
    expect(aliasesIn({ paints, effects })).toEqual([
      { path: ["paints", 0, "boundVariables", "color"], id: "a" },
      { path: ["paints", 1, "gradientStops", 1, "boundVariables", "color"], id: "b" },
      { path: ["effects", 0, "boundVariables", "radius"], id: "c" },
    ]);
  });
});

describe("movableAlias", () => {
  test("accepts the aliases a variable or style can point elsewhere, and refuses one it has no way to move", () => {
    for (const path of [
      ["valuesByMode", "1:0"],
      ["boundVariables", "fontSize"],
      ["paints", 0, "boundVariables", "color"],
      ["effects", 2, "boundVariables", "radius"],
      ["layoutGrids", 0, "boundVariables", "count"],
    ]) {
      expect(movableAlias(path)).toBe(true);
    }

    expect(movableAlias(["paints", 1, "gradientStops", 1, "boundVariables", "color"])).toBe(false);
    expect(movableAlias(["boundVariables", "paints", 0])).toBe(false);
  });
});
