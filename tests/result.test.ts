import { describe, expect, mock, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { auditReport, screenFiles, type Audit } from "../cli/result";
import { starter } from "../cli/starter";
import { normalize } from "../src/core/layout";
import type { Snapshot } from "../src/core/snapshot";
import { assignRules, type ImportSpec } from "../src/core/spec";
import { frame, page, words } from "./fixture";

const figwright = (...args: string[]) =>
  spawnSync("bun", [resolve(import.meta.dirname, "../cli/main.ts"), ...args], {
    encoding: "utf8",
    env: { ...process.env, CDP_PORT: "1" },
  });

describe("--json", () => {
  test("a failure prints one JSON object on stdout with the reason, and exits 1", () => {
    const { stdout, status } = figwright("audit", "--json");
    expect(status).toBe(1);
    expect(JSON.parse(stdout)).toEqual({
      command: "audit",
      ok: false,
      error: expect.stringContaining("No debugging browser on port 1"),
    });
  });

  test("a build never runs the spec, so a spec that prints and throws still bundles, and stdout holds only the result", () => {
    const dir = mkdtempSync(join(import.meta.dirname, ".loud-"));

    try {
      writeFileSync(
        join(dir, "index.ts"),
        `import { importDesign } from "figwright";\nconsole.log("spec ran");\nimportDesign({ name: "Loud" } as never);\nthrow new Error("spec ran");\n`,
      );
      const { stdout, status } = figwright("build", dir, "--json");
      expect(status).toBe(0);
      expect(JSON.parse(stdout)).toMatchObject({ command: "build", ok: true });
      expect(readFileSync(join(dir, "out", `${basename(dir)}.js`), "utf8")).toContain("spec ran");
      expect(existsSync(join(dir, "out", "design.json"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test.each([
    [["nope", "--json"], "nope", "Unknown command"],
    [["--json"], "", "Name a command"],
    [["audit", "--bogus", "--json"], "audit", "Unknown option '--bogus'"],
    [["audit", "--force", "--json"], "audit", "audit takes no --force"],
    [["__proto__", "--json"], "__proto__", "Unknown command"],
    [["--help", "--json"], "", "Run it without --json"],
    [["audit", "tests", "--json"], "audit", "figwright run tests"],
    [["doctor", "extra", "--json"], "doctor", "doctor takes no arguments, and got 1"],
    [["inspect", "--depth", "x", "--json"], "inspect", '--depth takes a whole number, such as 3, not "x"'],
    [["export", "--scale", "0", "--json"], "export", "--scale takes a number above 0"],
    [["capture", "tests/.never", "--viewport", "1440", "--json"], "capture", "--viewport takes WIDTHxHEIGHT"],
  ])("figwright %j prints the error object and exits 1", (args, command, error) => {
    const { stdout, status } = figwright(...args);
    expect(status).toBe(1);
    expect(JSON.parse(stdout)).toEqual({ command, ok: false, error: expect.stringContaining(error) });
  });
});

describe("the command line", () => {
  test("an extra argument fails before the command does anything", () => {
    const dir = join(import.meta.dirname, ".never");
    expect(figwright("example", dir, "extra").status).toBe(1);
    expect(existsSync(dir)).toBe(false);
  });

  test("refuses a debugging port that some other program answers on, before sending it anything", async () => {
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
      expect(JSON.parse(out).error).toContain("not the figwright browser");
    } finally {
      server.stop(true);
    }
  });

  test("bundles a dependency whose browser map replaces its Node entry", () => {
    const dir = mkdtempSync(join(import.meta.dirname, ".mapped-"));

    try {
      const files = {
        "node_modules/mapped/package.json": JSON.stringify({
          main: "./node.js",
          browser: { "./node.js": "./browser.js", fs: false },
        }),
        "node_modules/mapped/node.js": `import "node:fs";\nexport const where = "node";\n`,
        "node_modules/mapped/browser.js": `import "fs";\nexport const where = "the browser entry";\n`,
        "index.ts": `import { where } from "mapped";\nconsole.log(where);\n`,
      };

      for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(dir, path, ".."), { recursive: true });
        writeFileSync(join(dir, path), text);
      }

      const { stdout, status } = figwright("build", dir, "--json");
      expect(JSON.parse(stdout)).toMatchObject({ command: "build", ok: true });
      expect(status).toBe(0);
      expect(readFileSync(join(dir, "out", `${basename(dir)}.js`), "utf8")).toContain("the browser entry");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("audit", () => {
  const audit = (owners: string[], framesWithoutAutoLayout: string[] = []): Audit => ({
    owners,
    frames: 1,
    texts: 0,
    instances: 0,
    problems: { framesWithoutAutoLayout, textsWithoutStyle: [], detachedInstances: [], rawPaintsOnTokenColors: [] },
    rawPaints: { translucentTokenColors: 0, offToken: 0, offTokenColors: [] },
  });

  test("of a named design with no output fails instead of reading as clean, of a file with nothing built finds nothing, and is clean only when every problem list is empty", () => {
    expect(() => auditReport(audit([]), "landing")).toThrow('no output of the design "landing"');
    expect(auditReport(audit([]), null)).toMatchObject({ found: false, clean: true });
    expect(auditReport(audit(["Landing"], ["Hero › Row"]), "landing").clean).toBe(false);
    expect(auditReport(audit(["Landing"]), "landing").clean).toBe(true);
  });
});

describe("screen files", () => {
  test("screens whose names slug alike each get their node id, so none overwrites another, even one whose name slugs like another's name and id", () => {
    const files = screenFiles("out", [
      { name: "Home", id: "1:2" },
      { name: "home!", id: "3:4" },
      { name: "Pricing", id: "5:6" },
    ]);

    expect(files).toEqual(["out/home-1-2.png", "out/home-3-4.png", "out/pricing.png"]);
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
});

describe("starter spec", () => {
  /** Runs the generated index.ts with the engine replaced by a stub, and returns the spec it passes to importDesign. */
  async function specOf(snapshot: Snapshot) {
    // Inside the package, so the spec's import of "figwright" resolves, to the stub below.
    const dir = mkdtempSync(join(import.meta.dirname, ".starter-"));

    try {
      writeFileSync(join(dir, "snapshot.json"), JSON.stringify(snapshot));
      writeFileSync(join(dir, "assets.gen.ts"), "export const images = {};\n");
      writeFileSync(join(dir, "index.ts"), starter("plain-page", snapshot));
      let spec: ImportSpec | undefined;
      mock.module("figwright", () => ({ importDesign: (s: ImportSpec) => (spec = s) }));
      await import(join(dir, "index.ts"));

      return spec!;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("for a page without classes gives one section per top-level element, and the rules match them", async () => {
    const block = (tag: string, y: number, h: number) =>
      frame(tag, [0, y, 1440, h], {}, [frame("div", [120, y + 20, 1200, h - 40], {}, [words("p", tag)])]);

    const snapshot = page(
      frame("body", [0, 0, 1440, 900], {}, [block("header", 0, 100), block("main", 100, 700), block("div", 800, 100)]),
    );

    const spec = await specOf(snapshot);
    const { sectionRules } = assignRules(spec, normalize(spec.snapshot.root));
    expect(sectionRules.map((r) => r.name)).toEqual(["Section/Header", "Section/Main", "Section/Frame"]);
  });
});
