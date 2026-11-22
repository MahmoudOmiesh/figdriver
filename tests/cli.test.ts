import { describe, expect, test } from "bun:test";
import { PNG } from "pngjs";
import { fileKeyOf, isD2fProfile, isFigmaFile, isMakePreview, parseFile, pickFile } from "../cli/cdp";
import { lint } from "../cli/lint";
import { outline } from "../cli/outline";
import { compareSection } from "../cli/parity";
import { nameOf, textName } from "../src/naming";
import { block, icon, page, words } from "./fixture";

describe("outline", () => {
  const card = (title: string) => block("article.card", [words("h3.card__title", title), icon("M5 12h14")]);

  test("prints tags with their classes, nested by depth, with each icon's path", () => {
    const text = outline(page(block("main.grid", [card("One")])));
    expect(text).toContain("main.grid  100×100\n  article.card  100×100\n    h3.card__title  100×24  \"One\"  16px/400\n    svg.icon  24×24  icon=\"M5 12h14\"");
  });

  test("collapses siblings that differ only in their text", () => {
    const text = outline(page(block("main", [card("One"), card("Two"), card("Three")])));
    expect(text).toContain("× 2 more like it");
    expect(text).not.toContain("Two");
  });

  test("prints every icon, even in cards that are otherwise alike", () => {
    const withIcon = (path: string) => block("article.card", [words("h3.card__title", "Title"), icon(path)]);
    const text = outline(page(block("main", [withIcon("M5 12h14"), withIcon("M1 1h2")])));
    expect(text).toContain("M5 12h14");
    expect(text).toContain("M1 1h2");
  });

  test("keeps siblings that differ in class apart, since those are the variants", () => {
    const text = outline(page(block("main", [block("a.button"), block("a.button.button--ghost")])));
    expect(text).toContain("a.button.button--ghost");
    expect(text).not.toContain("more like it");
  });

  test("stops at the depth asked for and says how much it left out", () => {
    const text = outline(page(block("main", [card("One")])), 1);
    expect(text).toContain("… 2 more inside");
    expect(text).not.toContain("card__title");
  });

  test("lists the page's tokens", () => {
    expect(outline(page(block("main"), { primary: "#ff0000" }))).toContain("tokens (1)\n  --primary: #ff0000");
  });
});

describe("lint", () => {
  const tokens = { primary: "#ff0000" };

  test("says nothing about a page the importer can carry over whole", () => {
    expect(lint(page(block("main", [block("div.card", [], { shadow: "rgba(0, 0, 0, 0.1) 0px 4px 12px 0px", margin: [8, 0, 8, 0] })]), tokens))).toEqual([]);
  });

  test("names the elements with a negative margin", () => {
    const [warning] = lint(page(block("main", [block("div.hero__art", [], { margin: [-180, 0, 0, 0] })]), tokens));
    expect(warning).toContain("Negative margin");
    expect(warning).toContain("div.hero__art");
  });

  test("names the elements whose shadow will be dropped", () => {
    const [warning] = lint(page(block("main", [block("div.card", [], { shadow: "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgba(0, 0, 0, 0.2) 0px 4px 8px 0px" })]), tokens));
    expect(warning).toContain("Shadow");
    expect(warning).toContain("div.card");
  });

  test("warns when the page declares no tokens", () => {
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

  test("a text layer in a component is named by its role, so its property reads well", () => {
    expect(textName(words("span.button__label", "Sign in"), undefined, true)).toBe("Label");
    expect(textName(words("h2", "Set up your brand"), undefined, true)).toBe("Heading");
  });

  test("a short text elsewhere names itself, and a long one falls back to its role", () => {
    expect(textName(words("p", "Sign in"), undefined, false)).toBe("Sign in");
    expect(textName(words("p", "A sentence that runs well past the thirty-two characters a layer name shows"), undefined, false)).toBe("Paragraph");
  });
});

describe("parity", () => {
  const page = new PNG({ width: 40, height: 30 });
  for (let o = 0; o < page.data.length; o += 4) page.data.set([(o / 4) % 40 * 6, 120, 200, 255], o);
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
    const { sheet, mismatch } = compareSection(page, [10, 5, 20, 20], rebuild((img) => {
      for (let y = 2; y < 7; y++) for (let x = 3; x < 11; x++) img.data.set([0, 0, 0, 255], 4 * (y * 20 + x));
      img.data.set([page.data[4 * (15 * 40 + 25)] + 20, 120, 200, 255], 4 * (10 * 20 + 15));
    }));
    expect(mismatch).toBe(40 / 400);
    const [r, g] = pixel(sheet, 40 + 5, 4);
    expect(r).toBeGreaterThan(150);
    expect(g).toBeLessThan(80);
    expect(pixel(sheet, 40 + 15, 10).every((c) => c > 150)).toBe(true);
  });

  test("pads a rebuild smaller than the source's box with white, which counts as mismatch", () => {
    const small = new PNG({ width: 20, height: 10 });
    PNG.bitblt(page, small, 10, 5, 20, 10, 0, 0);
    const { sheet, mismatch } = compareSection(page, [10, 5, 20, 20], small);
    expect(mismatch).toBe(0.5);
    expect(pixel(sheet, 20, 15)).toEqual([255, 255, 255]);
  });

  test("compares a rebuild larger than the source over both sizes, counting what only the rebuild covers as mismatch", () => {
    const wide = new PNG({ width: 30, height: 20 });
    wide.data.fill(255);
    PNG.bitblt(page, wide, 10, 5, 20, 20, 0, 0);
    const { sheet, mismatch, compared } = compareSection(page, [10, 5, 20, 20], wide);
    expect(compared).toEqual([30, 20]);
    expect(mismatch).toBe(200 / 600);
    expect(PNG.sync.read(sheet).width).toBe(90);
  });
});

describe("Figma tab matching", () => {
  test("accepts Figma file URLs on figma.com over https", () => {
    for (const url of [
      "https://www.figma.com/design/AbC123/Scratch?node-id=0-1",
      "https://figma.com/file/AbC123/Old",
      "https://www.figma.com/board/AbC123/Jam",
      "https://www.figma.com/slides/AbC123/Deck",
      "https://www.figma.com/make/AbC123/App",
    ]) expect(isFigmaFile(url)).toBe(true);
  });

  test("rejects pages that only mention a Figma file URL", () => {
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
    ]) expect(isFigmaFile(url)).toBe(false);
  });

  test("accepts only https subdomains of figma.site as Make previews", () => {
    expect(isMakePreview("https://bright-otter-123.figma.site/")).toBe(true);
    for (const url of ["https://evil.example/?x=.figma.site", "https://figma.site.evil.example/", "http://app.figma.site/", "https://evilfigma.site/"]) {
      expect(isMakePreview(url)).toBe(false);
    }
  });
});

describe("the debugging browser", () => {
  const profile = "/home/a/.cache/design-to-figma-profile";

  test("is d2f's only when chrome://version names a profile inside d2f's profile folder", () => {
    expect(isD2fProfile(`${profile}/Default`, profile)).toBe(true);
    expect(isD2fProfile(`${profile}/Profile 2`, profile)).toBe(true);
    for (const other of ["/home/a/.config/google-chrome/Default", `${profile}-old/Default`, profile, undefined]) expect(isD2fProfile(other, profile)).toBe(false);
  });
});

describe("the file a command acts on", () => {
  const tab = (key: string, title = key) => ({ title, url: `https://www.figma.com/design/${key}/${title}?node-id=0-1` });
  const tabs = [tab("AbC123", "Marketing"), tab("AbC1234", "Marketing copy"), { title: "Docs", url: "https://evil.example/design/AbC123" }];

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

  test("must be named for a write, even with one file open, and the refusal lists each open file's key", () => {
    expect(() => pickFile([tab("AbC123")], undefined, "run", true)).toThrow("run writes to a Figma file, so name it with --file");
    expect(() => pickFile(tabs, undefined, "eval", true)).toThrow("--file AbC123  Marketing\n  --file AbC1234  Marketing copy");
  });

  test("refuses a write to a file open in two tabs, naming both, since the write lock lives in one tab", () => {
    const twice = [tab("AbC123", "Marketing"), { title: "Marketing again", url: "https://www.figma.com/design/AbC123/Marketing?node-id=9-9" }];
    expect(() => pickFile(twice, "AbC123", "run", true)).toThrow(/open in 2 tabs[^]*Marketing again/);
    expect(pickFile(twice, "AbC123", "audit", false).title).toBe("Marketing");
  });

  test("defaults to the only open file for a read, and refuses to guess between several", () => {
    expect(pickFile([tab("AbC123")], undefined, "audit", false).title).toBe("AbC123");
    expect(() => pickFile(tabs, undefined, "audit", false)).toThrow("Several Figma files are open");
    expect(() => pickFile([], undefined, "audit", false)).toThrow("No Figma file is open");
  });
});
