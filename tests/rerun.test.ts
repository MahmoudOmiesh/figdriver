import { describe, expect, test } from "bun:test";
import type { HookKey } from "../src/core/protocol";
import { blockers, cleanup, decide, renamer, transact, why, type Observed, type Step } from "../src/core/rerun";

const state = (o: Partial<Observed>): Observed => ({
  edited: false,
  inUse: [],
  ambiguous: [],
  clean: true,
  force: false,
  ...o,
});

describe("decide", () => {
  const inUse = ['Page 2 › Card uses component "Button/Style=Ghost"'];
  const ambiguous = ['Page 2 › Card uses component "Card"'];

  test("replaces only unedited, unused output with a clean build, and force overrides only refusals", () => {
    const rows: [Partial<Observed>, ReturnType<typeof decide>][] = [
      [{}, "replace"],
      [{ clean: false }, "keep-and-draft"],
      [{ clean: false, edited: true, force: true }, "keep-and-draft"],
      [{ edited: true }, "refuse-edited"],
      [{ edited: true, clean: false }, "refuse-edited"],
      [{ edited: true, force: true }, "replace"],
      [{ otherPage: "Page 2" }, "refuse-other-page"],
      [{ otherPage: "Page 2", edited: true }, "refuse-other-page"],
      [{ otherPage: "Page 2", force: true }, "replace"],
      [{ inUse }, "refuse-in-use"],
      [{ inUse, clean: false }, "refuse-in-use"],
      [{ inUse, edited: true }, "refuse-edited"],
      [{ inUse, force: true }, "replace"],
      [{ ambiguous }, "keep-and-draft"],
      [{ ambiguous, force: true }, "keep-and-draft"],
    ];

    expect(rows.map(([observed]) => [observed, decide(state(observed))])).toEqual(
      rows.map(([observed, outcome]) => [observed, outcome]),
    );
  });
});

describe("blockers", () => {
  const use = (key: string | null, where = "Page 2 › Card") => ({ what: `${key}`, where, key });

  test("lets through every use with one counterpart, and separates missing from ambiguous names", () => {
    const keys = ["component:Button/Style=Primary", "variable:Color/color-primary"];
    expect(blockers([use(keys[0]), use(keys[1])], keys, keys)).toEqual({ inUse: [], ambiguous: [] });

    const missing = [
      use("component:Button/Style=Ghost"),
      use("component:Button/Style=Ghost"),
      use(null, "Page 2 › Grid"),
      use("style:TEXT/Body", "Page 3 › Note"),
    ];

    expect(blockers(missing, ["style:TEXT/Body"], []).inUse).toEqual([
      "Page 2 › Card uses component:Button/Style=Ghost",
      "Page 2 › Grid uses null",
    ]);

    const shared = [use("screen:Home"), use("component:Card", "Page 3 › Grid")];
    expect(
      blockers(shared, ["screen:Home", "component:Card", "component:Card"], ["screen:Home", "component:Card"])
        .ambiguous,
    ).toEqual(["Page 3 › Grid uses component:Card"]);
    expect(
      blockers(shared, ["screen:Home", "component:Card"], ["screen:Home", "screen:Home", "component:Card"]),
    ).toEqual({ inUse: [], ambiguous: ["Page 2 › Card uses screen:Home"] });
  });
});

describe("renames", () => {
  const renames = { "component:Button/Style=Primary": "Button/Style=Main", "Color/accent": "Color/brand" };

  test("map a part's old key to its new one, named by key or by bare name, and back again", () => {
    const forward = renamer(renames);
    expect(forward("component:Button/Style=Primary")).toBe("component:Button/Style=Main");
    expect(forward("variable:Color/accent")).toBe("variable:Color/brand");
    expect(forward("component:Card")).toBe("component:Card");
    expect(renamer(renames, true)("component:Button/Style=Main")).toBe("component:Button/Style=Primary");
    expect(renamer(renames, true)("variable:Color/brand")).toBe("variable:Color/accent");
  });

  test("let a use of a renamed part through, which would otherwise block the rerun", () => {
    const uses = [{ what: "Button", where: "Page 2 › Card", key: "component:Button/Style=Primary" }];
    const fresh = ["component:Button/Style=Main"];
    expect(blockers(uses, fresh, ["component:Button/Style=Primary"]).inUse).toHaveLength(1);
    expect(blockers(uses, fresh, ["component:Button/Style=Primary"], renamer(renames))).toEqual({
      inUse: [],
      ambiguous: [],
    });
  });
});

test("a refusal for edits names the edited layers, in one sentence each", () => {
  const message = why("refuse-edited", "Shop", { inUse: [], ambiguous: [], edits: ["Pricing › Title", "Hero › CTA"] });
  expect(message).toContain("changed since figdriver built it (edited: Pricing › Title; Hero › CTA).");
  expect(message).not.toContain("..");
});

describe("cleanup", () => {
  test("removes unchanged drafts only when unused, and removes draft parts only when no draft stays", () => {
    expect(cleanup([], false)).toEqual({ remove: [], letGo: [], removeParts: true });
    expect(
      cleanup(
        [
          { page: "A", unchanged: true },
          { page: "B", unchanged: false },
        ],
        false,
      ),
    ).toEqual({ remove: ["A"], letGo: ["B"], removeParts: false });
    expect(
      cleanup(
        [
          { page: "A", unchanged: true },
          { page: "B", unchanged: false },
        ],
        true,
      ),
    ).toEqual({ remove: [], letGo: ["A", "B"], removeParts: false });
  });
});

describe("transact", () => {
  async function runTx(fail: { run?: HookKey; undo?: HookKey; hook?: HookKey; last?: boolean } = {}) {
    const active: HookKey[] = [];
    const undone: HookKey[] = [];

    const step = (key: HookKey): Step => ({
      key,
      done: `${key} done`,
      run() {
        active.push(key);

        if (fail.run === key) throw new Error(`run ${key} failed`);
      },
      undo() {
        if (fail.undo === key) throw new Error(`undo ${key} failed`);
        undone.push(key);
        const i = active.indexOf(key);

        if (i >= 0) active.splice(i, 1);
      },
    });

    const steps = (["migrate", "place", "links", "flows"] as const).map(step);

    const res = await transact(
      steps,
      (key) => {
        if (fail.hook === key) throw new Error(`hook ${key} failed`);
      },
      () => {
        if (fail.last) throw new Error("last failed");
      },
    );

    return { ...res, active, undone };
  }

  test("commits all steps on success and rolls back in reverse order on run, hook, or last-check failure", async () => {
    const ok = await runTx();
    expect(ok.error).toBeUndefined();
    expect(ok.stayed).toEqual(["migrate done", "place done", "links done", "flows done"]);

    const mid = await runTx({ run: "links" });
    expect(mid.stayed).toEqual([]);
    expect(mid.active).toEqual([]);
    expect(mid.undone).toEqual(["links", "place", "migrate"]);

    const hooked = await runTx({ hook: "place" });
    expect(hooked.stayed).toEqual([]);
    expect(hooked.undone).toEqual(["migrate"]);

    const last = await runTx({ last: true });
    expect(last.stayed).toEqual([]);
    expect(last.undone).toEqual(["flows", "links", "place", "migrate"]);
  });

  test("stops rollback at the first undo that throws and reports what stayed in run order", async () => {
    const partial = await runTx({ run: "flows", undo: "place" });
    expect(partial.stayed).toEqual(["migrate done", "place done"]);
    expect(partial.undone).toEqual(["flows", "links"]);
  });
});
