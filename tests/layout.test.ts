import { describe, expect, test } from "bun:test";
import { isAbsolute, layoutOf, normalize, paintOrder, type Parent } from "../src/layout";
import type { Box, El, FrameEl, Pseudo, Style } from "../src/snapshot";

const STYLE: Style = {
  display: "block", position: "static", zIndex: "auto", flexDirection: "row", flexWrap: "nowrap", justify: "normal", align: "normal", alignSelf: "auto", flexGrow: "0",
  gap: [0, 0], pad: [0, 0, 0, 0], margin: [0, 0, 0, 0], maxWidth: "none", gridCols: "none", gridRows: "none", textAlign: "start",
  bg: "rgba(0, 0, 0, 0)", bgImage: "none", bgSize: "auto", bgPos: "0% 0%", radius: [0, 0, 0, 0], border: [0, 0, 0, 0],
  borderColor: "rgba(0, 0, 0, 0)", borderStyle: "none", shadow: "none", opacity: 1, overflow: "visible", transform: "none", backdrop: "none", objectFit: "fill",
};

const frame = (tag: string, box: Box, style: Partial<Style> = {}, children: El[] = [], pseudos: Pseudo[] = []): FrameEl =>
  ({ kind: "frame", tag, cls: [], box, style: { ...STYLE, ...style }, children, pseudos, bgImages: [] });

/** Text whose lines are 20px tall: a 20px box is one line, a taller one wraps. */
const text = (box: Box): El => ({
  kind: "text", tag: "p", cls: [], box, style: STYLE, content: box,
  runs: [{ text: "Lorem ipsum", weight: 400, size: 16, lineHeight: 20, letterSpacing: 0, color: "rgb(0, 0, 0)", upper: false, underline: false, italic: false }],
});

/** `el` as the parent a child is laid out in. */
function inside(el: FrameEl): Parent {
  const { container } = layoutOf(el);
  if (!container) throw new Error("a frame always has a container");
  return { el, container, w: "FIXED", h: "FIXED" };
}

const tags = (el: El) => (el.kind === "frame" ? el.children.map((c) => c.tag) : []);
const childAt = (el: El, i: number): El => {
  if (el.kind !== "frame" || !el.children[i]) throw new Error(`no child ${i}`);
  return el.children[i];
};

describe("direction", () => {
  test("a flex row is HORIZONTAL even with one child", () => {
    const row = frame("row", [0, 0, 100, 20], { display: "flex" }, [frame("a", [0, 0, 20, 20])]);
    expect(layoutOf(row).container?.mode).toBe("HORIZONTAL");
  });

  test("a flex column is VERTICAL", () => {
    const col = frame("col", [0, 0, 20, 50], { display: "flex", flexDirection: "column" }, [frame("a", [0, 0, 20, 20]), frame("b", [0, 30, 20, 20])]);
    expect(layoutOf(col).container?.mode).toBe("VERTICAL");
  });

  test("block children sharing a line are HORIZONTAL", () => {
    const line = frame("line", [0, 0, 100, 20], {}, [frame("a", [0, 0, 40, 20], { display: "inline-block" }), frame("b", [50, 0, 40, 20], { display: "inline-block" })]);
    expect(layoutOf(line).container?.mode).toBe("HORIZONTAL");
  });

  test("stacked blocks are VERTICAL", () => {
    const stack = frame("stack", [0, 0, 100, 50], {}, [frame("a", [0, 0, 100, 20]), frame("b", [0, 30, 100, 20])]);
    expect(layoutOf(stack).container?.mode).toBe("VERTICAL");
  });

  test("a grid with equal columns is GRID with FLEX columns", () => {
    const grid = frame("grid", [0, 0, 200, 50], { display: "grid", gridCols: "100px 100px", gridRows: "50px" });
    expect(layoutOf(grid).container).toMatchObject({ mode: "GRID", cols: [{ type: "FLEX", px: 100 }, { type: "FLEX", px: 100 }], rows: [{ type: "FIXED", px: 50 }] });
  });

  test("a grid with unequal columns is GRID with FIXED columns", () => {
    const grid = frame("grid", [0, 0, 300, 50], { display: "grid", gridCols: "100px 200px", gridRows: "50px" });
    expect(layoutOf(grid).container).toMatchObject({ mode: "GRID", cols: [{ type: "FIXED", px: 100 }, { type: "FIXED", px: 200 }] });
  });
});

test("the measured gap between children becomes the gap, rounded to 0.5", () => {
  const row = frame("row", [0, 0, 60, 10], { display: "flex" }, [frame("a", [0, 0, 10, 10]), frame("b", [22.3, 0, 10, 10]), frame("c", [44.7, 0, 10, 10])]);
  expect(layoutOf(row).container).toMatchObject({ gap: 12.5 });
});

describe("gap grouping", () => {
  const stack = (secondGap: number) =>
    frame("stack", [0, 0, 100, 100], {}, [frame("a", [0, 0, 100, 10]), frame("b", [0, 25, 100, 10]), frame("c", [0, 35 + secondGap, 100, 10])]);

  test("gaps of 15 and 18 read as one gap", () => {
    expect(tags(normalize(stack(18)))).toEqual(["a", "b", "c"]);
  });

  test("gaps of 15 and 19 split into a stack at the wide gap", () => {
    const out = normalize(stack(19));
    expect(tags(out)).toEqual(["stack", "c"]);
    expect(tags(childAt(out, 0))).toEqual(["a", "b"]);
  });
});

test("margins on the first and last child of a start-aligned stack become the parent's padding", () => {
  const stack = frame("stack", [0, 0, 100, 100], {}, [
    frame("a", [0, 10, 100, 30], { margin: [10, 0, 0, 0] }),
    frame("b", [0, 50, 100, 40], { margin: [0, 0, 10, 0] }),
  ]);
  expect(layoutOf(stack).container?.pad).toEqual([10, 0, 10, 0]);
});

describe("a child with margins gets an offset wrapper padded by them", () => {
  const child = () => frame("a", [80, 10, 40, 20], { margin: [4, 6, 4, 6] });
  const expectOffset = (parent: FrameEl) => {
    const wrapper = childAt(normalize(parent), 0);
    expect(wrapper).toMatchObject({ tag: "offset", box: [74, 6, 52, 28], style: { pad: [4, 6, 4, 6] } });
    expect(childAt(wrapper, 0)).toMatchObject({ tag: "a", style: { margin: [0, 0, 0, 0] } });
  };

  test.each(["center", "space-between"])("in a %s row", (justify) => {
    expectOffset(frame("row", [0, 0, 200, 40], { display: "flex", justify }, [child()]));
  });

  test("in a grid", () => {
    expectOffset(frame("grid", [0, 0, 200, 40], { display: "grid", gridCols: "200px", gridRows: "40px" }, [child()]));
  });
});

test("a block aligned against the majority of its siblings gets a full-width align wrapper", () => {
  const stack = frame("stack", [0, 0, 200, 50], {}, [frame("a", [0, 0, 100, 10]), frame("b", [0, 20, 100, 10]), frame("c", [100, 40, 100, 10])]);
  const out = normalize(stack);
  expect(tags(out)).toEqual(["a", "b", "align"]);
  expect(childAt(out, 2).box).toEqual([0, 40, 200, 10]);
  expect(tags(childAt(out, 2))).toEqual(["c"]);
});

describe("sizing", () => {
  test("a flex-grow child fills the main axis and its fixed sibling does not", () => {
    const grow = frame("grow", [0, 0, 250, 50], { flexGrow: "1" });
    const fixed = frame("fixed", [250, 0, 50, 50]);
    const row = inside(frame("row", [0, 0, 300, 50], { display: "flex" }, [grow, fixed]));
    expect(layoutOf(grow, row).place.w).toBe("FILL");
    expect(layoutOf(fixed, row).place.w).toBe("FIXED");
  });

  test("a stretched child fills the cross axis, a shorter or self-centered one does not", () => {
    const stretched = frame("stretched", [0, 0, 100, 50]);
    const short = frame("short", [100, 0, 100, 20]);
    const centered = frame("centered", [200, 0, 100, 50], { alignSelf: "center" });
    const row = inside(frame("row", [0, 0, 300, 50], { display: "flex" }, [stretched, short, centered]));
    expect(layoutOf(stretched, row).place.h).toBe("FILL");
    expect(layoutOf(short, row).place.h).toBe("FIXED");
    expect(layoutOf(centered, row).place.h).toBe("FIXED");
  });

  test("a frame sized to its content plus padding hugs, a wider one is fixed", () => {
    const row = (w: number) =>
      frame("row", [0, 0, w, 20], { display: "flex", align: "flex-start", pad: [5, 5, 5, 5] }, [frame("a", [5, 5, 20, 10]), frame("b", [35, 5, 20, 10])]);
    expect(layoutOf(row(60)).place).toMatchObject({ w: "HUG", h: "HUG" });
    expect(layoutOf(row(80)).place).toMatchObject({ w: "FIXED", h: "HUG" });
  });

  test("single-line text hugs its width", () => {
    expect(layoutOf(text([0, 0, 120, 20])).place).toMatchObject({ w: "HUG", h: "HUG" });
  });

  test("multi-line text has a fixed width and hugs its height", () => {
    expect(layoutOf(text([0, 0, 120, 60])).place).toMatchObject({ w: "FIXED", h: "HUG" });
  });

  test("an element with no parent never fills", () => {
    const root = frame("root", [0, 0, 800, 100], { flexGrow: "1" });
    expect(layoutOf(root).place).toMatchObject({ w: "FIXED", h: "FIXED" });
  });

  test("max-width carries over only when the element fills", () => {
    const capped = frame("capped", [0, 0, 600, 40], { maxWidth: "600px" });
    const narrow = frame("narrow", [0, 50, 400, 40], { maxWidth: "600px" });
    const stack = inside(frame("stack", [0, 0, 800, 90], {}, [capped, narrow]));
    expect(layoutOf(capped, stack)).toMatchObject({ maxWidth: 600, place: { w: "FILL" } });
    const loose = layoutOf(narrow, stack);
    expect(loose.place.w).toBe("FIXED");
    expect(loose.maxWidth).toBeUndefined();
  });
});

describe("absolute children", () => {
  const place = (box: Box) => {
    const child = frame("abs", box, { position: "absolute" });
    return layoutOf(child, inside(frame("parent", [100, 100, 200, 100], {}, [child]))).place;
  };

  test("sit relative to the parent box, pinned to the top left when they touch neither far edge", () => {
    expect(place([110, 120, 30, 30])).toEqual({ positioning: "ABSOLUTE", w: "FIXED", h: "FIXED", x: 10, y: 20, constraints: { horizontal: "MIN", vertical: "MIN" } });
  });

  test("pin to the far edges they touch", () => {
    expect(place([270, 170, 30, 30])).toMatchObject({ x: 170, y: 70, constraints: { horizontal: "MAX", vertical: "MAX" } });
  });

  test("stretch when they touch both edges", () => {
    expect(place([100, 100, 200, 100])).toMatchObject({ x: 0, y: 0, constraints: { horizontal: "STRETCH", vertical: "STRETCH" } });
  });
});

describe("grid cells", () => {
  const grid = (child: El) =>
    inside(frame("grid", [0, 0, 210, 110], { display: "grid", gridCols: "100px 100px", gridRows: "50px 50px", gap: [10, 10] }, [child]));
  const cellOf = (box: Box) => {
    const child = frame("cell", box);
    return layoutOf(child, grid(child)).place;
  };

  test("row and column come from the child's box", () => {
    expect(cellOf([110, 60, 100, 50])).toMatchObject({ cell: { row: 1, col: 1, rowSpan: 1, colSpan: 1 } });
  });

  test("a child across both columns spans them", () => {
    expect(cellOf([0, 0, 210, 50])).toMatchObject({ cell: { row: 0, col: 0, rowSpan: 1, colSpan: 2 } });
  });

  test("a child centered in its cell is CENTER on both axes", () => {
    expect(cellOf([30, 75, 40, 20])).toMatchObject({ cell: { row: 1, col: 0, h: "CENTER", v: "CENTER" } });
  });

  test("a child in the far corner of its cell is MAX on both axes", () => {
    expect(cellOf([160, 30, 50, 20])).toMatchObject({ cell: { row: 0, col: 1, h: "MAX", v: "MAX" } });
  });
});

test("pseudo elements become children: a flow ::before first, the rest last, absolute ones absolute", () => {
  const pseudo = (which: Pseudo["which"], box: Box, flow: boolean): Pseudo => ({ which, box, flow, style: STYLE });
  const host = frame("host", [0, 0, 100, 50], {}, [frame("a", [0, 20, 100, 10])], [
    pseudo("after", [0, 40, 100, 10], true),
    pseudo("before", [0, 0, 10, 10], false),
    pseudo("before", [0, 0, 100, 10], true),
  ]);
  const out = normalize(host);
  expect(out.kind === "frame" ? out.children.map((c) => [c.tag, isAbsolute(c)]) : []).toEqual([
    ["::before", false], ["a", false], ["::after", false], ["::before", true],
  ]);
});

describe("translateY on a flow child", () => {
  test("a downward shift becomes an offset wrapper with top padding", () => {
    const moved = frame("moved", [0, 30, 100, 20], { transform: "matrix(1, 0, 0, 1, 0, 10)" });
    const wrapper = childAt(normalize(frame("stack", [0, 0, 100, 100], {}, [moved])), 0);
    expect(wrapper).toMatchObject({ tag: "offset", box: [0, 20, 100, 30], style: { pad: [10, 0, 0, 0] } });
    expect(childAt(wrapper, 0)).toMatchObject({ tag: "moved", style: { transform: "none" } });
  });

  test("a centered child shifted up keeps its center with twice the shift as bottom padding", () => {
    const moved = frame("moved", [0, 30, 100, 20], { transform: "matrix(1, 0, 0, 1, 0, -10)" });
    const wrapper = childAt(normalize(frame("stack", [0, 0, 100, 100], {}, [moved])), 0);
    expect(wrapper).toMatchObject({ tag: "offset", box: [0, 30, 100, 40], style: { pad: [0, 0, 20, 0] } });
  });
});

test("paint order puts positioned boxes above static ones, then orders by z-index", () => {
  const els = [
    frame("z2", [0, 0, 1, 1], { position: "relative", zIndex: "2" }),
    frame("static", [0, 0, 1, 1]),
    frame("auto", [0, 0, 1, 1], { position: "relative" }),
    frame("below", [0, 0, 1, 1], { position: "relative", zIndex: "-1" }),
    frame("z1", [0, 0, 1, 1], { position: "absolute", zIndex: "1" }),
  ];
  expect([...els].sort((a, b) => paintOrder(a) - paintOrder(b)).map((e) => e.tag)).toEqual(["below", "static", "auto", "z1", "z2"]);
});

test("rotation comes from a matrix transform, counterclockwise positive", () => {
  const rotated = (transform: string) => layoutOf(frame("r", [0, 0, 10, 10], { transform })).rotation;
  expect(rotated("matrix(0.866025, 0.5, -0.5, 0.866025, 0, 0)")).toBe(-30);
  expect(rotated("matrix(1, 0, 0, 1, 5, 5)")).toBe(0);
});
