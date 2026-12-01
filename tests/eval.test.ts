import { describe, expect, test } from "bun:test";
import { createContext, runInContext } from "node:vm";
import { wrapEval } from "../cli/eval";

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
