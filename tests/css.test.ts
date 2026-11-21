import { describe, expect, test } from "bun:test";
import { colorTokens, gradientOf, hexOf, parseColor, shadowOf, splitTop } from "../src/css";

describe("parseColor", () => {
  test("reads the forms a browser reports", () => {
    expect(parseColor("rgb(255, 0, 0)")).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseColor("rgba(0, 0, 255, 0.5)")).toEqual({ r: 0, g: 0, b: 1, a: 0.5 });
    expect(parseColor("rgb(0 255 0 / 0.25)")).toEqual({ r: 0, g: 1, b: 0, a: 0.25 });
    expect(parseColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });

  test("reads the hex forms a stylesheet declares", () => {
    expect(hexOf(parseColor("#0B1b2B")!)).toBe("#0b1b2b");
    expect(hexOf(parseColor("#fa0")!)).toBe("#ffaa00");
  });

  test("gives nothing for a value that is not a color", () => {
    expect(parseColor("var(--navy)")).toBeUndefined();
    expect(parseColor("none")).toBeUndefined();
  });
});

test("splitTop keeps the commas inside functions", () => {
  expect(splitTop("linear-gradient(90deg, rgb(1, 2, 3), red), url(a.png)")).toEqual(["linear-gradient(90deg, rgb(1, 2, 3), red)", "url(a.png)"]);
});

describe("gradientOf", () => {
  const stops = (css: string) => gradientOf(css, 200, 100)!.gradientStops;

  test("runs left to right at 90deg and top to bottom by default", () => {
    const matrix = (css: string) => gradientOf(css, 200, 100)!.gradientTransform.flat();
    matrix("linear-gradient(90deg, rgb(255, 0, 0), rgb(0, 0, 255))").forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0, 0, 1, 0][i]));
    matrix("linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255))").forEach((v, i) => expect(v).toBeCloseTo([0, 1, 0, -1, 0, 1][i]));
  });

  test("a direction keyword is the same as its angle", () => {
    const css = (direction: string) => gradientOf(`linear-gradient(${direction}, rgb(255, 0, 0), rgb(0, 0, 255))`, 200, 100)!.gradientTransform;
    expect(css("to right")).toEqual(css("90deg"));
  });

  test("spreads stops that have no position evenly between the ones that do", () => {
    expect(stops("linear-gradient(rgb(255, 0, 0), rgb(0, 255, 0), rgb(0, 0, 255))").map((s) => s.position)).toEqual([0, 0.5, 1]);
    expect(stops("linear-gradient(rgb(255, 0, 0) 20%, rgb(0, 255, 0), rgb(0, 0, 255) 60%)").map((s) => s.position)).toEqual([0.2, 0.4, 0.6]);
  });

  test("a clear stop fades out its neighbor's hue instead of passing through black", () => {
    const [solid, clear] = stops("linear-gradient(rgb(255, 0, 0), transparent)");
    expect(solid.color).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(clear.color).toEqual({ r: 1, g: 0, b: 0, a: 0 });
  });

  test("reads pixel stops, double-position stops and color hints", () => {
    const red = { r: 1, g: 0, b: 0, a: 1 }, blue = { r: 0, g: 0, b: 1, a: 1 };
    expect(stops("linear-gradient(90deg, rgb(255, 0, 0) 0px, rgb(0, 0, 255) 50px 100px)")).toEqual([
      { position: 0, color: red }, { position: 0.25, color: blue }, { position: 0.5, color: blue },
    ]);
    expect(stops("linear-gradient(90deg, rgb(255, 0, 0), 30%, rgb(0, 0, 255))").map((s) => s.position)).toEqual([0, 1]);
  });

  test("a corner keyword aims the gradient so its middle line joins the other two corners", () => {
    const [[a, b, c]] = gradientOf("linear-gradient(to right top, rgb(255, 0, 0), rgb(0, 0, 255))", 200, 100)!.gradientTransform;
    const along = (u: number, v: number) => a * u + b * v + c;
    expect(along(0, 1)).toBeCloseTo(0);
    expect(along(1, 0)).toBeCloseTo(1);
    expect(along(0, 0)).toBeCloseTo(0.5);
    expect(along(1, 1)).toBeCloseTo(0.5);
  });

  test("a stop it cannot read leaves the layer out instead of drawing a wrong one", () => {
    expect(gradientOf("linear-gradient(90deg, rgb(255, 0, 0) calc(10% + 5px), rgb(0, 0, 255))", 200, 100)).toBeUndefined();
    expect(gradientOf("linear-gradient(90deg, oklch(0.7 0.1 200), rgb(0, 0, 255))", 200, 100)).toBeUndefined();
  });

  test("gives nothing for a layer that is not a linear gradient", () => {
    expect(gradientOf("radial-gradient(red, blue)", 200, 100)).toBeUndefined();
    expect(gradientOf('url("a.png")', 200, 100)).toBeUndefined();
  });
});

describe("shadowOf", () => {
  test("reads a single outer shadow", () => {
    expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 4px 12px 0px")).toEqual({ color: { r: 0, g: 0, b: 0, a: 0.1 }, y: 4, radius: 12 });
  });

  test("gives nothing for the shadows Figma's effect style cannot hold", () => {
    expect(shadowOf("none")).toBeUndefined();
    expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgba(0, 0, 0, 0.2) 0px 4px 8px 0px")).toBeUndefined();
    expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 1px 2px 0px inset")).toBeUndefined();
  });
});

describe("colorTokens", () => {
  const alias = (id: string) => ({ type: "VARIABLE_ALIAS" as const, id });
  const color = (id: string, collection: string, value: VariableValue) => ({ id, variableCollectionId: collection, resolvedType: "COLOR" as const, valuesByMode: { m: value } });
  const red = { r: 1, g: 0, b: 0, a: 1 };

  test("holds the colors of the given collections only", () => {
    const variables = [color("a", "mine", red), color("b", "theirs", { r: 0, g: 0, b: 1, a: 1 })];
    expect([...colorTokens(variables, new Set(["mine"]))]).toEqual(["#ff0000"]);
  });

  test("follows an alias into a collection it was not given", () => {
    const variables = [color("a", "mine", alias("c")), color("c", "base", alias("d")), color("d", "base", red)];
    expect([...colorTokens(variables, new Set(["mine"]))]).toEqual(["#ff0000"]);
  });

  test("skips variables that are not colors and aliases to variables it cannot find", () => {
    const variables = [{ id: "n", variableCollectionId: "mine", resolvedType: "FLOAT" as const, valuesByMode: { m: 4 } }, color("a", "mine", alias("gone"))];
    expect(colorTokens(variables, new Set(["mine"])).size).toBe(0);
  });
});
