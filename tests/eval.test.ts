import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, runInContext, runInNewContext } from "node:vm";
import { bundle, bundleEval, SRC } from "../cli/bundle";
import { wrapEval } from "../cli/commands/edit";
import { textSpan } from "../src/core/snapshot";

describe("wrapEval", () => {
  const runIn = (ctx: ReturnType<typeof createContext>, code: string) => runInContext(wrapEval(code), ctx);

  test("isolates top-level const and let so rerunning the same script never throws redeclaration errors", async () => {
    const ctx = createContext({ Promise });

    const dry = await runIn(
      ctx,
      `
const DRY = true;
const DS_TEXT = ["a", "b"];
(async () => ({ DRY, count: DS_TEXT.length }))();
`,
    );

    const live = await runIn(
      ctx,
      `
const DRY = false;
const DS_TEXT = ["a", "b", "c"];
(async () => ({ DRY, count: DS_TEXT.length }))();
`,
    );

    expect(dry).toEqual({ DRY: true, count: 2 });
    expect(live).toEqual({ DRY: false, count: 3 });
    expect(runInContext("typeof DRY", ctx)).toBe("undefined");
  });

  test("supports top-level await with explicit return or trailing expressions", async () => {
    const ctx = createContext({ Promise });

    expect(
      await runIn(
        ctx,
        `
const out = {};
for (const id of ["a", "b"]) {
  out[id] = await Promise.resolve(id.toUpperCase());
}
return out;
`,
      ),
    ).toEqual({ a: "A", b: "B" });

    expect(
      await runIn(
        ctx,
        `const items = await Promise.resolve([1, 2, 3]); await Promise.resolve(); items.map((n) => n * 2)`,
      ),
    ).toEqual([2, 4, 6]);

    expect(await runIn(ctx, `await Promise.resolve({ ok: true });`)).toEqual({ ok: true });
  });

  test("handles single expressions, comments, statement-only bodies, and nested returns", async () => {
    const ctx = createContext({ Promise, total: 0 });

    expect(await runIn(ctx, `// leading\n({ a: 1, b: 2 }); /* trailing */`)).toEqual({ a: 1, b: 2 });

    expect(await runIn(ctx, `const nums = [1, 2, 3]; for (const n of nums) total += n;`)).toBeUndefined();
    expect(runInContext("total", ctx)).toBe(6);

    expect(await runIn(ctx, `function double(n) { return n * 2; }\ndouble(21)`)).toBe(42);
    expect(await runIn(ctx, `function greet(name = "world") { return "hi " + name; }\ngreet()`)).toBe("hi world");
    expect(await runIn(ctx, `const fn = () => { return "ok"; };\nfn()`)).toBe("ok");
    expect(await runIn(ctx, `const obj = { get() { return 9; } };\nobj.get()`)).toBe(9);
    expect(await runIn(ctx, `if (true) return "early";\n"late"`)).toBe("early");
    expect(await runIn(ctx, `const re = /return|;|}/;\nre.test("return")`)).toBe(true);
    expect(await runIn(ctx, "const s = `return ${1 + 1}`;\ns")).toBe("return 2");
  });

  test("handles edge cases that break regex/lexical scanners", async () => {
    const ctx = createContext({ Promise });

    // Destructured, default object, and default arrow function parameters
    expect(await runIn(ctx, `function f({ a }) { return a; }\nf({ a: 42 })`)).toBe(42);
    expect(await runIn(ctx, `function f(a = { x: 1 }) { return a.x; }\nf()`)).toBe(1);
    expect(await runIn(ctx, `function f(cb = () => { return 7; }) { return cb(); }\nf()`)).toBe(7);

    // Object keys and member calls named `return`
    expect(await runIn(ctx, `const x = { return: 1 }; x`)).toEqual({ return: 1 });
    expect(await runIn(ctx, `const g = { return() { return 5; } }; const r = g.return(); r`)).toBe(5);

    // Trailing line comments and comment-like string literals
    expect(await runIn(ctx, `1 + 1; // comment`)).toBe(2);
    expect(await runIn(ctx, `const a = 1;\na + 1; // comment`)).toBe(2);
    expect(await runIn(ctx, `const a = 1;\na + 1 // comment`)).toBe(2);
    expect(await runIn(ctx, `"/*" // */`)).toBe("/*");

    // Bare object literals with or without leading/trailing comments
    expect(await runIn(ctx, `{ a: 1, b: 2 }`)).toEqual({ a: 1, b: 2 });
    expect(await runIn(ctx, `// lead\n{ a: 1 }; // trail`)).toEqual({ a: 1 });

    // Regex in a second template interpolation and postfix ++ before division
    expect(await runIn(ctx, 'const a = "ok"; `${a} ${/return/.test("return")}`')).toBe("ok true");
    expect(await runIn(ctx, `let a = 4, x = 10; a++ / 2; x / 2`)).toBe(5);

    // Untaken early return still returns the trailing expression
    expect(await runIn(ctx, `if (false) return 1;\n42`)).toBe(42);
  });
});

describe("bundled eval", () => {
  test("maps a thrown error's stack frames back to the .ts files and lines of a multi-file bundle", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fd-eval-map-"));

    try {
      writeFileSync(
        join(dir, "lib.ts"),
        "export type Label = { text: string };\n\nexport function explode(label: Label): never {\n  throw new Error(`boom ${label.text}`);\n}\n",
      );
      writeFileSync(
        join(dir, "main.ts"),
        'import { explode } from "./lib";\n\nexport default function () {\n  const n: number = 1;\n  return explode({ text: String(n) });\n}\n',
      );

      const { code, mapStack } = await bundleEval(join(dir, "main.ts"));
      let stack = "";

      try {
        runInNewContext(code, { Error });
      } catch (e) {
        stack = e instanceof Error ? (e.stack ?? "") : "";
      }

      expect(stack).toContain("boom 1");
      expect(stack).toContain("figdriver-eval.js:");
      const mapped = mapStack(stack);
      expect(mapped).toMatch(/at explode \(\S*lib\.ts:4:\d+\)/);
      expect(mapped).toMatch(/\S*main\.ts:5:\d+/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the inspect bundle installs the fd helpers that eval scripts call", async () => {
    const ctx = createContext({});
    runInContext(await bundle(`${SRC}/figma/inspect.ts`), ctx);

    for (const name of ["find", "mainOf", "replaceText", "setProps", "setSlot", "placeInstance", "bindColor"])
      expect(runInContext(`typeof fd.${name}`, ctx)).toBe("function");
  });
});

describe("textSpan", () => {
  const text = "Ship calmer releases, calmer teams";

  test("finds the first substring or pattern match, ignoring a global pattern's lastIndex", () => {
    expect(textSpan(text, { replace: "calmer" })).toEqual([5, 11]);

    const global = /calmer \w+/g;
    global.lastIndex = 20;
    expect(textSpan(text, { replace: global })).toEqual([5, 20]);
    expect(textSpan(text, { replace: /teams$/ })).toEqual([29, 34]);
  });

  test("takes an explicit range, defaults to the whole text, and refuses spans it cannot place", () => {
    expect(textSpan(text, { range: [0, 4] })).toEqual([0, 4]);
    expect(textSpan(text, { range: [34, 34] })).toEqual([34, 34]);
    expect(textSpan(text)).toEqual([0, 34]);
    expect(textSpan("", {})).toEqual([0, 0]);

    expect(() => textSpan(text, { range: [4, 2] })).toThrow(/outside the text/);
    expect(() => textSpan(text, { range: [0, 35] })).toThrow(/outside the text/);
    expect(() => textSpan(text, { range: [0.5, 2] })).toThrow(/outside the text/);
    expect(() => textSpan(text, { replace: "louder" })).toThrow(/does not occur/);
    expect(() => textSpan(text, { replace: /louder/ })).toThrow(/does not match/);
    expect(() => textSpan(text, { replace: "Ship", range: [0, 4] })).toThrow(/not both/);
  });
});
