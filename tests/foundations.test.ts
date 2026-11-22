import { describe, expect, test } from "bun:test";
import { colorTokens, fontStyle, foundationsOf } from "../src/core/foundations";
import type { El } from "../src/core/snapshot";
import type { ImportSpec } from "../src/core/spec";
import { block, icon, page, words } from "./fixture";

const derive = (root: El, spec: Partial<ImportSpec> = {}, tokens: Record<string, string> = {}) =>
  foundationsOf(
    { name: "Test", snapshot: page(root, tokens), images: {}, sections: [], components: [], ...spec },
    root,
    "Inter",
    fontStyle,
  );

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
    color: { token: "foreground" },
    alpha: 0.2,
    y: 1,
    radius: 2,
  });
  expect(elevations[soft]).toMatchObject({ name: "Elevation/2", color: { r: 0, g: 0, b: 0 }, alpha: 0.1 });
  expect(Object.keys(elevations)).toHaveLength(2);
});

/** Runs `colorTokens` in a worker, so a var() loop that never ends fails the test instead of hanging it. */
function colorsInWorker(tokens: Record<string, string>): Promise<Record<string, string>> {
  const code = `import { colorTokens } from ${JSON.stringify(import.meta.resolve("../src/core/foundations"))}; postMessage(colorTokens(${JSON.stringify(tokens)}).colors);`;
  const worker = new Worker(URL.createObjectURL(new Blob([code], { type: "application/typescript" })));
  let timer: ReturnType<typeof setTimeout> | undefined;

  return new Promise<Record<string, string>>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("colorTokens never returned")), 2000);
    worker.onmessage = (e) => resolve(e.data);
    worker.onerror = (e) => reject(e.error ?? new Error(e.message));
  }).finally(() => {
    clearTimeout(timer);
    worker.terminate();
  });
}

test("a reference to a token the page never declares, or two tokens that point at each other, get no variable, and the rest still do", async () => {
  expect(colorTokens({ primary: "var(--missing)", background: "#ffffff" }).colors).toEqual({ background: "#ffffff" });
  expect(await colorsInWorker({ a: "var(--b)", b: "var(--a)", ink: "#000000" })).toEqual({ ink: "#000000" });
});
