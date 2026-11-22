import { describe, expect, test } from "bun:test";
import type { HookKey } from "../src/core/protocol";
import { blockers, cleanup, decide, transact, why, type Observed, type Step } from "../src/core/rerun";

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
  test("replaces only unedited, unused output with a clean build, and force overrides only the refusals", () => {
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

  test("lets through every use the new build has one counterpart for", () => {
    const keys = ["component:Button/Style=Primary", "variable:Color/color-primary"];
    expect(blockers([use(keys[0]), use(keys[1])], keys, keys)).toEqual({ inUse: [], ambiguous: [] });
  });

  test("names each use without a counterpart, or that cannot move, once", () => {
    const uses = [
      use("component:Button/Style=Ghost"),
      use("component:Button/Style=Ghost"),
      use(null, "Page 2 › Grid"),
      use("style:TEXT/Body", "Page 3 › Note"),
    ];

    expect(blockers(uses, ["style:TEXT/Body"], []).inUse).toEqual([
      "Page 2 › Card uses component:Button/Style=Ghost",
      "Page 2 › Grid uses null",
    ]);
  });

  test("names a use of a part whose name two parts of the old output or of the new build share", () => {
    const uses = [use("screen:Home"), use("component:Card", "Page 3 › Grid")];
    expect(
      blockers(uses, ["screen:Home", "component:Card", "component:Card"], ["screen:Home", "component:Card"]).ambiguous,
    ).toEqual(["Page 3 › Grid uses component:Card"]);
    expect(blockers(uses, ["screen:Home", "component:Card"], ["screen:Home", "screen:Home", "component:Card"])).toEqual(
      { inUse: [], ambiguous: ["Page 2 › Card uses screen:Home"] },
    );
  });
});

describe("why", () => {
  test("names the other page and the draft page", () => {
    const message = why("refuse-other-page", "Acme", { otherPage: "Page 2", inUse: [], ambiguous: [] });
    expect(message).toContain('"Page 2"');
    expect(message).toContain('"Acme (figwright draft)"');
  });
});

describe("cleanup", () => {
  test("removes unchanged drafts, keeps the rest as a person's, and removes the drafts' parts only when no draft stays", () => {
    const rows: [{ page: string; unchanged: boolean }[], boolean, ReturnType<typeof cleanup<string>>][] = [
      [[], false, { remove: [], letGo: [], removeParts: true }],
      [
        [
          { page: "A", unchanged: true },
          { page: "B", unchanged: true },
        ],
        false,
        { remove: ["A", "B"], letGo: [], removeParts: true },
      ],
      [
        [
          { page: "A", unchanged: true },
          { page: "B", unchanged: false },
        ],
        false,
        { remove: ["A"], letGo: ["B"], removeParts: false },
      ],
      [
        [
          { page: "A", unchanged: true },
          { page: "B", unchanged: false },
        ],
        true,
        { remove: [], letGo: ["A", "B"], removeParts: false },
      ],
    ];

    expect(rows.map(([drafts, used]) => cleanup(drafts, used))).toEqual(rows.map(([, , plan]) => plan));
  });
});

describe("transact", () => {
  /** Steps and a hook that record, in `log`, each hook call, run and undo, and throw where `fail` says. */
  async function replace(fail: { run?: HookKey; undo?: HookKey; hook?: HookKey; last?: boolean } = {}) {
    const log: string[] = [];

    const act = (what: string, throws: boolean) => {
      log.push(what);

      if (throws) throw new Error(`${what} failed`);
    };

    const step = (key: HookKey): Step => ({
      key,
      done: `${key} done`,
      run: () => act(`run ${key}`, fail.run === key),
      undo: () => act(`undo ${key}`, fail.undo === key),
    });

    const steps = (["migrate", "place", "links", "flows"] as const).map(step);

    return {
      ...(await transact(
        steps,
        (key) => act(`hook ${key}`, fail.hook === key),
        () => act("last", !!fail.last),
      )),
      log,
    };
  }

  test("calls the hook before each step, runs the last check after them, and keeps every step", async () => {
    expect(await replace()).toEqual({
      stayed: ["migrate done", "place done", "links done", "flows done"],
      log: [
        "hook migrate",
        "run migrate",
        "hook place",
        "run place",
        "hook links",
        "run links",
        "hook flows",
        "run flows",
        "last",
      ],
    });
  });

  test("undoes a step that throws part way, then each step before it, latest first", async () => {
    expect(await replace({ run: "links" })).toEqual({
      stayed: [],
      error: new Error("run links failed"),
      log: [
        "hook migrate",
        "run migrate",
        "hook place",
        "run place",
        "hook links",
        "run links",
        "undo links",
        "undo place",
        "undo migrate",
      ],
    });
  });

  test("a hook that throws stops before its step, which is not undone", async () => {
    expect(await replace({ hook: "place" })).toEqual({
      stayed: [],
      error: new Error("hook place failed"),
      log: ["hook migrate", "run migrate", "hook place", "undo migrate"],
    });
  });

  test("a last check that throws undoes every step", async () => {
    const r = await replace({ last: true });
    expect([r.stayed, r.log.slice(-5)]).toEqual([
      [],
      ["last", "undo flows", "undo links", "undo place", "undo migrate"],
    ]);
  });

  test("an undo that throws stops the undoing, and the steps left are listed in the order they ran", async () => {
    expect(await replace({ run: "flows", undo: "place" })).toEqual({
      stayed: ["migrate done", "place done"],
      error: new Error("run flows failed"),
      log: [
        "hook migrate",
        "run migrate",
        "hook place",
        "run place",
        "hook links",
        "run links",
        "hook flows",
        "run flows",
        "undo flows",
        "undo links",
        "undo place",
      ],
    });
  });
});
