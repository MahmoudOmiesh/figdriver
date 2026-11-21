import { describe, expect, test } from "bun:test";
import { aliasesIn, blockers, decide, movableAlias, why, type Observed } from "../src/rerun";

const state = (o: Partial<Observed>): Observed => ({ edited: false, inUse: [], clean: true, force: false, ...o });

describe("decide", () => {
  test("replaces unedited output with a clean build", () => {
    expect(decide(state({}))).toBe("replace");
  });

  test("keeps a build with problems as a draft, even when forced", () => {
    expect(decide(state({ clean: false }))).toBe("keep-and-draft");
    expect(decide(state({ clean: false, edited: true, force: true }))).toBe("keep-and-draft");
  });

  test("refuses to replace edited output unless forced", () => {
    expect(decide(state({ edited: true }))).toBe("refuse-edited");
    expect(decide(state({ edited: true, clean: false }))).toBe("refuse-edited");
    expect(decide(state({ edited: true, force: true }))).toBe("replace");
  });

  test("refuses when the name already has output on another page unless forced", () => {
    expect(decide(state({ otherPage: "Page 2" }))).toBe("refuse-other-page");
    expect(decide(state({ otherPage: "Page 2", edited: true }))).toBe("refuse-other-page");
    expect(decide(state({ otherPage: "Page 2", force: true }))).toBe("replace");
  });

  test("refuses when layers outside the output use parts the new build lacks, unless forced", () => {
    const inUse = ['Page 2 › Card uses component "Button/Style=Ghost"'];
    expect(decide(state({ inUse }))).toBe("refuse-in-use");
    expect(decide(state({ inUse, clean: false }))).toBe("refuse-in-use");
    expect(decide(state({ inUse, edited: true }))).toBe("refuse-edited");
    expect(decide(state({ inUse, force: true }))).toBe("replace");
  });
});

describe("blockers", () => {
  const use = (key: string | null, where = "Page 2 › Card") => ({ what: `${key}`, where, key });

  test("lets through every use the new build has a counterpart for", () => {
    expect(blockers([use("component:Button/Style=Primary"), use("variable:Color/color-primary")], new Set(["component:Button/Style=Primary", "variable:Color/color-primary"]))).toEqual([]);
  });

  test("names each use without a counterpart, or that cannot move, once", () => {
    const uses = [use("component:Button/Style=Ghost"), use("component:Button/Style=Ghost"), use(null, "Page 2 › Grid"), use("style:TEXT/Body", "Page 3 › Note")];
    expect(blockers(uses, new Set(["style:TEXT/Body"]))).toEqual(["Page 2 › Card uses component:Button/Style=Ghost", "Page 2 › Grid uses null"]);
  });
});

describe("why", () => {
  test("names the other page and the draft page", () => {
    const message = why("refuse-other-page", "Acme", { otherPage: "Page 2", inUse: [] });
    expect(message).toContain('"Page 2"');
    expect(message).toContain('"Acme (d2f draft)"');
  });

  test("names what keeps a replace from going ahead", () => {
    expect(why("refuse-in-use", "Acme", { inUse: ['Page 2 › Card uses component "Button/Style=Ghost"'] })).toContain('Page 2 › Card uses component "Button/Style=Ghost"');
  });
});

describe("aliasesIn", () => {
  const alias = (id: string) => ({ type: "VARIABLE_ALIAS", id });

  test("finds an alias in each mode of a variable", () => {
    expect(aliasesIn({ valuesByMode: { "1:0": alias("a"), "1:1": { r: 0, g: 0, b: 0 }, "1:2": alias("b") } })).toEqual([
      { path: ["valuesByMode", "1:0"], id: "a" },
      { path: ["valuesByMode", "1:2"], id: "b" },
    ]);
  });

  test("finds aliases nested in a style's paints and effects", () => {
    const paints = [{ type: "SOLID", boundVariables: { color: alias("a") } }, { type: "GRADIENT_LINEAR", gradientStops: [{ position: 0 }, { position: 1, boundVariables: { color: alias("b") } }] }];
    const effects = [{ type: "DROP_SHADOW", boundVariables: { radius: alias("c") } }];
    expect(aliasesIn({ paints, effects })).toEqual([
      { path: ["paints", 0, "boundVariables", "color"], id: "a" },
      { path: ["paints", 1, "gradientStops", 1, "boundVariables", "color"], id: "b" },
      { path: ["effects", 0, "boundVariables", "radius"], id: "c" },
    ]);
  });
});

describe("movableAlias", () => {
  test("accepts the aliases a variable or style can point elsewhere", () => {
    for (const path of [["valuesByMode", "1:0"], ["boundVariables", "fontSize"], ["paints", 0, "boundVariables", "color"], ["effects", 2, "boundVariables", "radius"], ["layoutGrids", 0, "boundVariables", "count"]]) {
      expect(movableAlias(path)).toBe(true);
    }
  });

  test("refuses an alias it has no way to move, so the replace is blocked instead", () => {
    expect(movableAlias(["paints", 1, "gradientStops", 1, "boundVariables", "color"])).toBe(false);
    expect(movableAlias(["boundVariables", "paints", 0])).toBe(false);
  });
});
