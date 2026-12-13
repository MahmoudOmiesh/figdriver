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
