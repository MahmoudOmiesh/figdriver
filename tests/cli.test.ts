import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isFigmaFile, isMakePreview } from "../cli/cdp";
import { lint } from "../cli/lint";
import { outline } from "../cli/outline";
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

describe("the published package", () => {
  test("builds a design in the user's own folder and writes only there", async () => {
    const repo = resolve(import.meta.dir, "..");
    const user = mkdtempSync(join(tmpdir(), "d2f-"));
    try {
      const packed = await Bun.$`bun pm pack --destination ${user} --quiet`.cwd(repo).text();
      await Bun.$`bun init -y && bun add ${join(user, packed.trim().split("/").pop()!)}`.cwd(user).quiet();
      cpSync(`${repo}/examples/lumen`, `${user}/lumen`, { recursive: true, filter: (src) => !/[/\\](out|assets\.gen\.ts)$/.test(src) });

      await Bun.$`node_modules/.bin/d2f build ./lumen`.cwd(user).quiet();
      for (const file of ["lumen.js", "plugin/code.js", "plugin/manifest.json"]) expect(existsSync(`${user}/lumen/out/${file}`)).toBe(true);
      expect(await Bun.file(`${user}/lumen/out/lumen.js`).text()).toContain("designToFigma");
      expect(readdirSync(`${user}/node_modules/design-to-figma`).sort()).toEqual(["LICENSE", "README.md", "cli", "docs", "package.json", "src"]);
    } finally {
      rmSync(user, { recursive: true, force: true });
    }
  }, 60_000);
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
