import { describe, expect, mock, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { auditReport, screenFiles, type Audit } from "../cli/result";
import { starter } from "../cli/starter";
import { normalize } from "../src/layout";
import type { Snapshot } from "../src/snapshot";
import { assignRules, type ImportSpec } from "../src/spec";
import { frame, page, words } from "./fixture";

const d2f = (...args: string[]) =>
  spawnSync("bun", [resolve(import.meta.dirname, "../cli/main.ts"), ...args], { encoding: "utf8", env: { ...process.env, CDP_PORT: "1" } });

describe("--json", () => {
  test("a failure prints one JSON object on stdout with the reason, and exits 1", () => {
    const { stdout, status } = d2f("audit", "--json");
    expect(status).toBe(1);
    expect(JSON.parse(stdout)).toEqual({ command: "audit", ok: false, error: expect.stringContaining("No debugging browser on port 1") });
  });

  test("a build prints its result as one JSON object", () => {
    const { stdout, status } = d2f("build", "examples/lumen", "--json");
    expect(status).toBe(0);
    const result = JSON.parse(stdout);
    expect(result).toMatchObject({ command: "build", ok: true, dir: "examples/lumen" });
    expect(result.files).toContain("examples/lumen/out/plugin/code.js");
  });

  test("a build never runs the spec, so a spec that prints and throws still bundles, and stdout holds only the result", () => {
    const dir = mkdtempSync(join(import.meta.dirname, ".loud-"));
    try {
      writeFileSync(join(dir, "index.ts"), `import { importDesign } from "design-to-figma";\nconsole.log("spec ran");\nimportDesign({ name: "Loud" } as never);\nthrow new Error("spec ran");\n`);
      const { stdout, status } = d2f("build", dir, "--json");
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
    [["outline", "examples/lumen", "--json"], "outline", "outline takes no --json"],
    [["build", "--json"], "build", "Name the design's folder"],
    [["eval", "--json"], "eval", "Pass a script file"],
    [["run", "examples/lumen", "--file", "not a url", "--json"], "run", "neither a Figma file URL nor a file key"],
    [["toString", "--json"], "toString", "Unknown command"],
    [["constructor", "--json"], "constructor", "Unknown command"],
    [["__proto__", "--json"], "__proto__", "Unknown command"],
    [["--help", "--json"], "", "Run it without --json"],
    [["audit", "tests", "--json"], "audit", "d2f run tests"],
    [["parity", "tests", "--json"], "parity", "d2f run tests"],
    [["doctor", "extra", "--json"], "doctor", "doctor takes no arguments, and got 1"],
    [["build", "examples/lumen", "extra", "--json"], "build", "build takes at most 1 argument, and got 2"],
    [["inspect", "--depth", "x", "--json"], "inspect", '--depth takes a whole number, such as 3, not "x"'],
    [["export", "--scale", "0", "--json"], "export", "--scale takes a number above 0"],
    [["capture", "tests/.never", "--viewport", "1440", "--json"], "capture", "--viewport takes WIDTHxHEIGHT"],
    [["run", "examples/lumen", "--version", "--json"], "run", "run takes no --version"],
  ])("d2f %j prints the error object and exits 1", (args, command, error) => {
    const { stdout, status } = d2f(...args);
    expect(status).toBe(1);
    expect(JSON.parse(stdout)).toEqual({ command, ok: false, error: expect.stringContaining(error) });
  });
});

describe("the command line", () => {
  test("--version prints the package's version, as text or as one JSON object", () => {
    const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"));
    expect(d2f("--version").stdout.trim()).toBe(version);
    expect(JSON.parse(d2f("--version", "--json").stdout)).toMatchObject({ command: "version", ok: true, version });
  });

  test("an extra argument or a bad number fails before the command does anything", () => {
    const dir = join(import.meta.dirname, ".never");
    expect(d2f("example", dir, "extra").status).toBe(1);
    expect(existsSync(dir)).toBe(false);
    const { stderr, status } = d2f("outline", "examples/lumen", "--depth", "2.5");
    expect(status).toBe(1);
    expect(stderr).toContain("--depth takes a whole number");
  });

  test("refuses a debugging port that some other program answers on, before sending it anything", async () => {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("<!doctype html><p>a dev server</p>") });
    try {
      const child = Bun.spawn(["bun", resolve(import.meta.dirname, "../cli/main.ts"), "audit", "--json"], { env: { ...process.env, CDP_PORT: String(server.port) }, stdout: "pipe" });
      const out = await new Response(child.stdout).text();
      expect(await child.exited).toBe(1);
      expect(JSON.parse(out).error).toContain("not the d2f browser");
    } finally {
      server.stop(true);
    }
  });

  test("bundles a dependency whose browser map replaces its Node entry", () => {
    const dir = mkdtempSync(join(import.meta.dirname, ".mapped-"));
    try {
      const files: Record<string, string> = {
        "node_modules/mapped/package.json": JSON.stringify({ main: "./node.js", browser: { "./node.js": "./browser.js", fs: false } }),
        "node_modules/mapped/node.js": `import "node:fs";\nexport const where = "node";\n`,
        "node_modules/mapped/browser.js": `import "fs";\nexport const where = "the browser entry";\n`,
        "index.ts": `import { where } from "mapped";\nconsole.log(where);\n`,
      };
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(dir, path, ".."), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
      const { stdout, status } = d2f("build", dir, "--json");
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
    owners, frames: 1, texts: 0, instances: 0,
    problems: { framesWithoutAutoLayout, textsWithoutStyle: [], detachedInstances: [], rawPaintsOnTokenColors: [] },
    rawPaints: { translucentTokenColors: 0, offToken: 0, offTokenColors: [] },
  });

  test("of a named design with no output fails, saying so, instead of reading as clean", () => {
    expect(() => auditReport(audit([]), "landing")).toThrow('no output of the design "landing"');
  });

  test("of the whole file with nothing built finds nothing, which is not a failure", () => {
    expect(auditReport(audit([]), null)).toMatchObject({ found: false, clean: true });
  });

  test("is clean only when every problem list is empty", () => {
    expect(auditReport(audit(["Landing"], ["Hero › Row"]), "landing").clean).toBe(false);
    expect(auditReport(audit(["Landing"]), "landing").clean).toBe(true);
  });
});

describe("screen files", () => {
  test("screens whose names slug alike each get their node id, so none overwrites another", () => {
    const files = screenFiles("out", [{ name: "Home", id: "1:2" }, { name: "home!", id: "3:4" }, { name: "Pricing", id: "5:6" }]);
    expect(files).toEqual(["out/home-1-2.png", "out/home-3-4.png", "out/pricing.png"]);
  });

  test("a screen whose name slugs like another's name and id still gets a file of its own", () => {
    const files = screenFiles("out", [{ name: "Home", id: "1:2" }, { name: "Home", id: "1:3" }, { name: "Home 1 2", id: "4:5" }]);
    expect(new Set(files).size).toBe(3);
  });
});

describe("starter spec", () => {
  /** Runs the generated index.ts with the engine replaced by a stub, and returns the spec it passes to importDesign. */
  async function specOf(snapshot: Snapshot) {
    // Inside the package, so the spec's import of "design-to-figma" resolves, to the stub below.
    const dir = mkdtempSync(join(import.meta.dirname, ".starter-"));
    try {
      writeFileSync(join(dir, "snapshot.json"), JSON.stringify(snapshot));
      writeFileSync(join(dir, "assets.gen.ts"), "export const images = {};\n");
      writeFileSync(join(dir, "index.ts"), starter("plain-page", snapshot));
      let spec: ImportSpec | undefined;
      mock.module("design-to-figma", () => ({ importDesign: (s: ImportSpec) => (spec = s) }));
      await import(join(dir, "index.ts"));
      return spec!;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("for a page without classes gives one section per top-level element, and the rules match them", async () => {
    const block = (tag: string, y: number, h: number) => frame(tag, [0, y, 1440, h], {}, [frame("div", [120, y + 20, 1200, h - 40], {}, [words("p", tag)])]);
    const snapshot = page(frame("body", [0, 0, 1440, 900], {}, [block("header", 0, 100), block("main", 100, 700), block("div", 800, 100)]));
    const spec = await specOf(snapshot);
    const { sectionRules } = assignRules(spec, normalize(spec.snapshot.root));
    expect(sectionRules.map((r) => r.name)).toEqual(["Section/Header", "Section/Main", "Section/Frame"]);
  });
});
