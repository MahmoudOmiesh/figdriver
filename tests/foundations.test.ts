import { describe, expect, test } from "bun:test";
import {
  colorModesOf,
  colorTokens,
  filled,
  fontMatcher,
  fontStyle,
  foundationsOf,
  isSimpleIcon,
  svgColor,
} from "../src/core/foundations";
import type { El, SvgEl } from "../src/core/snapshot";
import type { ImportSpec } from "../src/core/spec";
import { block, icon, page, words } from "./fixture";

const derive = (
  root: El,
  spec: Partial<ImportSpec> = {},
  tokens: Record<string, string> = {},
  familyIn = (family: string): string | undefined => family,
) =>
  foundationsOf(
    { name: "Test", snapshot: page(root, tokens), images: {}, sections: [], components: [], ...spec },
    root,
    fontStyle,
    familyIn,
  );

test("an icon never takes a name figdriver 1.0 gave another icon of the page, so a rerun cannot swap them", () => {
  const lucide = (path: string, name: string): SvgEl => ({ ...icon(path), cls: ["lucide", `lucide-${name}`] });

  const root = block("body", [
    block("div.flex", [icon("M1 1")]),
    block("div", [icon("M2 2")]),
    block("div.toolbar", [lucide("M3 3", "x"), icon("M4 4")]),
  ]);

  // 1.0 named these Flex, Icon, Toolbar and Toolbar 2.
  expect([...derive(root).iconNames.values()]).toEqual(["Icon 2", "Icon", "X", "Toolbar 2"]);
});

const svg = (markup: string, px = 24): SvgEl => ({ ...icon("M0 0"), box: [0, 0, px, px], svg: markup });

describe("colorTokens", () => {
  const { colors, colorAliases, tokenFor } = colorTokens({
    navy: "#0b1b2b",
    foreground: "var(--navy)",
    background: "#ffffff",
    "primary-foreground": "#ffffff",
    border: "#e2e6ea",
    input: "#e2e6ea",
    veil: "rgba(0, 0, 0, 0.4)",
  });

  test("a token declared as var() aliases its target, which moves under palette/, and a translucent token gets no variable", () => {
    expect(colors["palette/navy"]).toBe("#0b1b2b");
    expect(colors.foreground).toBe("#0b1b2b");
    expect(colorAliases).toEqual({ foreground: "palette/navy" });
    expect(colors).not.toHaveProperty("navy");
    expect(colors).not.toHaveProperty("veil");
  });

  test("tokens that share a color are told apart by where the paint goes, and a semantic alias wins over its palette entry", () => {
    expect(tokenFor("#ffffff", "text")).toBe("primary-foreground");
    expect(tokenFor("#ffffff", "fill")).toBe("background");
    expect(tokenFor("#e2e6ea", "stroke")).toBe("border");
    expect(tokenFor("#e2e6ea", "fill")).toBe("input");
    expect(tokenFor("#0b1b2b", "text")).toBe("foreground");
  });
});

describe("colorTokens with the token a paint was set with", () => {
  const { tokenFor, guessedAmong } = colorTokens({
    text: "#0f172a",
    footer: "#0f172a",
    primary: "#4f46e5",
    accent: "var(--primary)",
    bg: "#ffffff",
  });

  test("binds each paint to the token the page used, though another token holds the same color", () => {
    expect(tokenFor("#0f172a", "fill", "footer")).toBe("footer");
    expect(tokenFor("#0f172a", "fill", "text")).toBe("text");
    expect(tokenFor("#4f46e5", "fill", "primary")).toBe("palette/primary");
    expect(tokenFor("#4f46e5", "fill", "accent")).toBe("accent");
  });

  test("falls back to the value, as a guess it reports, when the token the page used does not hold the color, and no guess when it does or the color has only one", () => {
    expect(tokenFor("#0f172a", "fill", "bg")).toBe("text");
    expect(guessedAmong("#0f172a", "bg")).toEqual(["text", "footer"]);
    expect(guessedAmong("#0f172a")).toEqual(["text", "footer"]);
    expect(guessedAmong("#0f172a", "footer")).toEqual([]);
    expect(guessedAmong("#ffffff")).toEqual([]);
  });
});

describe("text styles", () => {
  test("are named by role, size and weight, one per distinct type setting, taking the role most of their runs play", () => {
    const root = block("main", [
      words("h1", "Title", { size: 32, lineHeight: 40, weight: 700 }),
      words("p", "One"),
      words("p", "Two, in another color", { color: "rgb(255, 0, 0)" }),
    ]);

    expect(Object.keys(derive(root).theme.textStyles)).toEqual(["Heading/32 Bold", "Body/16 Regular"]);
    const mostlyBody = block("main", [words("a", "Link"), words("p", "One"), words("p", "Two")]);
    expect(Object.keys(derive(mostlyBody).theme.textStyles)).toEqual(["Body/16 Regular"]);
  });

  test("carry tracking as a percentage of the size, and uppercase as a case", () => {
    const root = block("main", [words("span", "NEW", { size: 10, letterSpacing: 1, upper: true })]);
    expect(derive(root).theme.textStyles).toEqual({
      "Eyebrow/10 Regular": { size: 10, line: 24, style: "Regular", tracking: 10, case: "UPPER" },
    });
  });

  test("two settings that would share a name stay two styles", () => {
    const root = block("main", [words("p", "Tight", { lineHeight: 20 }), words("p", "Loose", { lineHeight: 28 })]);
    expect(Object.keys(derive(root).theme.textStyles)).toEqual(["Body/16 Regular", "Body/16 Regular 2"]);
  });
});

describe("icons", () => {
  test("take the name the spec gives a fragment of their markup", () => {
    const root = block("nav", [icon("M5 12h14"), icon("m9 18 6-6-6-6")]);
    expect(Object.keys(derive(root, { icons: { "M5 12h14": "Arrow Right" } }).theme.icons)).toContain("Arrow Right");
  });

  test("are otherwise named after the element that holds them, distinct in one place, and named with no class above them", () => {
    const root = block("div.card", [block("span.card__badge", [icon("M1 1h2")])]);
    expect(Object.keys(derive(root).theme.icons)).toEqual(["Badge"]);
    expect(Object.keys(derive(block("nav.toolbar", [icon("M5 12h14"), icon("M1 1h2")])).theme.icons)).toEqual([
      "Toolbar",
      "Toolbar 2",
    ]);
    expect(Object.keys(derive(block("nav", [icon("M5 12h14")])).theme.icons)).toEqual(["Icon"]);
  });

  test("are named by the class that extends their library's class, whatever the library, leaving out size classes", () => {
    const classed = (path: string, ...cls: string[]) => ({ ...icon(path), cls });

    const root = block("nav.toolbar", [
      classed("M1 1h2", "lucide", "lucide-arrow-right-icon", "lucide-arrow-right", "size-4"),
      classed("M2 2h2", "tabler-icon", "tabler-icon-copy"),
      classed("M3 3h2", "bi", "bi-x"),
      classed("M4 4h2", "icon", "icon-sm"),
    ]);

    expect(Object.keys(derive(root).theme.icons)).toEqual(["Arrow Right", "Copy", "X", "Toolbar 4"]);
    expect(Object.keys(derive(root, { icons: { "M2 2h2": "Duplicate" } }).theme.icons)).toContain("Duplicate");
  });

  test("never take a utility class of what holds them for a name", () => {
    expect(Object.keys(derive(block("div.flex.items-center", [icon("M1 1h2")])).theme.icons)).toEqual(["Icon"]);
  });

  test("one drawing at two sizes or colors is one icon", () => {
    const root = block("nav", [icon("M5 12h14", "rgb(0, 0, 0)", 24), icon("M5 12h14", "rgb(255, 0, 0)", 16)]);
    expect(Object.keys(derive(root).theme.icons)).toHaveLength(1);
  });

  test("default to the token most of them are drawn in, or to their own color on a page with no color tokens", () => {
    const root = block("nav", [
      icon("M5 12h14", "rgb(11, 27, 43)"),
      icon("M1 1h2", "rgb(11, 27, 43)"),
      icon("M2 2h2", "rgb(255, 255, 255)"),
    ]);

    expect(derive(root, {}, { foreground: "#0b1b2b", "primary-foreground": "#ffffff" }).theme.iconColor).toEqual({
      token: "foreground",
    });
    expect(derive(block("nav", [icon("M5 12h14", "rgb(255, 0, 0)")])).theme.iconColor).toEqual({ r: 1, g: 0, b: 0 });
  });
});

test("shadows become elevations numbered from the tightest blur, colored by token when one matches", () => {
  const soft = "rgba(0, 0, 0, 0.1) 0px 8px 24px 0px",
    tight = "rgba(11, 27, 43, 0.2) 0px 1px 2px 0px";

  const root = block("main", [
    block("div.a", [], { shadow: soft }),
    block("div.b", [], { shadow: tight }),
    block("div.c", [], { shadow: soft }),
  ]);

  const { elevations } = derive(root, {}, { foreground: "#0b1b2b" }).theme;
  expect(elevations[tight]).toEqual({
    name: "Elevation/1",
    shadows: [{ type: "DROP_SHADOW", color: { token: "foreground" }, alpha: 0.2, x: 0, y: 1, radius: 2, spread: 0 }],
  });
  expect(elevations[soft]).toMatchObject({
    name: "Elevation/2",
    shadows: [{ color: { r: 0, g: 0, b: 0 }, alpha: 0.1 }],
  });
  expect(Object.keys(elevations)).toHaveLength(2);
});

test("a shadow of several layers, outer and inset, becomes one elevation holding every layer", () => {
  const css = "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgba(0, 0, 0, 0.05) 0px 0px 0px 1px inset";
  const { elevations } = derive(block("main", [block("div.card", [], { shadow: css })])).theme;
  expect(elevations[css].shadows.map((s) => [s.type, s.spread])).toEqual([
    ["DROP_SHADOW", 0],
    ["INNER_SHADOW", 1],
  ]);
});

describe("isSimpleIcon", () => {
  test("is a small drawing in one color", () => {
    expect(isSimpleIcon(icon("M5 12h14"))).toBe(true);
    expect(
      isSimpleIcon(
        svg(
          `<svg><path d="M0 0" fill="rgb(255, 0, 0)" stroke="none"></path><path d="M1 1" fill="#ff0000"></path></svg>`,
        ),
      ),
    ).toBe(true);
  });

  test("is not a drawing in two colors, a large one, or one with gradients or text", () => {
    expect(isSimpleIcon(svg(`<svg><path fill="rgb(255, 0, 0)"></path><path fill="rgb(0, 0, 255)"></path></svg>`))).toBe(
      false,
    );
    expect(isSimpleIcon(svg(`<svg><path fill="rgb(255, 0, 0)"></path></svg>`, 120))).toBe(false);
    expect(
      isSimpleIcon(svg(`<svg><defs><linearGradient id="g"></linearGradient></defs><path fill="url(#g)"></path></svg>`)),
    ).toBe(false);
    expect(isSimpleIcon(svg(`<svg><text fill="rgb(0, 0, 0)">A</text></svg>`))).toBe(false);
  });

  test("is not a drawing that mixes outlines and fills, or one that paints nothing, since an icon is one Vector filled or stroked", () => {
    const mixed = `<svg fill="none"><rect fill="none" stroke="rgb(0, 0, 0)"></rect><rect fill="rgb(0, 0, 0)" stroke="none"></rect></svg>`;
    expect(isSimpleIcon(svg(mixed))).toBe(false);
    expect(isSimpleIcon(svg(`<svg fill="none"><use href="#sprite" fill="none" stroke="none"></use></svg>`))).toBe(
      false,
    );
  });

  test("a logo in several colors stays out of the icon library, so it is not flattened into one color", () => {
    const logo = svg(`<svg><path fill="rgb(255, 0, 0)"></path><path fill="rgb(0, 0, 255)"></path></svg>`);
    const { theme, iconNames } = derive(block("nav", [logo, icon("M5 12h14")]));
    expect(Object.keys(theme.icons)).toEqual(["Icon"]);
    expect(iconNames.size).toBe(1);
  });

  test("stroked and filled icons in CSS Color 4 keep their paint kind and color", () => {
    const stroked = svg(
      `<svg><path fill="none" stroke="oklch(0.623 0.214 259.815)" stroke-width="2" d="M0 0h24"/></svg>`,
    );

    const solid = svg(
      `<svg><path fill="color(display-p3 0.275 0.306 0.8)" stroke="oklch(0 0 0 / 0)" d="M0 0h24"/></svg>`,
    );

    expect(isSimpleIcon(stroked)).toBe(true);
    expect(filled(stroked)).toBe(false);
    expect(svgColor(stroked)).toBe("oklch(0.623 0.214 259.815)");

    expect(isSimpleIcon(solid)).toBe(true);
    expect(filled(solid)).toBe(true);
    expect(svgColor(solid)).toBe("color(display-p3 0.275 0.306 0.8)");
  });
});

describe("font families", () => {
  test("the page's main family takes the spec's font, and another family gets text styles of its own", () => {
    const root = block("main", [
      words("h1", "Title", { size: 32, weight: 700, fontFamily: "Playfair Display" }),
      words("p", "Body copy that is longer than the title", { fontFamily: "Geist" }),
    ]);

    expect(derive(root).theme.font).toBe("Geist");
    const { theme } = derive(root, { font: "Inter" });
    expect(theme.font).toBe("Inter");
    expect(theme.textStyles["Body/16 Regular"].family).toBeUndefined();
    expect(theme.textStyles["Heading/32 Playfair Display Bold"]).toMatchObject({ family: "Playfair Display" });
  });

  test("a family Figma lacks falls back to the spec's font and is reported", () => {
    const root = block("main", [
      words("h1", "Title", { size: 32, weight: 700, fontFamily: "Nope Sans" }),
      words("p", "Body copy that is longer than the title", { fontFamily: "Geist" }),
    ]);

    const { theme, missingFamilies } = derive(root, {}, {}, (family) => (family === "Nope Sans" ? undefined : family));
    expect(Object.keys(theme.textStyles)).toContain("Heading/32 Bold");
    expect(missingFamilies).toEqual(["Nope Sans"]);
  });
});

describe("fontMatcher", () => {
  const fonts = fontMatcher(
    new Map([
      ["Archivo", ["Regular", "SemiBold", "Bold"]],
      ["Archivo Black", ["Regular"]],
      ["Geist", ["Regular"]],
      ["Geist Mono", ["Regular", "Medium"]],
      ["Martian Mono", ["Thin", "Regular", "Bold"]],
      ["Inter", ["Light", "Regular", "Medium", "Bold", "Italic", "Bold Italic"]],
      ["Acme", ["Regular"]],
      ["Narrow", ["Condensed Regular", "Condensed Bold"]],
      ["Editorial", ["Roman", "Demi"]],
    ]),
  );

  const run = (weight: number, italic = false) => ({ ...words("p", "x").runs[0], weight, italic });

  test("finds the family of a font file named with its style or written without spaces", () => {
    expect(fonts.family("Archivo SemiBold")).toBe("Archivo");
    expect(fonts.family("Archivo Black")).toBe("Archivo Black");
    expect(fonts.family("GeistSans")).toBe("Geist");
    expect(fonts.family("GeistMono")).toBe("Geist Mono");
    expect(fonts.family("Martian Mono SemiExpanded")).toBe("Martian Mono");
    expect(fonts.family("Inter Variable")).toBe("Inter");
    expect(fonts.family("Archivo SemiBold Italic")).toBe("Archivo");
    expect(fonts.family("Anthropic Sans Web Text")).toBeUndefined();
    expect(fonts.family("Acme Sans")).toBeUndefined();
  });

  test("picks the face CSS would draw when the family lacks the asked one", () => {
    expect(fonts.style(run(400, true), "Martian Mono")).toBe("Regular");
    expect(fonts.style(run(500), "Archivo")).toBe("Regular");
    expect(fonts.style(run(450), "Inter")).toBe("Medium");
    expect(fonts.style(run(600), "Inter")).toBe("Bold");
    expect(fonts.style(run(300), "Geist Mono")).toBe("Regular");
    expect(fonts.style(run(700, true), "Inter")).toBe("Bold Italic");
    expect(fonts.style(run(500, true), "Inter")).toBe("Italic");
    expect(fonts.style(run(700), "Narrow")).toBe("Condensed Bold");
    expect(fonts.style(run(400), "Editorial")).toBe("Roman");
    expect(fonts.style(run(600), "Editorial")).toBe("Demi");
  });
});

describe("color modes", () => {
  const tokens = { navy: "#0b1b2b", ink: "var(--navy)", background: "#ffffff", accent: "#4f46e5" };

  test("each variable keeps its CSS name, for its code syntax", () => {
    expect(colorTokens(tokens).cssNames).toMatchObject({
      "palette/navy": "navy",
      ink: "ink",
      background: "background",
    });
  });

  test("a mode holds the variables it changes, and an alias whose target changes the same way follows it", () => {
    const base = colorTokens(tokens);
    expect(colorModesOf(tokens, { Dark: { navy: "#e2e8f0", background: "#000000" } }, base)).toEqual({
      Dark: { "palette/navy": "#e2e8f0", background: "#000000" },
    });
    expect(colorModesOf(tokens, { Dark: { ink: "#ff0000" } }, base)).toEqual({ Dark: { ink: "#ff0000" } });
    expect(colorModesOf(tokens, { Dark: { accent: "#4f46e5", missing: "#000000" } }, base)).toEqual({});
  });

  test("the theme carries the snapshot's modes", () => {
    const snapshotThemes = { Dark: { background: "#000000" } };
    const { theme } = derive(block("main"), { snapshot: { ...page(block("main"), tokens), themes: snapshotThemes } });
    expect(theme.colorModes).toEqual({ Dark: { background: "#000000" } });
  });
});

test("a reference to a token the page never declares, or two tokens that point at each other, get no variable, and the rest still do", () => {
  expect(colorTokens({ primary: "var(--missing)", background: "#ffffff" }).colors).toEqual({ background: "#ffffff" });
  expect(colorTokens({ a: "var(--b)", b: "var(--a)", ink: "#000000" }).colors).toEqual({ ink: "#000000" });
});
