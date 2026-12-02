import { describe, expect, test } from "bun:test";
import { approximations, blendModeOf, gradientOf, hexOf, parseColor, shadowOf, shadowsOf } from "../src/core/css";
import { STYLE } from "./fixture";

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
    ["hsl(200grad 50% 50%)", [64, 191, 191]],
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

  test("a stop it cannot read, or a gradient Figma cannot draw, leaves the layer out instead of drawing a wrong one", () => {
    expect(
      gradientOf("linear-gradient(90deg, rgb(255, 0, 0) calc(10% + 5px), rgb(0, 0, 255))", 200, 100),
    ).toBeUndefined();
    expect(gradientOf("linear-gradient(90deg, lab(50 20 -30), rgb(0, 0, 255))", 200, 100)).toBeUndefined();
    expect(gradientOf("repeating-linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255) 10px)", 200, 100)).toBeUndefined();
    expect(gradientOf("radial-gradient(squircle, rgb(255, 0, 0), rgb(0, 0, 255))", 200, 100)).toBeUndefined();
    expect(gradientOf('url("a.png")', 200, 100)).toBeUndefined();
    expect(gradientOf("linear-gradient(90deg, rgb(255, 0, 0), rgb(0, 0, 255))", 0, 0)).toBeUndefined();
  });
});

/** Where a point of the box, in 0–1 box coordinates, lands in Figma's gradient space. */
const toGradient = (t: number[][], u: number, v: number) => [0, 1].map((r) => t[r][0] * u + t[r][1] * v + t[r][2]);

describe("radial and conic gradients", () => {
  test("a radial gradient centers where `at` says, and its farthest corner, the default size, sits on the ending ellipse", () => {
    const circle = gradientOf("radial-gradient(circle at 50% 0%, rgb(255, 0, 0), rgb(0, 0, 255))", 200, 100)!;
    expect(circle.type).toBe("GRADIENT_RADIAL");
    toGradient(circle.gradientTransform, 0.5, 0).forEach((v) => expect(v).toBeCloseTo(0.5));
    // The circle reaches the bottom corners, 100px across and 100px down from the top center.
    const [gx, gy] = toGradient(circle.gradientTransform, 1, 1);
    expect(Math.hypot(gx - 0.5, gy - 0.5)).toBeCloseTo(0.5);

    const ellipse = gradientOf("radial-gradient(rgb(255, 0, 0), rgb(0, 0, 255) 50%)", 200, 100)!;
    const [ex, ey] = toGradient(ellipse.gradientTransform, 1, 1);
    expect(Math.hypot(ex - 0.5, ey - 0.5)).toBeCloseTo(0.5);
    expect(ellipse.gradientStops.map((s) => s.position)).toEqual([0, 0.5]);
  });

  test("a closest-side ellipse touches the nearest edges", () => {
    const g = gradientOf("radial-gradient(ellipse closest-side, rgb(255, 0, 0), rgb(0, 0, 255))", 200, 100)!;
    toGradient(g.gradientTransform, 1, 0.5).forEach((v, i) => expect(v).toBeCloseTo([1, 0.5][i]));
    toGradient(g.gradientTransform, 0.5, 1).forEach((v, i) => expect(v).toBeCloseTo([0.5, 1][i]));
  });

  test("a conic gradient starts at 12 o'clock, or where `from` turns it, and turns clockwise, its stops placed by angle", () => {
    const g = gradientOf("conic-gradient(rgb(255, 0, 0) 0deg, rgb(0, 0, 255) 90deg, rgb(255, 0, 0) 1turn)", 100, 100)!;
    expect(g.type).toBe("GRADIENT_ANGULAR");
    expect(g.gradientStops.map((s) => s.position)).toEqual([0, 0.25, 1]);
    // Figma's angle 0 points right of the center, and a quarter turn points down.
    toGradient(g.gradientTransform, 0.5, 0).forEach((v, i) => expect(v).toBeCloseTo([1, 0.5][i]));
    toGradient(g.gradientTransform, 1, 0.5).forEach((v, i) => expect(v).toBeCloseTo([0.5, 1][i]));

    const turned = gradientOf("conic-gradient(from 90deg, rgb(255, 0, 0), rgb(0, 0, 255))", 100, 100)!;
    toGradient(turned.gradientTransform, 1, 0.5).forEach((v, i) => expect(v).toBeCloseTo([1, 0.5][i]));
  });
});

describe("shadowsOf", () => {
  test("reads every layer, outer and inset, with its spread, in CSS order", () => {
    expect(
      shadowsOf(
        "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgba(0, 0, 0, 0.2) 2px 4px 8px -2px inset, inset 0px 0px 0px 1px #ffffff",
      ),
    ).toEqual([
      { type: "DROP_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.1 }, x: 0, y: 1, radius: 2, spread: 0 },
      { type: "INNER_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.2 }, x: 2, y: 4, radius: 8, spread: -2 },
      { type: "INNER_SHADOW", color: { r: 1, g: 1, b: 1, a: 1 }, x: 0, y: 0, radius: 0, spread: 1 },
    ]);
  });

  test("reads oklch colors, and gives no layer at all when any layer cannot be read", () => {
    expect(shadowsOf("oklch(0 0 0 / 0.1) 0px 4px 12px 0px")).toMatchObject([{ y: 4, radius: 12, color: { a: 0.1 } }]);
    expect(shadowsOf("none")).toEqual([]);
    expect(shadowsOf("rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, var(--ring) 0px 0px 0px 2px")).toEqual([]);
  });
});

test("blend modes map to Figma's, and normal or unknown ones to nothing", () => {
  expect(blendModeOf("multiply")).toBe("MULTIPLY");
  expect(blendModeOf("color-dodge")).toBe("COLOR_DODGE");
  expect(blendModeOf("normal")).toBeUndefined();
  expect(blendModeOf(undefined)).toBeUndefined();
});

test("approximations name the CSS Figma drops, and keep quiet about what it draws", () => {
  const notes = (style: Partial<typeof STYLE>) =>
    approximations({ box: [0, 0, 100, 100], style: { ...STYLE, ...style } });

  expect(notes({ filter: "blur(4px)", shadow: "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px" })).toEqual([]);
  expect(notes({ filter: "blur(4px) grayscale(1)" })).toEqual(["filter: grayscale(1) (dropped; blur() kept)"]);
  expect(notes({ mixBlendMode: "plus-darker-ish" })).toEqual(["mix-blend-mode: plus-darker-ish (dropped)"]);
  expect(notes({ transform: "matrix(2, 0, 0, 2, 0, 0)" })).toHaveLength(1);
  expect(notes({ transform: "matrix(0.866025, 0.5, -0.5, 0.866025, 0, 0)" })).toEqual([]);
  expect(notes({ bgImage: "repeating-linear-gradient(rgb(0, 0, 0), rgb(1, 1, 1) 4px)" })).toHaveLength(1);
});

describe("shadowOf", () => {
  test("reads a shadow whose color Chromium reports as oklch()", () => {
    expect(shadowOf("oklch(0 0 0 / 0.1) 0px 4px 12px 0px")).toMatchObject({ y: 4, radius: 12, color: { a: 0.1 } });
  });

  test("reads a single outer shadow, and gives nothing for several layers or an inset one", () => {
    expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 4px 12px 0px")).toEqual({
      color: { r: 0, g: 0, b: 0, a: 0.1 },
      y: 4,
      radius: 12,
    });
    expect(shadowOf("none")).toBeUndefined();
    expect(shadowOf("#1234 0px 4px 12px 0px")).toBeUndefined();
    expect(shadowOf("#12345 0px 4px 12px 0px")).toBeUndefined();
    expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgba(0, 0, 0, 0.2) 0px 4px 8px 0px")).toBeUndefined();
    expect(shadowOf("rgba(0, 0, 0, 0.1) 0px 1px 2px 0px inset")).toBeUndefined();
  });
});
