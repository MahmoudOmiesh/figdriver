import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { PNG } from "pngjs";
import { findPlaywrightChromium, isFigdriverProfile } from "../cli/browser";
import { writeAssets } from "../cli/bundle";
import { bestOverlap, captureScreenshot, lint, viewportsOf } from "../cli/capture";
import { COMMANDS, usage, type CommandEntry } from "../cli/main";
import { outline } from "../cli/outline";
import { compareSection, runNodeParity, runParity } from "../cli/parity";
import { starter } from "../cli/starter";
import { screenFiles } from "../cli/commands/verify";
import {
  fileKeyOf,
  isFigmaFile,
  isMakePreview,
  parseFile,
  nodeRef,
  parseNodeId,
  pickCloseTargets,
  pickFile,
} from "../cli/target";
import { assetSlug, nameOf, textName } from "../src/core/naming";
import type { SectionShot } from "../src/core/protocol";
import type { El, Snapshot } from "../src/core/snapshot";
import { ruleOf, suggestComponents } from "../src/core/suggest";
import { otherUsers } from "../src/core/inspect";
import { normalize } from "../src/core/layout";
import { assignRules, type ImportSpec } from "../src/core/spec";
import { variableColors } from "../src/figma/review";
import { block, flex, frame, icon, page, words } from "./fixture";

const figdriver = (...args: string[]) =>
  spawnSync("bun", [resolve(import.meta.dirname, "../cli/main.ts"), ...args], {
    encoding: "utf8",
    env: { ...process.env, CDP_PORT: "1" },
  });

const figdriverInput = (input: string, ...args: string[]) =>
  spawnSync("bun", [resolve(import.meta.dirname, "../cli/main.ts"), ...args], {
    encoding: "utf8",
    input,
    env: { ...process.env, CDP_PORT: "1" },
  });

function starterSpec(snapshot: Snapshot) {
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(
    starter("app", snapshot).replace(/^import .*$/gm, ""),
  );

  const specs: ImportSpec[] = [];
  new Function("importDesign", "snapshot", "images", "videos", code)(
    (spec: ImportSpec) => specs.push(spec),
    snapshot,
    {},
    {},
  );

  return specs[0];
}

describe("outline", () => {
  const card = (title: string) => block("article.card", [words("h3.card__title", title), icon("M5 12h14")]);

  test("collapses text-only sibling repeats, preserves distinct icons/classes, and respects maxDepth", () => {
    const repeated = outline(page(block("main", [card("One"), card("Two"), card("Three")])));
    expect(repeated).toContain("× 2 more like it");
    expect(repeated).toContain('text="Title"');
    expect(outline(page(block("main", [words("p.price", "$29/mo")])))).toContain('text="Paragraph"');
    expect(repeated).toContain('"Two"');
    expect(repeated).toContain('"Three"');
    expect(repeated.match(/article.card/g)).toHaveLength(1);
    expect(outline(page(block("main", [card("One"), card("Two"), card("Three")])), 1)).not.toContain("Three");

    const withIcon = (path: string) => block("article.card", [words("h3.card__title", "Title"), icon(path)]);
    const icons = outline(page(block("main", [withIcon("M5 12h14"), withIcon("M1 1h2")])));
    expect(icons).toContain("M5 12h14");
    expect(icons).toContain("M1 1h2");

    const shallow = outline(page(block("main", [card("One")])), 1);
    expect(shallow).toContain("… 2 more inside");
    expect(shallow).not.toContain("card__title");
  });

  test("never folds a heading into the paragraph after it", () => {
    const hero = outline(page(block("section.hero", [words("h1", "Big title"), words("p.hero__lede", "Lede copy")])));
    expect(hero).toContain("Big title");
    expect(hero).toContain("Lede copy");
    expect(hero).not.toContain("more like it");
  });

  test("ends with every distinct icon and how often it appears, however deep, and with no icon section when there are none", () => {
    const deep = block("main", [card("One"), block("footer", [block("div", [icon("M1 1h2"), icon("M5 12h14")])])]);
    const text = outline(page(deep), 1);
    expect(text).toContain('icons (2)\n  icon="M5 12h14"  × 2\n  icon="M1 1h2"  × 1');
    expect(outline(page(block("main", [words("p", "No icons")])))).not.toContain("icons (");
  });

  test("shows slots, and cuts a long class list after whole classes so the line still starts with a selector prefix", () => {
    const classes = Array.from({ length: 40 }, (_, i) => `data-[state=on]:size-${i}.5`);

    const lines = outline(
      page({ ...block("body"), children: [{ ...block("div"), cls: classes, slot: "card" }] }),
    ).split("\n");

    const line = lines.find((l) => l.startsWith("  div"))!;
    const [, prefix] = line.match(/^ {2}(\S+)…\[data-slot="card"\] {2}100×100$/)!;

    expect(line.length).toBeLessThan(120);
    expect(prefix.length).toBeGreaterThan(40);
    expect(["div", ...classes].join(".").startsWith(`${prefix}.`)).toBe(true);
    expect(classes.some((_, i) => prefix === ["div", ...classes.slice(0, i)].join("."))).toBe(true);
  });

  test("does not fold siblings of another slot together", () => {
    const part = (slot: string) => ({ ...block("div"), slot });
    expect(outline(page(block("body", [part("header"), part("footer")])))).toContain('[data-slot="footer"]');
    const label = (slot: string) => ({ ...words("span", slot), slot });
    expect(outline(page(block("body", [label("name"), label("price")])))).toContain('[data-slot="price"]');
  });

  test("the starter gives every section a name of its own when one is already numbered", () => {
    const names = starterSpec(page(block("body", [block("div.flex"), block("div.rounded"), block("div.frame-2")])));
    expect(new Set(names.sections.map((s) => s.name)).size).toBe(3);
  });
});

describe("layer names", () => {
  test("derive names from BEM element, block, or tag role, and keep component text properties role-based", () => {
    expect(nameOf(block("div.card__media-frame.card__media-frame--wide"))).toBe("Media Frame");
    expect(nameOf(block("div.button--ghost.button"))).toBe("Button");
    expect(nameOf(block("nav"))).toBe("Navigation");
    expect(textName(words("span.button__label", "Sign in"), undefined, true)).toBe("Label");
    expect(textName(words("p", "Sign in"), undefined, false)).toBe("Sign in");
    expect(
      textName(
        words("p", "A sentence that runs well past the thirty-two characters a layer name shows"),
        undefined,
        false,
      ),
    ).toBe("Paragraph");
  });

  test("hashes inline data URIs and overly long asset URLs into bounded, unique filenames", () => {
    const taken = new Set<string>();

    const next = (url: string) => {
      const name = assetSlug(url, taken);
      taken.add(name);

      return name;
    };

    expect(next("https://cdn.example.com/assets/hero/bg.webp?w=1440")).toBe("hero-bg");
    expect(next("https://cdn.example.com/assets/hero/bg.png")).toBe("hero-bg-2");

    const dataA = next(`data:image/jpeg;base64,${"A".repeat(4000)}`);
    const dataB = next(`data:image/jpeg;base64,${"B".repeat(4000)}`);
    expect(dataA).toMatch(/^inline-[0-9a-f]{8}$/);
    expect(dataB).toMatch(/^inline-[0-9a-f]{8}$/);
    expect(dataA).not.toBe(dataB);

    const longUrl = next(`https://cdn.example.com/${"segment/".repeat(40)}photo.jpg`);
    expect(longUrl.length).toBeLessThanOrEqual(64);
    expect(longUrl).toMatch(/-[0-9a-f]{8}$/);
  });
});

describe("parity", () => {
  const src = new PNG({ width: 40, height: 30 });

  for (let o = 0; o < src.data.length; o += 4) src.data.set([((o / 4) % 40) * 6, 120, 200, 255], o);

  const rebuild = (edit = (_img: PNG) => {}) => {
    const img = new PNG({ width: 20, height: 20 });
    PNG.bitblt(src, img, 10, 5, 20, 20, 0, 0);
    edit(img);

    return img;
  };

  const pixel = (sheet: Buffer, x: number, y: number) => {
    const img = PNG.sync.read(sheet);

    return [...img.data.subarray(4 * (y * img.width + x), 4 * (y * img.width + x) + 3)];
  };

  test("reports zero mismatch on identical rebuild, counts >10% diffs, and compares over union bounds", () => {
    const same = compareSection(src, [10, 5, 20, 20], rebuild());
    expect(same.mismatch).toBe(0);
    expect(same.hotspot).toBeNull();
    expect([PNG.sync.read(same.sheet).width, PNG.sync.read(same.sheet).height]).toEqual([60, 20]);

    const changed = compareSection(
      src,
      [10, 5, 20, 20],
      rebuild((img) => {
        for (let y = 2; y < 7; y++) for (let x = 3; x < 11; x++) img.data.set([0, 0, 0, 255], 4 * (y * 20 + x));
        img.data.set([src.data[4 * (15 * 40 + 25)] + 20, 120, 200, 255], 4 * (10 * 20 + 15));
      }),
    );

    expect(changed.mismatch).toBe(40 / 400);
    expect(changed.hotspot).toEqual({ x: 0, y: 0, width: 20, height: 20, mismatch: 0.1 });
    const [r, g] = pixel(changed.sheet, 45, 4);
    expect(r).toBeGreaterThan(150);
    expect(g).toBeLessThan(80);

    const small = new PNG({ width: 20, height: 10 });
    PNG.bitblt(src, small, 10, 5, 20, 10, 0, 0);
    const shorter = compareSection(src, [10, 5, 20, 20], small);
    expect(shorter.mismatch).toBe(0.5);
    expect(pixel(shorter.sheet, 20, 15)).toEqual([255, 255, 255]);
  });
});

describe("browser and target security", () => {
  test("accepts only https figma.com file URLs and figma.site previews", () => {
    for (const url of [
      "https://www.figma.com/design/AbC123/Scratch?node-id=0-1",
      "https://figma.com/file/AbC123/Old",
      "https://www.figma.com/board/AbC123/Jam",
      "https://www.figma.com/make/AbC123/App",
      "https://www.figma.com/slides/AbC123/Deck",
      "https://www.figma.com/buzz/AbC123/Assets",
      "https://www.figma.com/site/AbC123/Site",
    ])
      expect(isFigmaFile(url)).toBe(true);

    expect(fileKeyOf("https://www.figma.com/buzz/AbC123/Assets?node-id=1-2")).toBe("AbC123");
    expect(parseNodeId("https://www.figma.com/site/AbC123/Site?node-id=4-5")).toBe("4:5");

    for (const url of [
      "https://evil.example/?x=figma.com/design/AbC123",
      "https://figma.com.evil.example/design/AbC123",
      "https://www.figma.com@evil.example/design/AbC123",
      "http://www.figma.com/design/AbC123",
      "https://www.figma.com/files",
      "about:blank",
    ])
      expect(isFigmaFile(url)).toBe(false);

    expect(isMakePreview("https://bright-otter-123.figma.site/")).toBe(true);
    expect(isMakePreview("https://figma.site.evil.example/")).toBe(false);
    expect(isMakePreview("http://app.figma.site/")).toBe(false);
  });

  test("verifies profile ownership and finds newest cached Playwright Chromium", () => {
    const profile = "/home/a/.cache/figdriver-profile";
    expect(isFigdriverProfile(`${profile}/Default`, profile)).toBe(true);
    expect(isFigdriverProfile("/home/a/.config/google-chrome/Default", profile)).toBe(false);
    expect(isFigdriverProfile(`${profile}-old/Default`, profile)).toBe(false);

    const cache = mkdtempSync(join(tmpdir(), "fd-pw-"));

    try {
      const oldBin = join(cache, "chromium-1100", "chrome-linux64", "chrome");
      const newBin = join(cache, "chromium-1248", "chrome-linux64", "chrome");
      mkdirSync(join(oldBin, ".."), { recursive: true });
      mkdirSync(join(newBin, ".."), { recursive: true });
      writeFileSync(oldBin, "");
      writeFileSync(newBin, "");
      expect(findPlaywrightChromium([cache])).toBe(newBin);
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
  });

  test("resolves exact file/branch keys, requires --file for writes, and rejects duplicate tabs on write", () => {
    const tab = (key: string, title = key) => ({
      title,
      url: `https://www.figma.com/design/${key}/${title}?node-id=0-1`,
    });

    expect(fileKeyOf("https://www.figma.com/design/AbC123/branch/Br4nch/Scratch")).toBe("Br4nch");
    expect(parseFile("AbC123")).toBe("AbC123");
    expect(() => parseFile("www.figma.com/design/AbC123")).toThrow();

    const tabs = [tab("AbC123", "Marketing"), tab("AbC1234", "Marketing copy")];
    expect(pickFile(tabs, "AbC123", "run", true).title).toBe("Marketing");
    expect(() => pickFile(tabs, "AbC12", "run", true)).toThrow("AbC12");
    expect(() => pickFile([tab("AbC123")], undefined, "run", true)).toThrow("--file");
    expect(pickFile([tab("AbC123")], undefined, "audit", false).title).toBe("AbC123");

    const twice = [tab("AbC123", "Marketing"), tab("AbC123", "Marketing again")];
    expect(() => pickFile(twice, "AbC123", "run", true)).toThrow(/open in 2 tabs/);
    expect(pickFile(twice, "AbC123", "audit", false).title).toBe("Marketing");

    const closeable = [
      { id: "t1", ...tab("AbC123", "Marketing") },
      { id: "t2", ...tab("AbC123", "Marketing copy") },
      { id: "t3", ...tab("XyZ999", "Other") },
      { id: "t4", ...tab("XyZ999", "Other copy") },
    ];

    expect(pickCloseTargets(closeable, undefined, true).map((t) => t.id)).toEqual(["t2", "t4"]);
    expect(pickCloseTargets(closeable, "AbC123", true).map((t) => t.id)).toEqual(["t2"]);
    expect(pickCloseTargets(closeable, "t3", false).map((t) => t.id)).toEqual(["t3"]);
    expect(pickCloseTargets(closeable, "AbC123", false).map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(() => pickCloseTargets(closeable, undefined, false)).toThrow("--duplicates");
  });

  test("normalizes colon, dashed, instance, and Figma URL node ids and rejects malformed inputs", () => {
    expect(parseNodeId("1:23")).toBe("1:23");
    expect(parseNodeId("  1-23  ")).toBe("1:23");
    expect(parseNodeId("I1-23;4-56")).toBe("I1:23;4:56");
    expect(parseNodeId("I1-23;I4-56;7-89")).toBe("I1:23;I4:56;7:89");
    expect(parseNodeId("https://www.figma.com/design/AbC123/Scratch?node-id=1-23&t=xyz")).toBe("1:23");
    expect(parseNodeId("https://figma.com/file/AbC123/Old?node-id=1%3A23")).toBe("1:23");
    expect(parseNodeId("https://www.figma.com/board/AbC123/Jam?node-id=I1-23%3B4-56")).toBe("I1:23;4:56");

    expect(() => parseNodeId("https://www.figma.com/design/AbC123/Scratch")).toThrow("node-id");
    expect(() => parseNodeId("https://www.figma.com/design/AbC123/Scratch?node-id=")).toThrow("node-id");
    expect(() => parseNodeId("https://www.figma.com/design/AbC123/Scratch?node-id=bad")).toThrow(/not a valid/);
    expect(() => parseNodeId("https://evil.example/design/AbC123?node-id=1-23")).toThrow(/not a Figma file URL/);
    expect(() => parseNodeId("http://www.figma.com/design/AbC123/Scratch?node-id=1-23")).toThrow(
      /not a Figma file URL/,
    );
    expect(() => parseNodeId("https://www.figma.com/files?node-id=1-23")).toThrow(/not a Figma file URL/);

    for (const bad of ["", "   ", "abc", "1-2-3", "1:23:45", "-1:23", "1:23;"]) {
      expect(() => parseNodeId(bad)).toThrow();
    }
  });

  test("node arguments accept ids, layer links from the chosen file, and layer paths", () => {
    expect(nodeRef(" 1-23 ")).toBe("1:23");
    expect(nodeRef("https://www.figma.com/design/AbC123/Scratch?node-id=1-23", "AbC123")).toBe("1:23");
    expect(nodeRef("  Settings / Team  ")).toBe("Settings / Team");
    expect(nodeRef("Pricing/Pro")).toBe("Pricing/Pro");
    expect(() => nodeRef("https://www.figma.com/design/AbC123/Scratch?node-id=1-23", "Other9")).toThrow(
      /belongs to file/,
    );
    expect(() => nodeRef("https://example.com/Settings")).toThrow(/not a Figma file URL/);
    expect(() => nodeRef("   ")).toThrow(/layer path/);
  });
});

describe("CLI contract", () => {
  test("prints one JSON error object on failure and rejects bad commands, flags, and numbers", () => {
    const noBrowser = figdriver("audit", "--json");
    expect(noBrowser.status).toBe(1);
    expect(JSON.parse(noBrowser.stdout)).toMatchObject({ command: "audit", ok: false });

    for (const args of [
      ["__proto__", "--json"],
      ["audit", "--force", "--json"],
      ["audit", "--timeout", "10", "--json"],
      ["browser", "--json"],
      ["browser", "bogus", "--json"],
      ["browser", "stop", "--force", "--json"],
      ["import", "--json"],
      ["import", "bogus", "--json"],
      ["import", "capture", "tests/.never", "--viewport", "1440", "--json"],
      ["eval", "-e", "1+1", "--timeout", "0", "--json"],
      ["eval", "-e", "1+1", "--timeout", "-5", "--json"],
      ["eval", "-e", "1+1", "--timeout", "abc", "--json"],
      ["import", "run", "tests/.never", "--timeout", "Infinity", "--json"],
    ]) {
      const { stdout, status } = figdriver(...args);
      expect(status).toBe(1);
      expect(JSON.parse(stdout)).toMatchObject({ ok: false, error: expect.any(String) });
    }

    const dir = join(import.meta.dirname, ".never");
    expect(figdriver("import", "plugin", dir, "extra").status).toBe(1);
    expect(existsSync(dir)).toBe(false);
  });

  test("supports grouped browser --json, progressive --help, and validates eval/inspect/export flags", () => {
    const stopped = figdriver("browser", "stop", "--json");
    expect(stopped.status).toBe(0);
    expect(JSON.parse(stopped.stdout)).toEqual({
      command: "browser stop",
      ok: true,
      action: "not-running",
      warnings: [],
      files: [],
    });

    // Progressive help: root help stays concise and per-command help focuses on that leaf/group.
    const rootHelp = figdriver("--help");
    expect(rootHelp.status).toBe(0);
    expect(rootHelp.stdout.trim().split(/\s+/).length).toBeLessThanOrEqual(280);
    expect(rootHelp.stdout).not.toContain("  tree ");

    const evalHelp = figdriver("eval", "--help");
    expect(evalHelp.status).toBe(0);
    expect(evalHelp.stdout).toContain("fd.replaceText");
    expect(evalHelp.stdout).toContain("fd.setProps");
    expect(evalHelp.stdout).not.toContain("Web-to-Figma");

    const importHelp = figdriver("import", "--help");
    expect(importHelp.status).toBe(0);
    expect(importHelp.stdout).toContain("capture");
    expect(importHelp.stdout).toContain("plugin");

    const importRunHelp = figdriver("import", "run", "--help");
    expect(importRunHelp.status).toBe(0);
    expect(importRunHelp.stdout).toContain("Usage: figdriver import run");

    for (const [args, pattern] of [
      [["eval", "script.js", "-e", "1+1", "--json"], /not both/],
      [["eval", "-", "-e", "1+1", "--json"], /not both/],
      [["eval", "-", "--bundle", "--json"], /--bundle/],
      [["inspect", "--node", "1:23", "--selection", "--json"], /at most one/],
      [["inspect", "--node", "1:23", "--page", "Cover", "--json"], /at most one/],
      [["inspect", "--page", "Cover", "--selection", "--json"], /at most one/],
      [["inspect", "--node", "https://www.figma.com/design/AbC123/File", "--json"], /node-id/],
      [["export", "out", "--json"], /Name what to export/],
      [["export", "out", "--selection", "--node", "1:23", "--json"], /--selection/],
      [["export", "out", "1:23", "--selection", "--json"], /--selection/],
      [["export", "out", "1:23", "--node", "1:24", "--json"], /not both/],
      [["export", "out.png", "--page", "Cover", "--json"], /looks like a single file path/],
      [["export", "out.png", "--node", "1:23", "--node", "1:24", "--json"], /looks like a single file path/],
    ] as const) {
      const { stdout, status } = figdriver(...args);
      expect(status).toBe(1);
      expect(JSON.parse(stdout)).toMatchObject({ ok: false, error: expect.stringMatching(pattern) });
    }

    const emptyStdin = figdriverInput("   \n", "eval", "-", "--read-only", "--json");
    expect(emptyStdin.status).toBe(1);
    expect(JSON.parse(emptyStdin.stdout)).toMatchObject({
      command: "eval",
      ok: false,
      error: expect.stringMatching(/stdin/),
    });

    const validStdin = figdriverInput("1 + 1\n", "eval", "-", "--read-only", "--timeout", "120", "--json");
    expect(validStdin.status).toBe(1);
    expect(JSON.parse(validStdin.stdout)).toMatchObject({
      command: "eval",
      ok: false,
      error: expect.stringMatching(/No debugging browser on port 1/),
    });

    for (const args of [
      ["inspect", "--node", "1-23", "--json"],
      ["inspect", "--page", "Cover", "--wait", "--json"],
      ["doctor", "--wait", "--json"],
      ["eval", "-e", "1+1", "--read-only", "--wait", "--json"],
      ["export", "out", "--selection", "--json"],
      ["export", "out.png", "1-23", "--json"],
      ["export", "out.svg", "--node", "1-23", "--bounds", "layout", "--json"],
      ["browser", "screenshot", "out/tab.png", "--json"],
    ]) {
      const { stdout, status } = figdriver(...args);
      expect(status).toBe(1);
      expect(JSON.parse(stdout)).toMatchObject({
        ok: false,
        error: expect.stringMatching(/No debugging browser on port 1/),
      });
    }
  });

  test("validates find, tokens, and inspect --include flags before touching the browser", () => {
    const dir = mkdtempSync(join(tmpdir(), "fd-tokens-"));
    const tokens = join(dir, "tokens.css");
    const empty = join(dir, "empty.css");
    writeFileSync(tokens, ":root { --brand: #4f46e5; }\n");
    writeFileSync(empty, ":root { --font: Inter; }\n");

    try {
      for (const [args, pattern] of [
        [["find", "--json"], /at least one of --name/],
        [["find", "--name", "Card", "--under", "1:2", "--page", "Cover", "--json"], /at most one scope/],
        [["find", "--name", "Card", "--all-pages", "--page", "Cover", "--json"], /at most one scope/],
        [["find", "--name", "Card", "--all-pages", "--under", "1:2", "--json"], /at most one scope/],
        [["find", "--name", "Card", "--limit", "0", "--json"], /--limit takes a whole number above 0/],
        [["find", "--name", "Card", "--node", "1:2", "--json"], /find takes no --node/],
        [["inspect", "--node", "1:2", "--include", "prototype,bogus", "--json"], /--include takes .*"bogus"/],
        [["inspect", "--collection", "Brand", "--json"], /inspect takes no --collection/],
        [["tokens", "--json"], /Choose a tokens subcommand/],
        [["tokens", "sync", "x.css", "--json"], /Unknown subcommand/],
        [["tokens", "export", "--json"], /Name the tokens file/],
        [["tokens", "export", "out.css", "--format", "scss", "--json"], /--format takes css, tailwind, dtcg/],
        [["tokens", "export", "out.css", "--dry-run", "--json"], /tokens export takes no --dry-run/],
        [["tokens", "import", tokens, "--strict", "--json"], /tokens import takes no --strict/],
        [["tokens", "import", tokens, "--format", "tailwind", "--json"], /--format takes css, dtcg/],
        [["tokens", "import", join(dir, "missing.css"), "--json"], /No tokens file/],
        [["tokens", "import", empty, "--json"], /holds no color, dimension, or number tokens/],
        [["tokens", "export", "out.css", "--name", "x", "--json"], /tokens export takes no --name/],
      ] as const) {
        const { stdout, status } = figdriver(...args);
        expect(status).toBe(1);
        expect(JSON.parse(stdout)).toMatchObject({ ok: false, error: expect.stringMatching(pattern) });
      }

      for (const [expectedCmd, ...args] of [
        ["find", "find", "--type", "TEXT,INSTANCE", "--all-pages", "--limit", "5", "--json"],
        ["inspect", "inspect", "--node", "1:2", "--include", "all", "--expand-instances", "--json"],
        ["tokens export", "tokens", "export", join(dir, "out.json"), "--json"],
        ["tokens import", "tokens", "import", tokens, "--dry-run", "--json"],
        ["tokens import", "tokens", "import", tokens, "--file", "AbC123", "--json"],
      ]) {
        const { stdout, status } = figdriver(...args);
        expect(status).toBe(1);
        expect(JSON.parse(stdout)).toMatchObject({
          command: expectedCmd,
          ok: false,
          error: expect.stringMatching(/No debugging browser on port 1/),
        });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("import plugin bundles without executing the spec and keeps stdout clean under --json", () => {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-loud-"));

    try {
      writeFileSync(
        join(dir, "index.ts"),
        `import { importDesign } from "figdriver";\nconsole.log("spec ran");\nimportDesign({ name: "Loud" } as never);\nthrow new Error("spec ran");\n`,
      );
      const { stdout, status } = figdriver("import", "plugin", dir, "--json");
      expect(status).toBe(0);
      expect(JSON.parse(stdout)).toMatchObject({ command: "import plugin", ok: true });
      expect(readFileSync(join(dir, "out", `${basename(dir)}.js`), "utf8")).toContain("spec ran");
      expect(existsSync(join(dir, "out", "design.json"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("refuses a non-figdriver server on the debugging port", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("<!doctype html><p>a dev server</p>"),
    });

    try {
      const child = Bun.spawn(["bun", resolve(import.meta.dirname, "../cli/main.ts"), "audit", "--json"], {
        env: { ...process.env, CDP_PORT: String(server.port) },
        stdout: "pipe",
      });

      const out = await new Response(child.stdout).text();
      expect(await child.exited).toBe(1);
      expect(JSON.parse(out).error).toContain("not the figdriver browser");
    } finally {
      server.stop(true);
    }
  });

  test("separates current session from other active users in doctor status", () => {
    const me = { id: "u1", name: "Salma", sessionId: 10 };
    expect(otherUsers(me, [me])).toEqual([]);
    expect(otherUsers(me, [me, { id: "u1", name: "Salma", sessionId: 11 }])).toEqual(["Salma (another session)"]);
    expect(otherUsers(me, [me, { id: "u2", name: "Omar", sessionId: 12 }])).toEqual(["Omar"]);
    expect(
      otherUsers(me, [me, { id: "u1", name: "Salma", sessionId: 11 }, { id: "u2", name: "Omar", sessionId: 12 }]),
    ).toEqual(["Salma (another session)", "Omar"]);
    expect(otherUsers(me, null)).toBeNull();
  });

  test("tiles oversized reference screenshots and lints grid clashes and painted inline text", async () => {
    const calls: [number, number, number, number][] = [];

    const stitched = await captureScreenshot(
      async (x, y, width, height) => {
        calls.push([x, y, width, height]);
        const tile = new PNG({ width, height });
        const fill = y === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255];

        for (let o = 0; o < tile.data.length; o += 4) tile.data.set(fill, o);

        return PNG.sync.write(tile);
      },
      10,
      25,
      12,
    );

    expect(calls).toEqual([
      [0, 0, 10, 12],
      [0, 12, 10, 12],
      [0, 24, 10, 1],
    ]);

    const img = PNG.sync.read(stitched);
    expect([img.width, img.height]).toEqual([10, 25]);
    expect([...img.data.subarray(0, 3)]).toEqual([255, 0, 0]);
    expect([...img.data.subarray(4 * (15 * 10), 4 * (15 * 10) + 3)]).toEqual([0, 0, 255]);

    const clashSnap = page(
      frame("div", [0, 0, 200, 100], { display: "grid", gridCols: "100px 100px", gridRows: "100px" }, [
        frame("a", [0, 0, 100, 100]),
        frame("b", [0, 0, 100, 100]),
      ]),
    );

    expect(lint(clashSnap).some((w) => w.includes("overlapping items in the same cell"))).toBe(true);

    const inlineSnap = page(
      frame("p", [0, 0, 200, 40], {}, [
        words("#text", "hello "),
        frame("mark", [40, 0, 50, 20], { display: "inline", bg: "rgb(0, 255, 255)" }),
      ]),
    );

    expect(lint(inlineSnap).some((w) => w.includes("Painted inline element inside text"))).toBe(true);
  });

  test("lints only shadows it cannot read, multi-color SVGs, and negative margins on pseudo-elements", () => {
    const warned = (el: Parameters<typeof page>[0]) => lint(page(block("main", [el]), { ink: "#000000" }));
    const layered = "rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgba(0, 0, 0, 0.1) 0px 0px 0px 1px inset";
    expect(warned(block("div.card", [], { shadow: layered }))).toEqual([]);
    expect(warned(block("div.card", [], { shadow: "var(--x) 0px 1px 2px" }))[0]).toContain(
      "Shadow the importer cannot read",
    );

    const logo = { ...icon("M0 0"), svg: `<svg><path fill="#ff0000"></path><path fill="#0000ff"></path></svg>` };
    expect(warned(logo)[0]).toContain("imported as a vector frame");
    expect(warned(icon("M5 12h14"))).toEqual([]);

    const host = frame(
      "div",
      [0, 0, 100, 100],
      {},
      [],
      [{ which: "before", box: [0, 0, 10, 10], flow: false, style: { ...block("i").style, margin: [-4, 0, 0, 0] } }],
    );

    expect(warned(host)[0]).toMatch(/^Negative margin on a pseudo-element\..*: div::before$/);
  });

  test("generated sections select the intended siblings without matching nested utility classes or identical boxes", () => {
    const root = block("body", [
      block("div.screen.screen--home", [block("div.screen--home")]),
      block("div.screen.screen--settings"),
      block("div", [block("div")]),
      frame("next-route-announcer", [0, 100, 0, 0]),
      block("div"),
    ]);

    const spec = starterSpec(page(root));
    const rules = assignRules(spec, normalize(root));
    expect([...rules.assignments.values()].map((a) => a.rule.name)).toEqual([
      "Section/Home",
      "Section/Settings",
      "Section/Frame",
      "Section/Frame 2",
    ]);
    expect(rules.warnings).toEqual([]);
  });

  test("the starter's component rules match and value elements as the suggestions they are printed from", () => {
    const paint = { bg: "rgb(9, 9, 9)" };
    const slotted = (slot: string, el: El): El => ({ ...el, slot });

    const status = (label: string, path: string) =>
      slotted("badge", block("span", [icon(path), words("#text", label)], paint));

    const tag = (label: string) => slotted("badge", block("span", [words("#text", label)], paint));

    const menu = (label: string, pad: number) =>
      slotted("menu", flex("button.x", [words("span", label)], { pad: [pad, pad, pad, pad] }));

    const root = block("body", [
      block("main", [
        ...["Done", "In Process", "Done", "In Process"].map((label) =>
          status(label, label === "Done" ? "M1 1" : "M2 2"),
        ),
        ...["Cover", "Summary"].map(tag),
        ...[8, 8, 16, 16].map((pad, i) => menu(`Item ${i}`, pad)),
        ...["button.button--ghost", "button.button--ghost", "button"].map((cls, i) =>
          block(`a.${cls}`, [words("span", "Go")], { bg: `rgb(${i > 1 ? 99 : 0}, 0, 0)` }),
        ),
      ]),
      block("footer", []),
    ]);

    const assignedBy = (components: ImportSpec["components"]) => {
      const spec = { ...starterSpec(page(root)), components };
      const { assignments } = assignRules(spec, normalize(root));

      return [...assignments.values()].map((a) => `${a.rule.name} ${a.value}`.trim());
    };

    const printed = assignedBy(starterSpec(page(root)).components);
    expect(printed).toEqual(assignedBy(suggestComponents(normalize(root)).suggestions.map(ruleOf)));
    expect(printed).toEqual([
      "Section/Main",
      "Badge Status Done",
      "Badge Status In Process",
      "Badge Status Done",
      "Badge Status In Process",
      "Badge",
      "Badge",
      "Menu 8",
      "Menu 8",
      "Menu 16",
      "Menu 16",
      "Button Ghost",
      "Button Ghost",
      "Button Default",
      "Section/Footer",
    ]);
  });

  test("a capture of one element starts as one screen named after it", () => {
    const element = { ...block("div.flex.w-full"), slot: "app-shell" };
    const { screens, sections } = starterSpec({ ...page(block("body", [element])), viewport: [100, 100] });

    expect(screens).toBe(true);
    expect(sections.map((s) => s.name)).toEqual(["App Shell"]);
    expect(sections[0].match(element, block("body"))).toBe(true);
    expect(starterSpec(page(block("body", [element]))).screens).toBeUndefined();
  });

  test("a capture of the body itself is one screen, though its only child looks like it", () => {
    for (const tag of ["body", "html"]) {
      const element = block(`${tag}.flex`, [block("main.flex", [words("p", "Hi")])]);
      const spec = starterSpec({ ...page(block("body", [element])), viewport: [100, 100] });
      const sections = [...assignRules(spec, normalize(spec.snapshot.root)).occurrences.values()].flat();

      expect(sections.map((s) => s.el.tag)).toEqual([tag]);
    }
  });

  test("the starter's components keep clear of the names figdriver gives sections and the icon group", () => {
    const button = (label: string): El => ({
      ...block("button", [words("span", label)], { bg: "rgb(9, 9, 9)" }),
      slot: "section/Main",
    });

    const icons = () => block("div.icons", [icon("M1 1"), icon("M2 2")]);
    const root = block("body", [block("main", [button("A"), button("B"), icons(), icons()]), block("footer")]);

    const names = starterSpec(page(root)).components.map((c) => c.name);
    expect(names).toEqual(["Section Main", expect.any(String)]);
    expect(names).not.toContain("Icons");
  });

  test.skipIf(process.platform === "win32")("regenerating assets leaves a symlink target untouched", () => {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-assets-"));

    try {
      const original = join(dir, "original.ts");
      const generated = join(dir, "assets.gen.ts");
      writeFileSync(original, "keep me");
      symlinkSync(original, generated);
      writeAssets(dir);
      expect(readFileSync(original, "utf8")).toBe("keep me");
      expect(readFileSync(generated, "utf8")).toContain("export const images");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("assets.gen.ts exports captured stills as images and clips as videos, keyed by file name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-assets-"));

    try {
      for (const [file, bytes] of [
        ["img/hero.png", "png"],
        ["img/photo.jpg", "jpg"],
        ["video/canvas-video.webm", "webm"],
        ["video/intro.mp4", "mp4"],
        ["video/notes.txt", "txt"],
      ]) {
        mkdirSync(join(dir, "assets", file, ".."), { recursive: true });
        writeFileSync(join(dir, "assets", file), bytes);
      }

      writeAssets(dir);
      const { images, videos } = await import(join(dir, "assets.gen.ts"));
      const base64 = (s: string) => Buffer.from(s).toString("base64");
      expect(images).toEqual({ hero: base64("png"), photo: base64("jpg") });
      expect(videos).toEqual({ "canvas-video": base64("webm"), intro: base64("mp4") });
      expect(readFileSync(join(dir, "assets.gen.ts"), "utf8")).toContain(
        "export type VideoName = keyof typeof videos;",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("capture can read a CORS-enabled image when the page allows images but blocks fetch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-image-"));
    const image = new PNG({ width: 9, height: 8 });
    image.data.fill(255);

    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () =>
        new Response(PNG.sync.write(image), {
          headers: { "Content-Type": "image/png", "Access-Control-Allow-Origin": "*" },
        }),
    });

    try {
      const html = join(dir, "index.html");
      writeFileSync(
        html,
        `<!doctype html><meta http-equiv="Content-Security-Policy" content="connect-src 'none'"><img src="http://127.0.0.1:${server.port}/test.png">`,
      );
      const out = join(dir, "out");
      const result = await Bun.$`CDP_PORT=1 bun cli/main.ts import capture ${out} ${html} --json`.quiet().nothrow();

      if (result.exitCode && result.stderr.toString().includes("No Chromium-based browser found")) return;
      expect(result.exitCode).toBe(0);
      const { images, skippedImages } = result.json();
      expect(skippedImages).toEqual([]);
      expect(images).toHaveLength(1);
      expect(PNG.sync.read(readFileSync(images[0])).data).toEqual(image.data);
    } finally {
      server.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);

  test("piped CLI output includes the end of a multi-megabyte outline", async () => {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-output-"));

    try {
      const value = "x".repeat(5_000_000) + "end-of-token";
      const snapshot = page(block("body", [words("p", "Wide output")]), { large: value });
      writeFileSync(join(dir, "snapshot.json"), JSON.stringify(snapshot));
      const output = await Bun.$`bun cli/main.ts import outline ${dir}`.quiet();
      expect(output.text().trimEnd().endsWith("end-of-token")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("import capture inlines <use> sprites with the symbol's own paint and size", () => {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-capture-sprite-"));
    const html = join(dir, "index.html");
    const out = join(dir, "out");

    writeFileSync(
      html,
      `<!doctype html>
<html>
<body style="margin: 0; color: #ff0000">
  <svg width="0" height="0" style="position: absolute">
    <symbol id="check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12l5 5L20 6"/></symbol>
    <svg id="dot" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8"/></svg>
  </svg>
  <svg width="24" height="24"><use href="#check"/></svg>
  <svg width="24" height="24"><use href="#dot"/></svg>
</body>
</html>`,
    );

    try {
      const result = figdriver("import", "capture", out, html, "--json");

      if (result.status !== 0 && result.stderr.includes("No Chromium-based browser found")) return;
      expect(result.status).toBe(0);

      const snapshot: { root: { children: { box: number[]; svg?: string }[] } } = JSON.parse(
        readFileSync(join(out, "snapshot.json"), "utf8"),
      );

      const [check, dot] = snapshot.root.children.filter((c) => c.box[2] === 24).map((c) => c.svg ?? "");

      expect(check).toContain('<g fill="none" stroke="rgb(255, 0, 0)" stroke-width="2"><path');
      expect(dot).toMatch(/<svg [^>]*width="16" height="16"[^>]*><g><circle/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("a text cutout in an SVG mask retains its transparent glyphs", () => {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-cutout-"));
    const html = join(dir, "index.html");
    const out = join(dir, "out");
    writeFileSync(
      html,
      `<!doctype html><svg width="90" height="40">
      <defs><mask id="cut"><rect width="100%" height="100%" fill="white"/>
        <text x="10" y="28" style="font: bold 20px Arial" fill="black">Sign in</text>
      </mask></defs>
      <rect width="100%" height="100%" fill="white" mask="url(#cut)"/>
    </svg>`,
    );

    try {
      const result = figdriver("import", "capture", out, html, "--json");

      if (result.status !== 0 && result.stderr.includes("No Chromium-based browser found")) return;
      expect(result.status).toBe(0);
      const { images } = JSON.parse(result.stdout);
      expect(images).toHaveLength(1);
      const png = PNG.sync.read(readFileSync(images[0]));
      const alpha = png.data.filter((_, i) => i % 4 === 3);
      expect(alpha.filter((a) => a < 80).length).toBeGreaterThan(80);
      expect(alpha.filter((a) => a > 200).length).toBeGreaterThan(alpha.length / 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);

  test("import capture freezes CSS motion without waiting on an inactive scroll timeline", () => {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-capture-motion-"));
    const html = join(dir, "index.html");
    const out = join(dir, "out");

    writeFileSync(
      html,
      `<!doctype html>
<html>
<head><style>
  body { margin: 0; background: #ffffff; }
  div { width: 40px; height: 40px; margin-bottom: 20px; background: #000000; }
  @keyframes slide { to { transform: translateX(1000px); } }
  #marquee { animation: slide 2s linear infinite; }
  @keyframes fade { from { opacity: 0; } }
  #fade { animation: fade 0.3s; }
  @keyframes detect-scroll { to { --scrolled: 1; } }
  nav { overflow-x: auto; animation: detect-scroll linear both; animation-timeline: scroll(self x); }
  @media (max-width: 639px) {
    #fade { display: none; }
  }
</style></head>
<body><div id="marquee"></div><div id="fade"></div><nav></nav></body>
</html>`,
    );

    try {
      const result = figdriver("import", "capture", out, html, "--json");

      if (result.status !== 0 && result.stderr.includes("No Chromium-based browser found")) return;
      expect(result.status).toBe(0);

      const snapshot: { root: { children: { box: number[] }[] } } = JSON.parse(
        readFileSync(join(out, "snapshot.json"), "utf8"),
      );

      const shot = PNG.sync.read(readFileSync(join(out, "ref/page.png")));

      const centers = snapshot.root.children.slice(0, 2).map(({ box: [x, y, w, h] }) => {
        const i = (Math.round(y + h / 2) * shot.width + Math.round(x + w / 2)) * 4;

        return [...shot.data.subarray(i, i + 3)];
      });

      expect(centers).toEqual([
        [0, 0, 0],
        [0, 0, 0],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("import capture preserves static WebGL, records moving and motion-gated canvases, and treats transparent oklch() as clear", () => {
    const dir = mkdtempSync(join(tmpdir(), "figdriver-capture-media-"));
    const html = join(dir, "index.html");
    const out = join(dir, "out");

    writeFileSync(
      html,
      `<!doctype html>
<html>
<head><style>
  body { margin: 0; background: #111827; }
  canvas { display: block; width: 120px; height: 80px; }
  #rm-canvas { background: #1e293b; }
  .note { width: 120px; height: 40px; background: oklch(0.5 0.2 240 / 0); color: #ffffff; }
</style></head>
<body>
  <canvas id="static-gl" width="120" height="80"></canvas>
  <canvas id="anim-gl" width="120" height="80"></canvas>
  <canvas id="rm-canvas" width="120" height="80"></canvas>
  <div class="note"><span>Hello</span></div>
  <div class="logo"><a style="display: contents" href="#"><svg width="24" height="24" viewBox="0 0 24 24"><path fill="oklch(0.623 0.214 259.815)" d="M0 0h24v24H0z"/></svg></a></div>
  <script>
    const gl1 = document.getElementById("static-gl").getContext("webgl2");
    gl1.clearColor(0.2, 0.8, 0.4, 1);
    gl1.clear(gl1.COLOR_BUFFER_BIT);

    const gl2 = document.getElementById("anim-gl").getContext("webgl2");
    let t = 0;
    function loop2() {
      t += 0.05;
      gl2.clearColor((Math.sin(t) + 1) / 2, 0.2, 0.8, 1);
      gl2.clear(gl2.COLOR_BUFFER_BIT);
      requestAnimationFrame(loop2);
    }
    loop2();

    const rm = document.getElementById("rm-canvas").getContext("2d");
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    function loop3() {
      if (!mq.matches) {
        rm.clearRect(0, 0, 120, 80);
        rm.fillStyle = "#f43f5e";
        rm.fillRect((frame++ % 16) * 6, 20, 20, 40);
      }
      requestAnimationFrame(loop3);
    }
    loop3();
  </script>
</body>
</html>`,
    );

    try {
      const result = figdriver("import", "capture", out, html, "--json");

      if (result.status !== 0 && result.stderr.includes("No Chromium-based browser found")) return;
      expect(result.status).toBe(0);

      const parsed: { ok: boolean; images: string[]; videos: string[]; skippedImages: unknown[] } = JSON.parse(
        result.stdout,
      );

      expect(parsed.ok).toBe(true);
      expect(parsed.images).toHaveLength(3);
      expect(parsed.skippedImages).toEqual([]);

      const snapshot: {
        root: {
          children: { tag: string; kind: string; image?: string; video?: string; children?: { kind: string }[] }[];
        };
        assets: Record<string, { mime: string }>;
      } = JSON.parse(readFileSync(join(out, "snapshot.json"), "utf8"));

      expect(snapshot.root.children.map((c) => [c.tag, c.kind, Boolean(c.image), Boolean(c.video)])).toEqual([
        ["canvas", "image", true, false],
        ["canvas", "image", true, true],
        ["canvas", "image", true, true],
        ["div", "text", false, false],
        ["div", "frame", false, false],
      ]);
      expect(parsed.videos).toHaveLength(2);
      expect(snapshot.root.children[4].children?.map((c) => c.kind)).toEqual(["svg"]);
      expect(Object.keys(snapshot.assets)).toHaveLength(5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test("parity composites a rebuilt section's clear parts over the color it sat on in the page", () => {
    const solid = (w: number, h: number, rgba: number[]) => {
      const png = new PNG({ width: w, height: h });

      for (let o = 0; o < png.data.length; o += 4) png.data.set(rgba, o);

      return png;
    };

    const dark = solid(10, 10, [11, 27, 43, 255]);
    const clear = solid(10, 10, [0, 0, 0, 0]);
    expect(compareSection(dark, [0, 0, 10, 10], clear).mismatch).toBe(1);
    expect(compareSection(dark, [0, 0, 10, 10], clear, "#0b1b2b").mismatch).toBe(0);
  });

  test("disambiguates colliding screen filenames with node ids", () => {
    expect(
      screenFiles("out", [
        { name: "Home", id: "1:2" },
        { name: "home!", id: "3:4" },
        { name: "Pricing", id: "5:6" },
      ]),
    ).toEqual(["out/home-1-2.png", "out/home-3-4.png", "out/pricing.png"]);
    expect(
      new Set(
        screenFiles("out", [
          { name: "Home", id: "1:2" },
          { name: "Home", id: "1:3" },
          { name: "Home 1 2", id: "4:5" },
        ]),
      ).size,
    ).toBe(3);
  });

  test("handles missing eval files cleanly, zero-size parity sections, circular variable aliases, and CLI/docs parity", () => {
    const missing = figdriver("eval", "./does-not-exist-figdriver.js", "--json");
    expect(missing.status).toBe(1);
    expect(JSON.parse(missing.stdout)).toMatchObject({
      command: "eval",
      ok: false,
      error: expect.stringMatching(/No script file/),
    });

    const empty = new PNG({ width: 0, height: 0 });
    const zero = compareSection(empty, [0, 0, 0, 0], empty);
    expect(zero.mismatch).toBe(0);
    expect(zero.compared).toEqual([0, 0]);

    const cyclic = variableColors(
      [
        {
          id: "a",
          variableCollectionId: "c",
          resolvedType: "COLOR",
          valuesByMode: { m: { type: "VARIABLE_ALIAS", id: "b" } },
        },
        {
          id: "b",
          variableCollectionId: "c",
          resolvedType: "COLOR",
          valuesByMode: { m: { type: "VARIABLE_ALIAS", id: "a" } },
        },
      ],
      new Set(["c"]),
    );

    expect(cyclic.size).toBe(0);

    const root = resolve(import.meta.dirname, "..");
    const helpText = usage();
    const reference = readFileSync(join(root, "docs/commands.md"), "utf8");

    const skillDocs = [
      readFileSync(join(root, "skills/figdriver/SKILL.md"), "utf8"),
      readFileSync(join(root, "skills/figdriver/references/import.md"), "utf8"),
    ].join("\n");

    for (const [cmd, entry] of Object.entries(COMMANDS)) {
      expect(helpText).toContain(`  ${cmd}`);
      expect(reference).toContain(`\`${cmd}\``);
      expect(skillDocs).toContain(cmd);

      if (entry.kind === "group") {
        const groupHelp = usage([cmd]);

        for (const sub of Object.keys(entry.subcommands)) {
          expect(groupHelp).toContain(`  ${sub}`);
          expect(usage([cmd, sub])).toContain(`Usage: figdriver ${cmd} ${sub}`);
        }
      } else {
        expect(usage([cmd])).toContain(`Usage: figdriver ${cmd}`);
      }
    }
  });
});

describe("CLI docs and usage parity", () => {
  const commands = new Map<string, CommandEntry>(Object.entries(COMMANDS));

  test("every command and subcommand the docs and package entrypoints name exists", () => {
    const root = resolve(import.meta.dirname, "..");

    const skills = readdirSync(join(root, "skills/figdriver"), { recursive: true, encoding: "utf8" }).flatMap((f) =>
      f.endsWith(".md") ? [join("skills/figdriver", f)] : [],
    );

    const missing: string[] = [];

    for (const file of [
      "README.md",
      "docs/commands.md",
      "AGENTS.md",
      "CONTRIBUTING.md",
      "index.js",
      "index.d.ts",
      ...skills,
    ]) {
      const text = readFileSync(join(root, file), "utf8");

      for (const [named, cmd, sub] of text.matchAll(/(?:npx |`)figdriver ([a-z][\w-]*)(?: ([a-z][\w-]*))?/g)) {
        const entry = commands.get(cmd);

        if (!entry || (entry.kind === "group" && sub !== undefined && !(sub in entry.subcommands)))
          missing.push(`${file}: ${named}`);
      }
    }

    const claudeSettings: { permissions?: { allow?: string[] } } = JSON.parse(
      readFileSync(join(root, ".claude/settings.json"), "utf8"),
    );

    for (const rule of claudeSettings.permissions?.allow ?? []) {
      const match = rule.match(
        /^Bash\(bun (?:cli\/main\.ts|figdriver|run --silent figdriver) ([a-z][\w-]*)(?: ([a-z][\w-]*))?/,
      );

      if (!match) continue;
      const [, cmd, sub] = match;

      if (cmd === "tree") continue;
      const entry = commands.get(cmd);

      if (!entry || (entry.kind === "group" && sub !== undefined && !(sub in entry.subcommands)))
        missing.push(`.claude/settings.json: ${rule}`);
    }

    expect(missing).toEqual([]);
  });

  test("every leaf command's usage line names exactly the flags it accepts", () => {
    const leaves = [...commands].flatMap(([name, entry]) =>
      entry.kind === "group"
        ? Object.entries(entry.subcommands).map(([sub, leaf]) => ({ name: `${name} ${sub}`, leaf }))
        : [{ name, leaf: entry }],
    );

    for (const { name, leaf } of leaves) {
      // `-e` is eval's short form of --expression; usage lines spell out every other flag, the shared --file, --wait and --json too.
      const named = [...leaf.args.matchAll(/(?<![\w-])--?([a-z][\w-]*)/g)].map(([flag, word]) =>
        flag === "-e" ? "expression" : word,
      );

      expect({ name, flags: [...new Set(named)].sort() }).toEqual({ name, flags: [...leaf.flags].sort() });
    }
  });
});

describe("Grouped CLI flags", () => {
  test("validates export, audit, parity, import, and browser flags before touching the browser", () => {
    const dir = mkdtempSync(join(tmpdir(), "fd-flags-"));
    const notPng = join(dir, "ref.txt");
    writeFileSync(notPng, "not a png");

    try {
      for (const [expectedCmd, args, pattern] of [
        ["export", ["export", "out.png", "1:23", "--format", "gif"], /--format takes png, svg, pdf, jpg, not "gif"/],
        ["export", ["export", "out.png", "1:23", "--format", "svg"], /ends in \.png, but --format is svg/],
        ["export", ["export", "out.svg", "1:23", "--scale", "2"], /--scale sizes png and jpg exports/],
        [
          "export",
          ["export", "out", "--page", "Cover", "--node", "1:2"],
          /one of a node id, --node, --selection, --page, or --screens/,
        ],
        ["export", ["export", "out", "--page", "Cover", "--selection"], /one of a node id/],
        ["export", ["export", "out", "--screens", "--page", "Cover"], /one of a node id/],
        ["export", ["export", "out", "1:2", "--bounds", "edge"], /--bounds takes render or layout, not "edge"/],
        ["export", ["export", "out", "--format", "webp", "--screens"], /--format takes png, svg, pdf, jpg/],
        ["export", ["export", "out", "--format", "pdf", "--scale", "2", "--screens"], /--scale sizes png and jpg/],
        ["export", ["export", "out", "--screens", "--images"], /--images extracts original image fills/],
        [
          "export",
          ["export", "out", "1:2", "--images", "--format", "png"],
          /leave out --format, --scale, and --bounds/,
        ],
        ["export", ["export", "out", "1:2", "--images", "--scale", "2"], /leave out --format, --scale, and --bounds/],
        [
          "export",
          ["export", "out", "1:2", "--images", "--bounds", "layout"],
          /leave out --format, --scale, and --bounds/,
        ],
        ["export", ["export", "out.png", "1:2", "--images"], /--images writes a folder/],
        [
          "inspect",
          ["inspect", "--node", "1:2", "--compact", "--expand-instances"],
          /Pass either --compact .* or --expand-instances, not both/,
        ],
        ["audit", ["audit", "--ruleset", "strict"], /--ruleset takes run or authored/],
        ["audit", ["audit", "dir"], /audit takes no arguments/],
        ["import audit", ["import", "audit", "--page", "Cover"], /import audit takes no --page/],
        ["parity", ["parity", "1:2"], /Pass both a node id and a reference PNG/],
        [
          "parity",
          ["parity", "1:2", "r.png", "--max-mismatch", "101"],
          /--max-mismatch takes a percentage from 0 to 100/,
        ],
        ["parity", ["parity", "1:2", "r.png", "--max-mismatch=-1"], /--max-mismatch takes a percentage/],
        ["parity", ["parity", "1:2", join(dir, "missing.png")], /No reference image/],
        ["parity", ["parity", "1:2", notPng], /is not a PNG/],
        ["parity", ["parity", "bad", notPng], /not a valid/],
        ["import parity", ["import", "parity", "dir", "--max-local-mismatch", "101"], /percentage/],
        ["inspect", ["inspect", "--node", "1:2", "--offset", "1"], /requires --compact/],
        ["inspect", ["inspect", "--node", "1:2", "--compact", "--offset", "0.5"], /whole number/],
        ["import parity", ["import", "parity", "dir", "--out", "x"], /import parity takes no --out/],
        ["import parity", ["import", "parity", "dir", "--bounds", "layout"], /import parity takes no --bounds/],
        [
          "import capture",
          ["import", "capture", "tests/.never", "--viewport", "1440x900,1440x900"],
          /lists 1440x900 twice/,
        ],
        [
          "import capture",
          ["import", "capture", "tests/.never", "--viewport", "1440x900,390"],
          /--viewport takes WIDTHxHEIGHT or a comma-separated list/,
        ],
        [
          "import capture",
          ["import", "capture", "tests/.never", "--viewport", "1440x900,390x844"],
          /Several --viewport sizes need a URL/,
        ],
        [
          "import capture",
          ["import", "capture", "tests/.never", "https://example.com", "--embed", "1:2"],
          /--embed names a Figma Make embed/,
        ],
        ["import capture", ["import", "capture", "tests/.never", "--embed", "bad"], /not a valid/],
        ["browser open", ["browser", "open", "--new-window"], /--new-window opens a URL/],
        ["browser open", ["browser", "open", "BareFileKey"], /full URL/],
        ["browser tabs", ["browser", "tabs", "--new-window"], /browser tabs takes no --new-window/],
        ["browser screenshot", ["browser", "screenshot"], /Name the PNG file/],
      ] as const) {
        const { stdout, status } = figdriver(...args, "--json");
        expect(status).toBe(1);
        expect(JSON.parse(stdout)).toMatchObject({
          command: expectedCmd,
          ok: false,
          error: expect.stringMatching(pattern),
        });
      }

      const ref = join(dir, "ref.png");
      writeFileSync(ref, PNG.sync.write(new PNG({ width: 2, height: 2 })));

      for (const [expectedCmd, args] of [
        ["export", ["export", join(dir, "shots"), "--page", "Cover", "--format", "svg", "--bounds", "layout"]],
        ["export", ["export", join(dir, "frame.pdf"), "1:23"]],
        ["export", ["export", join(dir, "out"), "--screens", "--format", "jpg", "--scale", "2", "--bounds", "layout"]],
        ["export", ["export", join(dir, "assets"), "1:23", "--images"]],
        ["inspect", ["inspect", "--node", "1:23", "--compact"]],
        ["audit", ["audit", "--page", "Cover", "--ruleset", "run"]],
        ["parity", ["parity", "1-2", ref, "--max-mismatch", "1.5", "--bounds", "render"]],
        ["import capture", ["import", "capture", join(dir, "make"), "--embed", "1-2"]],
        ["browser tabs", ["browser", "tabs"]],
        ["browser close", ["browser", "close", "--duplicates"]],
      ] as const) {
        const { stdout, status } = figdriver(...args, "--json");
        expect(status).toBe(1);
        expect(JSON.parse(stdout)).toMatchObject({
          command: expectedCmd,
          ok: false,
          error: expect.stringMatching(/No debugging browser on port 1/),
        });
      }

      expect(existsSync(join(dir, "make"))).toBe(false);
      expect(existsSync(join(import.meta.dirname, ".never"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("capture reads one or several viewports, and an embed is matched to the iframe drawn over it", () => {
    expect(viewportsOf("1440x900")).toEqual([[1440, 900]]);
    expect(viewportsOf("1440x900,768x900,390x844")).toEqual([
      [1440, 900],
      [768, 900],
      [390, 844],
    ]);

    const embed = { x: 0.5, y: 0.1, w: 0.3, h: 0.4 };
    const elsewhere = { x: 0, y: 0, w: 0.2, h: 0.2 };
    const partly = { x: 0.6, y: 0.2, w: 0.3, h: 0.4 };
    const exact = { x: 0.49, y: 0.1, w: 0.31, h: 0.4 };
    expect(bestOverlap(embed, [elsewhere, partly, exact])).toBe(2);
    expect(bestOverlap(embed, [elsewhere])).toBe(-1);
    expect(bestOverlap(embed, [])).toBe(-1);
  });

  for (const [spec, expected] of [
    ['{ name: "Deck", slides: true }', ["figma", "slides"]],
    ['{ name: "Page", slides: false }', ["figma"]],
    ['{ name: "Page" }', ["figma"]],
  ] as const) {
    test(`import plugin selects editors for ${spec}`, () => {
      const dir = mkdtempSync(join(tmpdir(), "figdriver-slides-"));

      try {
        writeFileSync(
          join(dir, "index.ts"),
          `import { importDesign } from "figdriver";\nimportDesign(${spec} as never);\n`,
        );
        const { stdout, status } = figdriver("import", "plugin", dir);
        expect(status).toBe(0);
        const path = join(dir, "out", "plugin", "manifest.json");
        expect(stdout).toContain(path);
        const manifest = JSON.parse(readFileSync(path, "utf8"));
        expect(manifest.editorType).toEqual(expected);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 30_000);
  }
});

describe("parity verdicts", () => {
  const file = { name: "Scratch", key: "AbC123", url: "https://www.figma.com/design/AbC123/Scratch" };
  const page = { name: "Page 1", id: "0:1" };

  const solid = (w: number, h: number, rgba: number[]) => {
    const png = new PNG({ width: w, height: h });

    for (let o = 0; o < png.data.length; o += 4) png.data.set(rgba, o);

    return png;
  };

  // A 10×10 blue image with its top two rows painted red, so 20% of it differs from plain blue.
  const striped = () => {
    const png = solid(10, 10, [0, 0, 255, 255]);

    for (let o = 0; o < 4 * 20; o += 4) png.data.set([255, 0, 0, 255], o);

    return png;
  };

  const encode = (png: PNG) => PNG.sync.write(png).toString("base64");

  test("parity preserves unrelated files and its reference in an existing output directory", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fd-shared-"));
    const reference = join(dir, "ref.png");
    const before = PNG.sync.write(striped());
    writeFileSync(reference, before);
    mkdirSync(join(dir, "notes"));
    writeFileSync(join(dir, "notes", "history"), "keep");

    try {
      const load = async () =>
        [file, page, { name: "Hero", id: "1:2", data: encode(striped()), format: "png" }] as const;

      const report = await runNodeParity("1:2", reference, dir, {}, load, () => {});
      expect(readFileSync(join(dir, "notes", "history"), "utf8")).toBe("keep");
      expect(readFileSync(reference).equals(before)).toBe(true);
      await expect(runNodeParity("1:2", report.files[0], dir, {}, load, () => {})).rejects.toThrow(/reference/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a missing button fails a local limit even if the full frame passes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fd-button-"));
    const reference = join(dir, "ref.png");
    const src = solid(640, 480, [255, 255, 255, 255]);
    const blank = encode(src);
    PNG.bitblt(solid(96, 36, [0, 0, 0, 255]), src, 0, 0, 96, 36, 113, 79);
    writeFileSync(reference, PNG.sync.write(src));

    try {
      const load = async () => [file, page, { name: "CTA", id: "1:2", data: blank, format: "png" }] as const;

      const result = await runNodeParity(
        "1:2",
        reference,
        dir,
        { maxMismatch: 2, maxLocalMismatch: 50 },
        load,
        () => {},
      );

      expect(result.sections[0].mismatch).toBeLessThan(0.02);
      expect(result).toMatchObject({ ok: false, code: "PARITY_FAILED" });
      expect(result.sections[0].hotspot).toEqual({ x: 113, y: 79, width: 32, height: 32, mismatch: 1 });
      expect(result.warnings.join(" ")).toContain("--max-local-mismatch");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("parity accepts an exact percentage limit for both the full image and the local window", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fd-parity-limit-"));
    const reference = join(dir, "ref.png");
    const image = solid(10, 10, [0, 0, 0, 255]);

    try {
      writeFileSync(reference, PNG.sync.write(image));
      image.data.fill(255, 0, 7 * 4);

      const load = async () => [file, page, { name: "Badge", id: "1:2", data: encode(image), format: "png" }] as const;

      const limits = { maxMismatch: 7, maxLocalMismatch: 7 };
      const result = await runNodeParity("1:2", reference, dir, limits, load, () => {});
      expect(result.ok).toBe(true);
      expect(result.warnings).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("parity fails past --max-mismatch, passes within it, and warns when the sizes differ", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fd-parity-node-"));
    const reference = join(dir, "ref.png");
    writeFileSync(reference, PNG.sync.write(solid(10, 10, [0, 0, 255, 255])));
    const quiet = () => {};

    const shot = (png: PNG) => async () =>
      [file, page, { name: "Hero", id: "1:2", data: encode(png), format: "png" as const }] as const;

    try {
      const strict = await runNodeParity(
        "1:2",
        reference,
        join(dir, "out"),
        { maxMismatch: 10 },
        shot(striped()),
        quiet,
      );

      expect(strict).toMatchObject({
        ok: false,
        code: "PARITY_FAILED",
        node: "1:2",
        design: null,
        build: null,
        maxMismatch: 10,
      });
      expect(strict).toMatchObject({ mismatchUnit: "fraction", thresholdUnit: "percent" });
      expect(strict.sections[0].mismatch).toBeCloseTo(0.2);
      expect(strict.warnings.join("\n")).toMatch(
        /1 of 1 sections differ by more than --max-mismatch 10%: Hero 20\.00%/,
      );
      expect(existsSync(strict.sections[0].file)).toBe(true);

      const loose = await runNodeParity(
        "1:2",
        reference,
        join(dir, "out"),
        { maxMismatch: 25 },
        shot(striped()),
        quiet,
      );

      expect(loose.ok).toBe(true);
      expect(loose.warnings).toEqual([]);

      const unchecked = await runNodeParity("1:2", reference, join(dir, "out"), {}, shot(striped()), quiet);
      expect(unchecked).toMatchObject({ ok: true, maxMismatch: null });

      const taller = await runNodeParity(
        "1:2",
        reference,
        join(dir, "out"),
        {},
        shot(solid(10, 12, [0, 0, 255, 255])),
        quiet,
      );

      expect(taller.sections[0]).toMatchObject({ source: [10, 10], rebuilt: [10, 12] });
      expect(taller.warnings).toEqual([
        expect.stringMatching(/Hero \(1:2\) is 10×12 in Figma but 10×10 in the reference/),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a design's parity applies --max-mismatch to every section", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fd-parity-dir-"));
    mkdirSync(join(dir, "ref"));
    writeFileSync(join(dir, "ref", "page.png"), PNG.sync.write(solid(10, 20, [0, 0, 255, 255])));
    const build = { name: "Landing", file: file.key, page, owner: "Landing", nodes: ["1:1"] };

    const shots: SectionShot[] = [
      { name: "Section/Hero", id: "1:2", box: [0, 0, 10, 10], png: encode(solid(10, 10, [0, 0, 255, 255])) },
      { name: "Section/Footer", id: "1:3", box: [0, 10, 10, 10], png: encode(striped()) },
    ];

    const sections = async () => [file, page, shots] as const;

    try {
      const result = await runParity(dir, build, sections, { maxMismatch: 5 }, () => {});
      expect(result).toMatchObject({ ok: false, code: "PARITY_FAILED" });
      expect(result.sections.map((p) => p.mismatch)).toEqual([0, 0.2]);
      expect(result.warnings).toEqual([expect.stringMatching(/1 of 2 sections .* Section\/Footer 20\.00%/)]);
      expect(result.files).toEqual([`${dir}/out/parity/1-hero.png`, `${dir}/out/parity/2-footer.png`]);
      expect((await runParity(dir, build, sections, { maxMismatch: 20, maxLocalMismatch: 20 }, () => {})).ok).toBe(
        true,
      );
      const local = await runParity(dir, build, sections, { maxLocalMismatch: 19 }, () => {});
      expect(local.ok).toBe(false);
      expect(local.warnings).toEqual([expect.stringMatching(/Section\/Footer .*--max-local-mismatch/)]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("screen files take the export format's extension", () => {
    expect(screenFiles("out", [{ name: "Cover", id: "1:2" }], "svg")).toEqual(["out/cover.svg"]);
  });
});

test("a custom inspection budget selects compact output and validates the range before connecting", async () => {
  for (const budget of ["0", "1.5", "49", "2KiB"]) {
    const run = await Bun.$`CDP_PORT=1 bun cli/main.ts inspect --node 1:2 --budget-kib ${budget} --json`
      .quiet()
      .nothrow();

    expect(run.json()).toMatchObject({ code: "INVALID_ARGUMENT", error: expect.stringMatching(/1.*48/) });
  }

  for (const args of [["--expand-instances"], ["--offset", "1"]]) {
    const run = await Bun.$`CDP_PORT=1 bun cli/main.ts inspect --node 1:2 --budget-kib 1 ${args} --json`
      .quiet()
      .nothrow();

    expect(run.json().code).toBe(args[0] === "--offset" ? "BROWSER_UNAVAILABLE" : "INVALID_ARGUMENT");
  }
});

test("read commands accept a layer link from the target file and refuse one from another", async () => {
  const link = "https://www.figma.com/design/AbC123/Scratch?node-id=1-23";

  for (const args of [
    ["inspect", "--node", link],
    ["find", "--under", link, "--type", "TEXT"],
    ["export", "out.png", link],
  ]) {
    for (const [file, code] of [
      ["AbC123", "BROWSER_UNAVAILABLE"],
      ["Other9", "FILE_MISMATCH"],
    ]) {
      const run = await Bun.$`CDP_PORT=1 bun cli/main.ts ${args} --file ${file} --json`.quiet().nothrow();
      expect([args[0], run.json().code]).toEqual([args[0], code]);
    }

    const { FIGDRIVER_FILE: _, ...env } = process.env;

    const inferred = await Bun.$`bun cli/main.ts ${args} --json`
      .env({ ...env, CDP_PORT: "1" })
      .quiet()
      .nothrow();

    expect([args[0], inferred.json().code]).toEqual([args[0], "BROWSER_UNAVAILABLE"]);
  }
});

test("invalid command arguments give a command-specific recovery hint", () => {
  for (const args of [
    ["export", "sample.png", "--selection", "--images"],
    ["parity", "1:2"],
    ["snapshot"],
    ["verify"],
    ["diff"],
    ["eval", "--bundle", "-"],
    ["tokens", "export", "vars.css", "--format", "invalid"],
    ["import", "run"],
  ]) {
    const { stdout, status } = figdriver(...args, "--json");
    expect(status).toBe(1);
    const result = JSON.parse(stdout);
    expect(result).toMatchObject({ code: "INVALID_ARGUMENT", next: `figdriver ${result.command} --help` });
  }
});
