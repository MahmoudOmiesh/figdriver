import { describe, expect, test } from "bun:test";
import { PNG } from "pngjs";
import { fileKeyOf, isFigwrightProfile, isFigmaFile, isMakePreview, parseFile, pickFile } from "../cli/cdp";
import { lint } from "../cli/lint";
import { outline } from "../cli/outline";
import { compareSection } from "../cli/parity";
import { nameOf, textName } from "../src/core/naming";
import { block, icon, page, words } from "./fixture";

describe("outline", () => {
  const card = (title: string) => block("article.card", [words("h3.card__title", title), icon("M5 12h14")]);

  test("prints tags with their classes, nested by depth, with each icon's path", () => {
    const text = outline(page(block("main.grid", [card("One")])));
    expect(text).toContain(
      'main.grid  100×100\n  article.card  100×100\n    h3.card__title  100×24  "One"  16px/400\n    svg.icon  24×24  icon="M5 12h14"',
    );
  });

  test("collapses siblings that differ only in their text, but prints every icon and keeps siblings that differ in class apart", () => {
    const text = outline(page(block("main", [card("One"), card("Two"), card("Three")])));
    expect(text).toContain("× 2 more like it");
    expect(text).not.toContain("Two");
    const withIcon = (path: string) => block("article.card", [words("h3.card__title", "Title"), icon(path)]);
    const icons = outline(page(block("main", [withIcon("M5 12h14"), withIcon("M1 1h2")])));
    expect(icons).toContain("M5 12h14");
    expect(icons).toContain("M1 1h2");
    const variants = outline(page(block("main", [block("a.button"), block("a.button.button--ghost")])));
    expect(variants).toContain("a.button.button--ghost");
    expect(variants).not.toContain("more like it");
  });

  test("stops at the depth asked for and says how much it left out", () => {
    const text = outline(page(block("main", [card("One")])), 1);
    expect(text).toContain("… 2 more inside");
    expect(text).not.toContain("card__title");
  });
});

describe("lint", () => {
  test("says nothing about a page the importer can carry over whole, and names each element it cannot, or a page with no tokens", () => {
    const tokens = { primary: "#ff0000" };

    const warnings = (el: Parameters<typeof block>[2] = {}) =>
      lint(page(block("main", [block("div.card", [], el)]), tokens));

    expect(warnings({ shadow: "rgba(0, 0, 0, 0.1) 0px 4px 12px 0px", margin: [8, 0, 8, 0] })).toEqual([]);
    const [margin] = warnings({ margin: [-180, 0, 0, 0] });
    expect(margin).toContain("Negative margin");
    expect(margin).toContain("div.card");
    const [shadow] = warnings({ shadow: "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgba(0, 0, 0, 0.2) 0px 4px 8px 0px" });
    expect(shadow).toContain("Shadow");
    expect(shadow).toContain("div.card");
    expect(warnings({ bg: "oklch(0.637 0.237 25.331)" })).toEqual([]);
    const [color] = warnings({ bg: "lab(50 20 -30)" });
    expect(color).toContain("Color lab()");
    expect(color).toContain("div.card");
    expect(lint(page(block("main")))).toHaveLength(1);
  });
});

describe("layer names", () => {
  test("come from the BEM element, then the block, then the tag's role", () => {
    expect(nameOf(block("div.card__media-frame.card__media-frame--wide"))).toBe("Media Frame");
    expect(nameOf(block("div.button--ghost.button"))).toBe("Button");
    expect(nameOf(block("nav"))).toBe("Navigation");
    expect(nameOf(block("div"))).toBe("Frame");
  });

  test("a text layer in a component is named by its role, so its property reads well; a short text elsewhere names itself, a long one its role", () => {
    expect(textName(words("span.button__label", "Sign in"), undefined, true)).toBe("Label");
    expect(textName(words("h2", "Set up your brand"), undefined, true)).toBe("Heading");
    expect(textName(words("p", "Sign in"), undefined, false)).toBe("Sign in");
    expect(
      textName(
        words("p", "A sentence that runs well past the thirty-two characters a layer name shows"),
        undefined,
        false,
      ),
    ).toBe("Paragraph");
  });
});

describe("parity", () => {
  const page = new PNG({ width: 40, height: 30 });

  for (let o = 0; o < page.data.length; o += 4) page.data.set([((o / 4) % 40) * 6, 120, 200, 255], o);

  /** The section at (10, 5), 20×20, as the rebuild exported it. */
  const rebuild = (edit = (_img: PNG) => {}) => {
    const img = new PNG({ width: 20, height: 20 });
    PNG.bitblt(page, img, 10, 5, 20, 20, 0, 0);
    edit(img);

    return img;
  };

  const pixel = (sheet: Buffer, x: number, y: number) => {
    const img = PNG.sync.read(sheet);

    return [...img.data.subarray(4 * (y * img.width + x), 4 * (y * img.width + x) + 3)];
  };

  test("finds no mismatch when the rebuild matches the source, and lays out source | rebuilt | diff", () => {
    const { sheet, mismatch } = compareSection(page, [10, 5, 20, 20], rebuild());
    expect(mismatch).toBe(0);
    const img = PNG.sync.read(sheet);
    expect([img.width, img.height]).toEqual([60, 20]);
    expect(pixel(sheet, 0, 0)).toEqual(pixel(sheet, 20, 0));
  });

  test("counts the pixels that differ by more than 10% and marks them red in the diff", () => {
    const { sheet, mismatch } = compareSection(
      page,
      [10, 5, 20, 20],
      rebuild((img) => {
        for (let y = 2; y < 7; y++) for (let x = 3; x < 11; x++) img.data.set([0, 0, 0, 255], 4 * (y * 20 + x));
        img.data.set([page.data[4 * (15 * 40 + 25)] + 20, 120, 200, 255], 4 * (10 * 20 + 15));
      }),
    );

    expect(mismatch).toBe(40 / 400);
    const [r, g] = pixel(sheet, 40 + 5, 4);
    expect(r).toBeGreaterThan(150);
    expect(g).toBeLessThan(80);
    expect(pixel(sheet, 40 + 15, 10).every((c) => c > 150)).toBe(true);
  });

  test("compares over the union of both sizes, padding with white and counting what only one side covers as mismatch", () => {
    const small = new PNG({ width: 20, height: 10 });
    PNG.bitblt(page, small, 10, 5, 20, 10, 0, 0);
    const { sheet, mismatch } = compareSection(page, [10, 5, 20, 20], small);
    expect(mismatch).toBe(0.5);
    expect(pixel(sheet, 20, 15)).toEqual([255, 255, 255]);
    const wide = new PNG({ width: 30, height: 20 });
    wide.data.fill(255);
    PNG.bitblt(page, wide, 10, 5, 20, 20, 0, 0);
    const larger = compareSection(page, [10, 5, 20, 20], wide);
    expect(larger.compared).toEqual([30, 20]);
    expect(larger.mismatch).toBe(200 / 600);
    expect(PNG.sync.read(larger.sheet).width).toBe(90);
  });
});

describe("Figma tab matching", () => {
  test("accepts Figma file URLs on figma.com and Make previews on figma.site, over https only, and rejects pages that only mention one", () => {
    for (const url of [
      "https://www.figma.com/design/AbC123/Scratch?node-id=0-1",
      "https://figma.com/file/AbC123/Old",
      "https://www.figma.com/board/AbC123/Jam",
      "https://www.figma.com/slides/AbC123/Deck",
      "https://www.figma.com/make/AbC123/App",
    ])
      expect(isFigmaFile(url)).toBe(true);

    for (const url of [
      "https://evil.example/?x=figma.com/design/AbC123",
      "https://evil.example/figma.com/design/AbC123",
      "https://figma.com.evil.example/design/AbC123",
      "https://evilfigma.com/design/AbC123",
      "https://www.figma.com@evil.example/design/AbC123",
      "http://www.figma.com/design/AbC123",
      "https://www.figma.com:8443/design/AbC123",
      "https://www.figma.com/files",
      "https://www.figma.com/?next=/design/AbC123",
      "about:blank",
      "not a url",
    ])
      expect(isFigmaFile(url)).toBe(false);
    expect(isMakePreview("https://bright-otter-123.figma.site/")).toBe(true);

    for (const url of [
      "https://evil.example/?x=.figma.site",
      "https://figma.site.evil.example/",
      "http://app.figma.site/",
      "https://evilfigma.site/",
    ]) {
      expect(isMakePreview(url)).toBe(false);
    }
  });
});

describe("the debugging browser", () => {
  const profile = "/home/a/.cache/figwright-profile";

  test("is figwright's only when chrome://version names a profile inside figwright's profile folder", () => {
    expect(isFigwrightProfile(`${profile}/Default`, profile)).toBe(true);
    expect(isFigwrightProfile(`${profile}/Profile 2`, profile)).toBe(true);

    for (const other of ["/home/a/.config/google-chrome/Default", `${profile}-old/Default`, profile, undefined])
      expect(isFigwrightProfile(other, profile)).toBe(false);
  });
});

describe("the file a command acts on", () => {
  const tab = (key: string, title = key) => ({
    title,
    url: `https://www.figma.com/design/${key}/${title}?node-id=0-1`,
  });

  const tabs = [
    tab("AbC123", "Marketing"),
    tab("AbC1234", "Marketing copy"),
    { title: "Docs", url: "https://evil.example/design/AbC123" },
  ];

  test("is the file key from a Figma URL, or a branch's own key", () => {
    expect(fileKeyOf("https://www.figma.com/design/AbC123/Scratch?node-id=0-1")).toBe("AbC123");
    expect(fileKeyOf("https://www.figma.com/design/AbC123/branch/Br4nch/Scratch")).toBe("Br4nch");
    expect(fileKeyOf("https://evil.example/design/AbC123/Scratch")).toBeUndefined();
    expect(parseFile("https://www.figma.com/file/AbC123/Old")).toBe("AbC123");
    expect(parseFile("AbC123")).toBe("AbC123");
    expect(() => parseFile("www.figma.com/design/AbC123")).toThrow("neither a Figma file URL nor a file key");
  });

  test("matches the key exactly, never a file whose key or URL merely contains it", () => {
    expect(pickFile(tabs, "AbC123", "run", true).title).toBe("Marketing");
    expect(pickFile(tabs, "AbC1234", "run", true).title).toBe("Marketing copy");
    expect(() => pickFile(tabs, "AbC12", "run", true)).toThrow("No open Figma file has the key AbC12");
  });

  test("must be named for a write, even with one file open, with a refusal that lists each open file's key, but defaults to the only open file for a read", () => {
    expect(() => pickFile([tab("AbC123")], undefined, "run", true)).toThrow(
      "run writes to a Figma file, so name it with --file",
    );
    expect(() => pickFile(tabs, undefined, "eval", true)).toThrow(
      "--file AbC123  Marketing\n  --file AbC1234  Marketing copy",
    );
    expect(pickFile([tab("AbC123")], undefined, "audit", false).title).toBe("AbC123");
    expect(() => pickFile(tabs, undefined, "audit", false)).toThrow("Several Figma files are open");
    expect(() => pickFile([], undefined, "audit", false)).toThrow("No Figma file is open");
  });

  test("refuses a write to a file open in two tabs, naming both, since the write lock lives in one tab", () => {
    const twice = [
      tab("AbC123", "Marketing"),
      { title: "Marketing again", url: "https://www.figma.com/design/AbC123/Marketing?node-id=9-9" },
    ];

    expect(() => pickFile(twice, "AbC123", "run", true)).toThrow(/open in 2 tabs[^]*Marketing again/);
    expect(pickFile(twice, "AbC123", "audit", false).title).toBe("Marketing");
  });
});
