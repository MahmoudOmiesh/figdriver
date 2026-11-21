import { describe, expect, test } from "bun:test";
import { decide, why, type Observed } from "../src/rerun";

const state = (o: Partial<Observed>): Observed => ({ edited: false, clean: true, force: false, ...o });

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
});

describe("why", () => {
  test("names the other page and the draft page", () => {
    const message = why("refuse-other-page", "Acme", "Page 2");
    expect(message).toContain('"Page 2"');
    expect(message).toContain('"Acme (d2f draft)"');
  });
});
