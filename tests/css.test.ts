import { describe, expect, test } from "bun:test";
import {
  approximations,
  blendModeOf,
  gradientOf,
  hexOf,
  maskOf,
  parseColor,
  shadowsOf,
  svgWithSrgbColors,
} from "../src/core/css";
import type { Style } from "../src/core/types";
import { STYLE } from "./fixture";

describe("parseColor", () => {
  test("reads the forms a browser reports and the hex forms a stylesheet declares, and gives nothing for a value that is not a color", () => {
    expect(parseColor("rgb(255, 0, 0)")).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseColor("RGB(255, 0, 0)")).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseColor("rgba(0, 0, 255, 0.5)")).toEqual({ r: 0, g: 0, b: 1, a: 0.5 });
    expect(parseColor("rgb(0 255 0 / 0.25)")).toEqual({ r: 0, g: 1, b: 0, a: 0.25 });
    expect(parseColor("transparent")).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(hexOf(parseColor("#0B1b2B")!)).toBe("#0b1b2b");
    expect(hexOf(parseColor("#fa0")!)).toBe("#ffaa00");
    expect(parseColor("var(--navy)")).toBeUndefined();
    expect(parseColor("none")).toBeUndefined();
    expect(parseColor("rgb(foo bar baz)")).toBeUndefined();
  });

  // Chromium keeps oklch() and oklab() in computed styles, so Tailwind v4 pages report them. Expected bytes are what Chromium paints.
  test.each([
    ["oklch(0.637 0.237 25.331)", [251, 44, 54]],
    ["oklch(62.3% 0.214 259.815)", [43, 127, 255]],
    ["oklch(0.7 0.1 120deg)", [149, 168, 94]],
    ["oklch(0.9 0.4 150)", [0, 255, 0]],
    ["oklab(0.5 0.1 -0.1)", [129, 69, 154]],
    ["hsl(200 50% 50%)", [64, 149, 191]],
    ["hsl(200 50 50)", [64, 149, 191]],
    ["hsl(-180 100% 50%)", [0, 255, 255]],
    ["hsl(200grad 50% 50%)", [64, 191, 191]],
    ["hsl(10, 80%, 30%)", [138, 36, 14]],
    ["hwb(200 10% 20%)", [26, 145, 204]],
    ["hwb(200 10 20)", [26, 145, 204]],
    // Chromium reports color-mix() results and wide-gamut colors in these spaces.
    ["lab(50 40 30)", [187, 88, 70]],
    ["lab(41.9277 74.5607 -21.0676)", [193, 0, 136]],
    ["lch(60 50 120)", [118, 156, 62]],
    ["color(srgb 0.2 0.4 0.8)", [51, 102, 204]],
    ["color(srgb-linear 0.2 0.5 0.1)", [124, 188, 89]],
    ["color(display-p3 0.275 0.306 0.8)", [68, 78, 212]],
    ["color(DISPLAY-P3 0.6 0.4 0.3)", [162, 99, 71]],
    ["color(a98-rgb 0.3 0.6 0.4)", [0, 154, 99]],
    ["color(prophoto-rgb 0.4 0.5 0.3)", [107, 151, 83]],
    ["color(rec2020 0.5 0.3 0.2)", [163, 83, 61]],
    ["color(xyz-d65 0.3 0.2 0.1)", [206, 84, 81]],
    ["color(xyz-d50 0.3 0.2 0.1)", [198, 86, 96]],
  ])("reads %s as Chromium paints it", (css, bytes) => {
    const c = parseColor(css)!;
    [c.r, c.g, c.b].forEach((v, i) => expect(Math.abs(Math.round(v * 255) - bytes[i])).toBeLessThanOrEqual(1));
  });

  test("reads the alpha of a modern color", () => {
    expect(parseColor("oklch(0.7 0.1 120 / 0.5)")!.a).toBe(0.5);
    expect(parseColor("rgb(0 255 0 / 25%)")!.a).toBe(0.25);
    expect(parseColor("color(srgb 1 0 0 / 0.6)")!.a).toBe(0.6);
    expect(parseColor("lab(50 40 30 / 0.4)")!.a).toBe(0.4);
  });
});

describe("gradientOf", () => {
  test("places stops at calc() positions that mix percentages and pixels", () => {
    const fade = gradientOf(
      "linear-gradient(rgb(0, 0, 0) calc(100% - 72px), rgba(0, 0, 0, 0.25) calc(100% - 36px), rgba(0, 0, 0, 0))",
      100,
      360,
    );

    expect(
      fade?.gradientStops.map((s) => [Math.round(s.position * 100) / 100, Math.round(s.color.a * 100) / 100]),
    ).toEqual([
      [0.8, 1],
      [0.9, 0.25],
      [1, 0],
    ]);
  });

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

  test("reads pixel and double-position stops, leaving Figma to hold the end colors", () => {
    expect(stops("linear-gradient(90deg, rgb(255, 0, 0) 0px, rgb(0, 0, 255) 50px 100px)")).toEqual([
      { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
      { position: 0.25, color: { r: 0, g: 0, b: 1, a: 1 } },
    ]);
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

  /** The 8-bit color Figma paints over white at `x` of 360 px along a gradient that runs left to right. */
  const paintedAt = (css: string, x: number) => {
    const all = gradientOf(css, 360, 10)!.gradientStops;
    const p = (x + 0.5) / 360;

    const i = Math.min(
      Math.max(
        1,
        all.findIndex((s) => s.position >= p),
      ),
      all.length - 1,
    );

    const [lo, hi] = [all[i - 1], all[i]];
    const t = Math.min(1, Math.max(0, (p - lo.position) / (hi.position - lo.position || 1)));
    const mix = (k: "r" | "g" | "b" | "a") => lo.color[k] + (hi.color[k] - lo.color[k]) * t;

    return (["r", "g", "b"] as const).map((k) => Math.round((mix(k) * mix("a") + 1 - mix("a")) * 255));
  };

  // Expected bytes are what Chromium paints at that pixel. `scripts/gradients.ts` checks every pixel of many more gradients.
  test.each([
    ["linear-gradient(to right in oklab, rgb(255, 0, 0), rgb(0, 0, 255))", 126, [175, 80, 132]],
    ["linear-gradient(to right in oklch longer hue, rgb(255, 0, 0), rgb(0, 0, 255))", 126, [129, 126, 0]],
    ["linear-gradient(to right in oklch longer hue, rgb(255, 0, 0), rgb(0, 0, 255))", 234, [0, 146, 117]],
    ["linear-gradient(to right in srgb-linear, rgb(255, 0, 0), rgb(0, 0, 255))", 180, [187, 0, 188]],
    ["linear-gradient(to right in srgb-linear, rgb(255, 0, 0), rgb(0, 0, 255))", 1, [255, 0, 14]],
    ["linear-gradient(to right in lch, rgb(255, 255, 0), rgb(0, 0, 255))", 126, [255, 102, 43]],
    // Stops in a modern color space blend in oklab when the gradient names no space.
    ["linear-gradient(to right, oklch(0.6 0.2 260), oklch(0.8 0.15 150))", 126, [57, 160, 214]],
    // A missing (`none`) hue carries forward from the other stop.
    ["linear-gradient(to right in oklch, oklch(0.6 0.2 none), oklch(0.8 0.2 150))", 126, [0, 181, 75]],
    // Alpha blends premultiplied, so a fading stop does not tint its neighbor.
    ["linear-gradient(to right, rgba(255, 0, 0, 0.8), rgba(0, 0, 255, 0.2))", 180, [230, 128, 153]],
    ["linear-gradient(to right, rgb(255, 0, 0), 20%, rgb(0, 0, 255))", 72, [127, 0, 128]],
    ["linear-gradient(to right, rgb(255, 0, 0), 20%, rgb(0, 0, 255))", 18, [194, 0, 61]],
    ["linear-gradient(to right, rgb(255, 0, 0) -50%, rgb(0, 0, 255) 150%)", 18, [185, 0, 70]],
    ["repeating-linear-gradient(to right, rgb(255, 0, 0) 0px 10px, rgb(0, 0, 255) 10px 20px)", 234, [0, 0, 255]],
    ["repeating-linear-gradient(to right, rgb(255, 0, 0) 0px 10px, rgb(0, 0, 255) 10px 20px)", 126, [255, 0, 0]],
  ])("paints %s at x=%d as Chromium does", (css, x, bytes) => {
    paintedAt(css, x).forEach((v, i) => expect(Math.abs(v - bytes[i])).toBeLessThanOrEqual(1));
  });

  test("keeps hard-stop positions strictly increasing so Figma's float32 gradient sort never swaps them", () => {
    const g = gradientOf("repeating-linear-gradient(45deg, rgb(255, 0, 0), rgb(0, 0, 255) 30px)", 420, 56)!;
    expect(g.gradientStops.length).toBeGreaterThan(16);

    for (let i = 1; i < g.gradientStops.length; i++)
      expect(g.gradientStops[i].position - g.gradientStops[i - 1].position).toBeGreaterThanOrEqual(1e-6);
  });

  test("places a gradient inside its background-size and background-position sub-rectangle", () => {
    const leftEdge = gradientOf(
      "linear-gradient(to left, rgba(0, 0, 0, 0) 0%, rgb(0, 0, 0) 100%)",
      1200,
      900,
      "5% 100%",
      "0% 0%",
    )!;

    const rightEdge = gradientOf(
      "linear-gradient(to right, rgba(0, 0, 0, 0) 0%, rgb(0, 0, 0) 100%)",
      1200,
      900,
      "5% 100%",
      "100% 0%",
    )!;

    const along = (g: typeof leftEdge, u: number, v: number) =>
      g.gradientTransform[0][0] * u + g.gradientTransform[0][1] * v + g.gradientTransform[0][2];

    expect(along(leftEdge, 0, 0.5)).toBeCloseTo(1);
    expect(along(leftEdge, 0.05, 0.5)).toBeCloseTo(0);
    expect(along(leftEdge, 0.5, 0.5)).toBeLessThan(0);

    expect(along(rightEdge, 0.5, 0.5)).toBeLessThan(0);
    expect(along(rightEdge, 0.95, 0.5)).toBeCloseTo(0);
    expect(along(rightEdge, 1, 0.5)).toBeCloseTo(1);
  });

  test("a repeating radial gradient keeps repeating out to the box's farthest corner", () => {
    const g = gradientOf("repeating-radial-gradient(closest-side, rgb(255, 0, 0), rgb(0, 0, 255) 50%)", 200, 100)!;
    // The ending ellipse has radii of 100 and 50 px, so a corner sits √2 of a radius out: 0.83 of the way into its repeat.
    const corner = g.gradientStops.at(-1)!;
    expect(corner.position).toBe(1);
    expect(corner.color.b).toBeCloseTo((Math.SQRT2 - 1) / 0.5, 2);
  });

  test("reads stops whose colors Chromium reports as color() or lab()", () => {
    expect(
      stops("linear-gradient(to left bottom, color(display-p3 0.275 0.306 0.8) 0%, lab(50 40 30) 100%)").length,
    ).toBeGreaterThanOrEqual(2);
  });

  test("a stop it cannot read, or a gradient Figma cannot draw, leaves the layer out instead of drawing a wrong one", () => {
    expect(
      gradientOf("linear-gradient(90deg, rgb(255, 0, 0) calc(10% * 2), rgb(0, 0, 255))", 200, 100),
    ).toBeUndefined();
    expect(gradientOf("linear-gradient(90deg, currentcolor, rgb(0, 0, 255))", 200, 100)).toBeUndefined();
    expect(gradientOf("linear-gradient(in hsv, rgb(255, 0, 0), rgb(0, 0, 255))", 200, 100)).toBeUndefined();
    expect(gradientOf("linear-gradient(in oklch)", 200, 100)).toBeUndefined();
    expect(gradientOf("radial-gradient(in oklch)", 200, 100)).toBeUndefined();
    expect(gradientOf("conic-gradient(in oklch)", 200, 100)).toBeUndefined();
    expect(gradientOf("linear-gradient(to right, rgb(255, 0, 0) .px, rgb(0, 0, 255))", 200, 100)).toBeUndefined();
    expect(gradientOf("repeating-linear-gradient(rgb(255, 0, 0) 10px, rgb(0, 0, 255) 10px)", 200, 100)).toBeUndefined();
    expect(
      gradientOf("repeating-linear-gradient(rgb(255, 0, 0) 0px, rgb(0, 0, 255) 0.01px)", 2000, 100),
    ).toBeUndefined();
    expect(
      gradientOf(
        "repeating-linear-gradient(to right in oklch longer hue, rgb(255, 0, 0) 0px, rgb(0, 0, 255) 2px)",
        1000,
        100,
      ),
    ).toBeUndefined();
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
  expect(notes({ bgImage: "repeating-linear-gradient(rgb(0, 0, 0), rgb(1, 1, 1) 4px)" })).toEqual([]);
  expect(notes({ bgImage: "repeating-linear-gradient(rgb(0, 0, 0) 4px, rgb(1, 1, 1) 4px)" })).toHaveLength(1);
});

describe("hex alpha parsing", () => {
  test("parses CSS Color 4 #rgba and #rrggbbaa hex colors", () => {
    expect(parseColor("#ff000080")).toMatchObject({ r: 1, g: 0, b: 0 });
    expect(parseColor("#ff000080")?.a).toBeCloseTo(128 / 255, 5);
    expect(parseColor("#f008")?.a).toBeCloseTo(0x88 / 255, 5);
    expect(parseColor("#12345")).toBeUndefined();
  });
});

test("svgWithSrgbColors converts CSS Color 4 SVG attributes to sRGB while leaving sRGB and references alone", () => {
  const input =
    '<svg><path fill="lab(50 40 30)" stroke="color(display-p3 0.275 0.306 0.8)"/><stop stop-color="oklch(0.623 0.214 259.815 / 0.5)"/><rect fill="url(#g)" stroke="none"/></svg>';

  const out = svgWithSrgbColors(input);
  expect(out).toContain('fill="#bb5846"');
  expect(out).toContain('stroke="#444ed4"');
  expect(out).toContain('stop-color="rgba(43, 127, 255, 0.5)"');
  expect(out).toContain('fill="url(#g)" stroke="none"');
});

describe("maskOf", () => {
  const SOLID = "linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))";
  const FADE = "linear-gradient(rgb(0, 0, 0), rgba(0, 0, 0, 0))";

  const FADE_MASK: NonNullable<Style["mask"]> = {
    image: FADE,
    size: "auto",
    pos: "0% 0%",
    repeat: "repeat",
    clip: "border-box",
    origin: "border-box",
    composite: "add",
    mode: "match-source",
    images: [],
  };

  const masked = (mask: Partial<NonNullable<Style["mask"]>>, style: Partial<Style> = {}) =>
    maskOf(
      {
        ...STYLE,
        ...style,
        mask: { ...FADE_MASK, ...mask },
      },
      200,
      100,
    );

  const layersOf = (mask: ReturnType<typeof maskOf>) => (mask && "layers" in mask ? mask.layers : []);

  test("inset clip paths expose a banner and retain asymmetric rounded corners", () => {
    const clipPath = "inset(64px 5% 0px round 12px 12px 0px 0px)";
    expect(layersOf(maskOf({ ...STYLE, clipPath }, 200, 500))).toMatchObject([
      { box: [10, 64, 180, 436], radius: [12, 12, 0, 0], opaque: true },
    ]);
    expect(layersOf(maskOf({ ...STYLE, clipPath: "inset(10% 20%)" }, 200, 100))[0].box).toEqual([40, 10, 120, 80]);
    expect(maskOf({ ...STYLE, clipPath: "inset(20px round 20px / 30px)" }, 200, 100)).toHaveProperty("problem");
  });

  test("a fade is one translucent layer over the border box", () => {
    const [fade] = layersOf(masked({}));
    expect(fade).toMatchObject({ box: [0, 0, 200, 100], opaque: false, composite: "add" });
    expect("gradient" in fade.paint && fade.paint.gradient.gradientStops.map((s) => s.color.a)).toEqual([1, 0]);
  });

  test("a gradient that tiles is left out, and one sized tile without repeat is drawn", () => {
    expect(masked({ size: "8px 8px" })).toEqual({ problem: expect.stringMatching(/repeats in 8px 8px tiles/) });
    expect(layersOf(masked({ size: "8px 8px", repeat: "no-repeat" }))).toHaveLength(1);
  });

  test("the gradient-border trick is an opaque border box with its content box excluded, insetting rounded corners", () => {
    const ring = masked(
      {
        image: `${SOLID}, ${SOLID}`,
        clip: "content-box, border-box",
        origin: "content-box, border-box",
        composite: "exclude, exclude",
      },
      { pad: [1, 2, 1, 2], radius: [18, 18, 18, 18] },
    );

    expect(layersOf(ring).map((l) => [l.box, l.radius, l.opaque, l.composite])).toEqual([
      [[0, 0, 200, 100], [18, 18, 18, 18], true, "exclude"],
      [[2, 1, 196, 98], [16.5, 16.5, 16.5, 16.5], true, "exclude"],
    ]);
  });

  test("layers list bottom first and keep the composite that joins each to the ones below", () => {
    const both = masked({
      image: `${FADE}, linear-gradient(90deg, rgb(0, 0, 0), rgba(0, 0, 0, 0))`,
      composite: "intersect, add",
    });

    expect(layersOf(both).map((l) => l.composite)).toEqual(["add", "intersect"]);
    expect(masked({ image: "none" })).toBeUndefined();
  });

  test("an image layer takes its asset, placed by mask-size and mask-position", () => {
    const logo = masked({ image: 'url("https://x.test/logo.svg")', size: "contain", pos: "50% 50%", images: ["logo"] });
    expect(layersOf(logo)[0].paint).toEqual({ image: "logo", size: "contain", pos: "50% 50%" });
  });

  test("says why when Figma cannot draw a mask or border-image", () => {
    expect(masked({ image: 'url("#cutout")', images: [""] })).toMatchObject({
      problem: expect.stringContaining("SVG <mask>"),
    });
    expect(masked({ image: `${FADE}, ${FADE}`, composite: "exclude, add" })).toMatchObject({
      problem: expect.stringContaining("translucent"),
    });
    expect(maskOf(STYLE, 10, 10)).toBeUndefined();
    expect(
      approximations({
        box: [0, 0, 10, 10],
        style: { ...STYLE, mask: { ...FADE_MASK, image: 'url("#cutout")', images: [""] } },
      }),
    ).toEqual([expect.stringMatching(/^mask: url\("#cutout"\) \(dropped, since .*SVG <mask>/)]);
    expect(
      approximations({
        box: [0, 0, 10, 10],
        style: { ...STYLE, borderImage: "linear-gradient(rgb(255, 0, 0), rgb(0, 0, 255))" },
      }),
    ).toEqual([]);
    expect(
      approximations({
        box: [0, 0, 10, 10],
        style: { ...STYLE, borderImage: 'url("frame.png")' },
      }),
    ).toEqual(['border-image: url("frame.png") (border color kept)']);
  });
});
