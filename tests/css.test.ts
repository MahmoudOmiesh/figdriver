import { describe, expect, test } from "bun:test";
import { gradientOf, hexOf, parseColor, shadowOf } from "../src/core/css";
import { variableColors } from "../src/figma/review";

describe("parseColor", () => {
  test("reads the forms a browser reports and the hex forms a stylesheet declares, and gives nothing for a value that is not a color", () => {
    expect(parseColor("rgb(255, 0, 0)")).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseColor("rgba(0, 0, 255, 0.5)")).toEqual({ r: 0, g: 0, b: 1, a: 0.5 });
    expect(parseColor("rgb(0 255 0 / 0.25)")).toEqual({ r: 0, g: 1, b: 0, a: 0.25 });
    expect(parseColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(hexOf(parseColor("#0B1b2B")!)).toBe("#0b1b2b");
    expect(hexOf(parseColor("#fa0")!)).toBe("#ffaa00");
    expect(parseColor("var(--navy)")).toBeUndefined();
    expect(parseColor("none")).toBeUndefined();
  });

  // Chromium keeps oklch() and oklab() in computed styles, so Tailwind v4 pages report them. Expected bytes are what Chromium paints.
  test.each([
    ["oklch(0.637 0.237 25.331)", [251, 44, 54]],
    ["oklch(62.3% 0.214 259.815)", [43, 127, 255]],
    ["oklch(0.7 0.1 120deg)", [149, 168, 94]],
    ["oklch(0.9 0.4 150)", [0, 255, 0]],
    ["oklab(0.5 0.1 -0.1)", [129, 69, 154]],
    ["hsl(200 50% 50%)", [64, 149, 191]],
    ["hsl(10, 80%, 30%)", [138, 36, 14]],
  ])("reads %s as Chromium paints it", (css, bytes) => {
    const c = parseColor(css)!;
    [c.r, c.g, c.b].forEach((v, i) => expect(Math.abs(Math.round(v * 255) - bytes[i])).toBeLessThanOrEqual(1));
  });

  test("reads the alpha of a modern color", () => {
    expect(parseColor("oklch(0.7 0.1 120 / 0.5)")!.a).toBe(0.5);
    expect(parseColor("rgb(0 255 0 / 25%)")!.a).toBe(0.25);
  });
});

describe("gradientOf", () => {
  const stops = (css: string) => gradientOf(css, 200, 100)!.gradientStops;

  test("runs left to right at 90deg or to right, and top to bottom by default", () => {
    const matrix = (css: string) => gradientOf(css, 200, 100)!.gradientTransform.flat();
    matrix("linear-gradient(90deg, rgb(255, 0, 0), rgb(0, 0, 255))").forEach((v, i) =>
      expect(v).toBeCloseTo([1, 0, 0, 0, 1, 0][i]),
    );
    matrix("linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255))").forEach((v, i) =>
      expect(v).toBeCloseTo([0, 1, 0, -1, 0, 1][i]),
    );
    expect(matrix("linear-gradient(to right, rgb(255, 0, 0), rgb(0, 0, 255))")).toEqual(
      matrix("linear-gradient(90deg, rgb(255, 0, 0), rgb(0, 0, 255))"),
    );
  });

  test("spreads stops that have no position evenly between the ones that do", () => {
    expect(stops("linear-gradient(rgb(255, 0, 0), rgb(0, 255, 0), rgb(0, 0, 255))").map((s) => s.position)).toEqual([
      0, 0.5, 1,
    ]);
    expect(
      stops("linear-gradient(rgb(255, 0, 0) 20%, rgb(0, 255, 0), rgb(0, 0, 255) 60%)").map((s) => s.position),
    ).toEqual([0.2, 0.4, 0.6]);
  });

  test("a clear stop fades out its neighbor's hue instead of passing through black", () => {
    const [solid, clear] = stops("linear-gradient(rgb(255, 0, 0), transparent)");
    expect(solid.color).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(clear.color).toEqual({ r: 1, g: 0, b: 0, a: 0 });
  });

  test("reads pixel stops, double-position stops and color hints", () => {
    const red = { r: 1, g: 0, b: 0, a: 1 },
      blue = { r: 0, g: 0, b: 1, a: 1 };

    expect(stops("linear-gradient(90deg, rgb(255, 0, 0) 0px, rgb(0, 0, 255) 50px 100px)")).toEqual([
      { position: 0, color: red },
      { position: 0.25, color: blue },
      { position: 0.5, color: blue },
    ]);
    expect(stops("linear-gradient(90deg, rgb(255, 0, 0), 30%, rgb(0, 0, 255))").map((s) => s.position)).toEqual([0, 1]);
  });

  test("a corner keyword aims the gradient so its middle line joins the other two corners", () => {
    const [[a, b, c]] = gradientOf(
      "linear-gradient(to right top, rgb(255, 0, 0), rgb(0, 0, 255))",
      200,
      100,
    )!.gradientTransform;

    const along = (u: number, v: number) => a * u + b * v + c;
    expect(along(0, 1)).toBeCloseTo(0);
    expect(along(1, 0)).toBeCloseTo(1);
    expect(along(0, 0)).toBeCloseTo(0.5);
    expect(along(1, 1)).toBeCloseTo(0.5);
  });

  test("a stop it cannot read, or a layer that is not a linear gradient, leaves the layer out instead of drawing a wrong one", () => {
    expect(
      gradientOf("linear-gradient(90deg, rgb(255, 0, 0) calc(10% + 5px), rgb(0, 0, 255))", 200, 100),
    ).toBeUndefined();
    expect(gradientOf("linear-gradient(90deg, lab(50 20 -30), rgb(0, 0, 255))", 200, 100)).toBeUndefined();
    expect(gradientOf("radial-gradient(red, blue)", 200, 100)).toBeUndefined();
    expect(gradientOf('url("a.png")', 200, 100)).toBeUndefined();
  });
});

describe("shadowOf", () => {
  test("reads a shadow whose color Chromium reports as oklch()", () => {
    expect(shadowOf("oklch(0 0 0 / 0.1) 0px 4px 12px 0px")).toMatchObject({ y: 4, radius: 12, color: { a: 0.1 } });
  });

  test("reads a single outer shadow, and gives nothing for the shadows Figma's effect style cannot hold", () => {
    expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 4px 12px 0px")).toEqual({
      color: { r: 0, g: 0, b: 0, a: 0.1 },
      y: 4,
      radius: 12,
    });
    expect(shadowOf("none")).toBeUndefined();
    expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgba(0, 0, 0, 0.2) 0px 4px 8px 0px")).toBeUndefined();
    expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 1px 2px 0px inset")).toBeUndefined();
  });
});

describe("variableColors", () => {
  const alias = (id: string) => ({ type: "VARIABLE_ALIAS" as const, id });

  const color = (id: string, collection: string, value: VariableValue) => ({
    id,
    variableCollectionId: collection,
    resolvedType: "COLOR" as const,
    valuesByMode: { m: value },
  });

  const red = { r: 1, g: 0, b: 0, a: 1 };

  test("holds the colors of the given collections only, skipping non-colors and dangling aliases", () => {
    const variables = [color("a", "mine", red), color("b", "theirs", { r: 0, g: 0, b: 1, a: 1 })];
    expect([...variableColors(variables, new Set(["mine"]))]).toEqual(["#ff0000"]);

    const skipped = [
      { id: "n", variableCollectionId: "mine", resolvedType: "FLOAT" as const, valuesByMode: { m: 4 } },
      color("a", "mine", alias("gone")),
    ];

    expect(variableColors(skipped, new Set(["mine"])).size).toBe(0);
  });

  test("follows an alias into a collection it was not given", () => {
    const variables = [color("a", "mine", alias("c")), color("c", "base", alias("d")), color("d", "base", red)];
    expect([...variableColors(variables, new Set(["mine"]))]).toEqual(["#ff0000"]);
  });
});
