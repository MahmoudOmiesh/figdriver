import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { textEdit, propertyEdits } from "../src/core/edit";

const props = {
  "Price#1:1": { type: "TEXT", value: "$29" },
  "Popular#1:2": { type: "BOOLEAN", value: true },
  Size: { type: "VARIANT", value: "S" },
};

test("short and exact instance keys resolve and coerce only boolean values", () => {
  expect(
    propertyEdits(props, [
      ["Popular", "false"],
      ["Price#1:1", "false"],
      ["Size", "S"],
    ]),
  ).toEqual([
    { field: "Popular#1:2", before: true, after: false },
    { field: "Price#1:1", before: "$29", after: "false" },
  ]);
});

test("property edits reject missing, ambiguous, repeated, invalid and bound properties", () => {
  expect(() => propertyEdits(props, [["Cost", "5"]])).toThrow(/Price#1:1/);
  expect(() => propertyEdits({ ...props, "Price#2:0": props["Price#1:1"] }, [["Price", "5"]])).toThrow(/Ambiguous/);
  expect(() =>
    propertyEdits(props, [
      ["Price", "5"],
      ["Price#1:1", "6"],
    ]),
  ).toThrow(/only once/);
  expect(() => propertyEdits(props, [["Popular", "yes"]])).toThrow(/true or false/);
  expect(() =>
    propertyEdits({ Copy: { type: "TEXT", value: "Blue", boundVariables: { value: { id: "1:1" } } } }, [
      ["Copy", "Red"],
    ]),
  ).toThrow(/variable/);
  expect(() => propertyEdits({ Icon: { type: "INSTANCE_SWAP", value: "1:1" } }, [["Icon", "1:2"]])).toThrow(/eval/);
});

test("literal replacement preserves surrounding Unicode, allows clearing and rejects stale or ambiguous text", () => {
  expect(textEdit("📦 ١٢ جنيه", { kind: "text", replace: "١٢", value: "١٥" })).toBe("📦 ١٥ جنيه");
  expect(textEdit("old", { kind: "text", value: "", expect: "old" })).toBe("");
  expect(() => textEdit("edited", { kind: "text", value: "new", expect: "old" })).toThrow(/changed/);
  expect(() => textEdit("aaa", { kind: "text", value: "b", replace: "aa" })).toThrow(/one match/);
});

test("invalid edits and comparison requests fail as JSON before connecting", async () => {
  for (const [args, reason] of [
    [["edit", "props", "--node", "1:2", "--set", "Price"], /Name=Value/],
    [["edit", "fill", "--node", "1:2", "--color", "#abc"], /six-digit/],
    [["edit", "text", "--node", "1:2", "--selection", "--value", "a"], /exactly one/],
    [["edit", "text", "--node", "1:2", "--node", "1:3", "--value", "a"], /exactly one/],
    [
      [
        "edit",
        "text",
        "--node",
        "https://www.figma.com/design/OtherFile/name?node-id=1-2",
        "--value",
        "a",
        "--file",
        "TargetFile",
      ],
      /OtherFile/,
    ],
    [["edit", "text", "--under", "1:2", "--value", "test"], /--expect/],
    [["edit", "text", "--under", "1:2", "--node", "1:3", "--value", "test"], /exactly one/],
    [["snapshot", "package.json"], /already exists/],
    [["snapshot", "--page", "Test"], /path/],
    [["verify", "package.json"], /Invalid figdriver/],
    [["diff", "package.json", "--only", "1:2"], /takes no --only/],
  ] as const) {
    const run = await Bun.$`CDP_PORT=1 bun cli/main.ts ${args} --json`.nothrow().quiet();
    expect(run.exitCode).toBe(1);
    expect(run.json().error).toMatch(reason);
  }
});

test("a foreign layer link cannot silently select a same-id layer in the configured file", async () => {
  const url = "https://www.figma.com/design/OtherFile/name?node-id=1-2";

  for (const args of [
    ["inspect", "--node", "1:1", "--node", url],
    ["find", "--under", url, "--type", "TEXT"],
    ["export", "target.png", url],
    ["export", "assets", "--node", url, "--images"],
    ["parity", url, "missing.png"],
    ["import", "capture", "unused", "--embed", url],
    ["edit", "text", "--under", url, "--expect", "a", "--value", "b"],
  ]) {
    const run = await Bun.$`CDP_PORT=1 bun cli/main.ts ${args} --file TargetFile --json`.nothrow().quiet();
    expect(run.exitCode).toBe(1);
    expect(run.json()).toMatchObject({ ok: false, code: "FILE_MISMATCH", error: expect.stringContaining("OtherFile") });
  }
});

test("discover the public API and the exact flags of a command offline", async () => {
  const index = (await Bun.$`bun cli/main.ts schema`.quiet()).json();
  expect(index.commands.some((c: { name: string }) => c.name === "tree")).toBe(false);
  expect(index.commands).toContainEqual(expect.objectContaining({ name: "edit text" }));
  const schema = (await Bun.$`bun cli/main.ts schema edit props --json`.quiet()).json();
  expect(schema.commands).toHaveLength(1);
  expect(schema.commands[0].flags.set).toMatchObject({ type: "string", multiple: true });
  expect(schema.commands[0].flags.verify).toMatchObject({ type: "boolean" });
  expect(schema.commands[0].flags.under).toBeUndefined();
  expect(schema.codes).toBeUndefined();

  for (const code of ["INVALID_ARGUMENT", "BROWSER_UNAVAILABLE", "STALE_VALUE", "WRITE_UNCERTAIN", "PARITY_FAILED"])
    expect(index.codes[code]).toMatch(/\w+\. /);

  for (const path of [["edit", "wrong"], ["tree"], ["find", "extra"]]) {
    const run = await Bun.$`bun cli/main.ts schema ${path} --json`.quiet().nothrow();
    expect(run.json()).toMatchObject({ ok: false, code: "INVALID_ARGUMENT" });
  }
});

test("edit failures before connecting distinguish input errors from disconnected browsers", async () => {
  const invalid = await Bun.$`bun cli/main.ts edit text --node 1:2 --json`.quiet().nothrow();
  expect(invalid.json()).toMatchObject({
    code: "INVALID_ARGUMENT",
    applied: false,
    next: "figdriver edit text --help",
  });
  const offline = await Bun.$`CDP_PORT=1 bun cli/main.ts edit text --node 1:2 --value new --json`.quiet().nothrow();
  expect(offline.json()).toMatchObject({ code: "BROWSER_UNAVAILABLE", applied: false, next: "figdriver browser open" });
});

test("schema distinguishes a single edit target from repeatable inspection targets", async () => {
  const flags = async (...path: string[]) =>
    (await Bun.$`bun cli/main.ts schema ${path}`.quiet()).json().commands[0].flags;

  expect((await flags("edit", "text")).node.multiple).toBeFalsy();
  expect((await flags("snapshot")).node.multiple).toBeFalsy();
  expect((await flags("inspect")).node.multiple).toBe(true);
});

test("protect review folders and reject incompatible verification flags offline", async () => {
  for (const extra of [
    ["--dry-run", "--verify"],
    ["--out", "review"],
    ["--stable-layout"],
    ["--verify", "--out", "."],
  ]) {
    const run = await Bun.$`CDP_PORT=1 bun cli/main.ts edit text --node 1:2 --value new ${extra} --json`
      .nothrow()
      .quiet();

    expect(run.exitCode).toBe(1);
    expect(run.json()).toMatchObject({ applied: false, code: "INVALID_ARGUMENT" });
  }
});

test("batch input rejects ambiguous instructions and unrecognized fields before connecting", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fd-edit-test-"));
  const path = join(dir, "edits.json");
  const label = { type: "text", expect: "Buy", value: "Join" };

  try {
    for (const edits of [
      [],
      [label, label],
      [label, { ...label, expect: "Join", value: "Leave" }],
      [{ ...label, node: "" }],
      [{ ...label, value: 4 }],
      [{ ...label, value: { toString: null } }],
      [{ ...label, type: "fill" }],
      [null],
    ]) {
      writeFileSync(path, JSON.stringify({ under: "1:20", edits }));
      const run = await Bun.$`CDP_PORT=1 bun cli/main.ts edit batch ${path} --json`.quiet().nothrow();
      expect(run.json()).toMatchObject({ ok: false, code: "INVALID_ARGUMENT", applied: false });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("repeating a scope, file or value cannot silently redirect a write", async () => {
  for (const args of [
    ["--under", "1:2", "--under=1:3", "--expect", "old"],
    ["--node", "1:2", "--file", "First", "--file", "Second"],
    ["--node", "1:2", "--value", "conflicting"],
  ]) {
    const run = await Bun.$`CDP_PORT=1 bun cli/main.ts edit text ${args} --value new --json`.nothrow().quiet();
    expect(run.json()).toMatchObject({ command: "edit text", code: "INVALID_ARGUMENT", applied: false });
  }
});

test("help and parse errors name the edit command and say nothing was applied", async () => {
  for (const args of [
    ["edit", "text", "--json", "--help"],
    ["--file", "AbC123", "edit", "text", "--json", "--unknown"],
  ]) {
    const run = await Bun.$`bun cli/main.ts ${args}`.nothrow().quiet();
    expect(run.json()).toMatchObject({ command: "edit text", code: "INVALID_ARGUMENT", applied: false });
  }
});

test("a substring edit that would apply twice on retry needs --expect, and an empty --expect still guards", async () => {
  for (const [args, code] of [
    [["--under", "Checkout", "--replace", "Buy", "--value", "Buy now"], "INVALID_ARGUMENT"],
    [["--node", "1:2", "--replace", "Buy", "--value", "Buy now"], "INVALID_ARGUMENT"],
    [["--under", "Checkout", "--replace", "Buy", "--value", "Buy now", "--expect", "Buy"], "BROWSER_UNAVAILABLE"],
    [["--under", "Checkout", "--expect", "", "--value", "Order"], "BROWSER_UNAVAILABLE"],
  ]) {
    const run = await Bun.$`CDP_PORT=1 bun cli/main.ts edit text ${args} --json`.nothrow().quiet();
    expect([args, run.json().code, run.json().applied]).toEqual([args, code, false]);
  }
});

test("batch validation identifies unsupported keys in files and on stdin", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fd-edit-invalid-"));
  const path = join(dir, "edits.json");
  const edit = { type: "text", expect: "Save", value: "Done" };

  try {
    for (const [input, reason] of [
      [{ under: "1:2", edits: [edit], frame: "Settings" }, /batch.*"frame"/i],
      [{ under: "1:2", edits: [edit, { ...edit, expect: "OK", id: "1:3" }] }, /edit 2.*"id"/i],
      [{ edits: [{ ...edit, node: "1:3" }, edit] }, /edit 2 has no node/i],
    ] as const) {
      const source = JSON.stringify(input);
      writeFileSync(path, source);
      const file = await Bun.$`CDP_PORT=1 bun cli/main.ts edit batch ${path} --json`.quiet().nothrow();
      const piped = await Bun.$`printf %s ${source} | CDP_PORT=1 bun cli/main.ts edit batch - --json`.quiet().nothrow();
      expect(file.json().error).toMatch(reason);
      expect(piped.json()).toEqual(file.json());
      expect(piped.json()).toMatchObject({ applied: false, code: "INVALID_ARGUMENT" });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a batch may name each edit's layer instead of a shared scope", async () => {
  const edits = [
    { type: "text", expect: "Edit", value: "Change address", node: "Profile / Shipping / Link" },
    { type: "text", expect: "Edit", value: "Update card", node: "1:3" },
  ];

  const run = await Bun.$`printf %s ${JSON.stringify({ edits })} | CDP_PORT=1 bun cli/main.ts edit batch - --json`
    .quiet()
    .nothrow();

  expect(run.json()).toMatchObject({ code: "BROWSER_UNAVAILABLE", applied: false });

  const foreign = JSON.stringify({
    edits: [{ ...edits[1], node: "https://www.figma.com/design/OtherFile/x?node-id=1-3" }],
  });

  const mismatch = await Bun.$`printf %s ${foreign} | CDP_PORT=1 bun cli/main.ts edit batch - --file TargetFile --json`
    .quiet()
    .nothrow();

  expect(mismatch.json()).toMatchObject({ code: "FILE_MISMATCH", applied: false });
});

test("piped batches check the linked file before connecting", async () => {
  const input = JSON.stringify({
    under: "https://www.figma.com/design/OtherFile/name?node-id=1-2",
    edits: [{ type: "text", expect: "$29/mo", value: "$59/mo" }],
  });

  const run = await Bun.$`printf %s ${input} | CDP_PORT=1 bun cli/main.ts edit batch - --file TargetFile --json`
    .quiet()
    .nothrow();

  expect(run.json()).toMatchObject({ code: "FILE_MISMATCH", applied: false });
});

test("the batch schema supplies an editable example that passes input validation offline", async () => {
  const schema = (await Bun.$`bun cli/main.ts schema edit batch`.quiet()).json();
  const input = JSON.stringify(schema.commands[0].inputExample);
  expect(input).toBeDefined();

  const run = await Bun.$`printf %s ${input} | CDP_PORT=1 bun cli/main.ts edit batch - --dry-run --json`
    .quiet()
    .nothrow();

  expect(run.json()).toMatchObject({ code: "BROWSER_UNAVAILABLE", applied: false });
});

test("a replacement cannot recreate its own match across a boundary without a full-text guard", () => {
  const action = { kind: "text", replace: "ab", value: "a" } as const;
  expect(() => textEdit("abb", action)).toThrow(/--expect/);
  expect(textEdit("abb", { ...action, expect: "abb" })).toBe("ab");
});

test("a batch preview infers one file from any linked edit while writes still require an explicit file", async () => {
  const { FIGDRIVER_FILE: _, ...env } = process.env;

  const preview = async (file: string, ...args: string[]) => {
    const input = JSON.stringify({
      under: "Settings",
      edits: [
        { type: "text", expect: "Save", value: "Done" },
        { type: "text", node: "https://www.figma.com/design/First/x?node-id=1-2", expect: "X", value: "Y" },
        { type: "text", node: `https://www.figma.com/design/${file}/x?node-id=1-3`, expect: "A", value: "B" },
      ],
    });

    const run = await Bun.$`printf %s ${input} | bun cli/main.ts edit batch - ${args} --json`
      .env({ ...env, CDP_PORT: "1" })
      .quiet()
      .nothrow();

    return run.json();
  };

  expect(await preview("First", "--dry-run")).toMatchObject({ code: "BROWSER_UNAVAILABLE", applied: false });
  expect(await preview("Second", "--dry-run")).toMatchObject({ code: "FILE_MISMATCH", applied: false });
  expect(await preview("First")).toMatchObject({ code: "FILE_REQUIRED", applied: false });
});

test("a targeted batch edit cannot create a label another edit finds by scope", async () => {
  const input = JSON.stringify({
    under: "Card",
    edits: [
      { type: "text", node: "Card / Title", expect: "Old", value: "Join" },
      { type: "text", expect: "Join", value: "Sign up" },
    ],
  });

  const run = await Bun.$`printf %s ${input} | CDP_PORT=1 bun cli/main.ts edit batch - --json`.quiet().nothrow();
  expect(run.json()).toMatchObject({
    code: "INVALID_ARGUMENT",
    applied: false,
    error: expect.stringMatching(/chained/),
  });
});
