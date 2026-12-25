import { describe, expect, test } from "bun:test";
import {
  bordersOverlay,
  gridCellCollisions,
  isAbsolute,
  layerOrder,
  layoutOf,
  linesCut,
  normalize,
  paintOrder,
  textMismatch,
  type Parent,
} from "../src/core/layout";
import type { Box, El, FrameEl, Pseudo, Style } from "../src/core/snapshot";
import { frame, STYLE, words } from "./fixture";

const text = (box: Box): El => ({ ...words("p", "Lorem ipsum", { lineHeight: 20 }), box, content: box });

function inside(el: FrameEl): Parent {
  const { container, flow } = layoutOf(el);

  if (!container) throw new Error("a frame always has a container");

  return { el, container, flow, w: "FIXED", h: "FIXED" };
}

const tags = (el: El) => (el.kind === "frame" ? el.children.map((c) => c.tag) : []);

const childAt = (el: El, i: number): El => {
  if (el.kind !== "frame" || !el.children[i]) throw new Error(`no child ${i}`);

  return el.children[i];
};

describe("direction", () => {
  test("a flex row, even with one child, or blocks sharing a line are HORIZONTAL; a flex column or stacked blocks are VERTICAL", () => {
    const row = frame("row", [0, 0, 100, 20], { display: "flex" }, [frame("a", [0, 0, 20, 20])]);

    const col = frame("col", [0, 0, 20, 50], { display: "flex", flexDirection: "column" }, [
      frame("a", [0, 0, 20, 20]),
      frame("b", [0, 30, 20, 20]),
    ]);

    const line = frame("line", [0, 0, 100, 20], {}, [
      frame("a", [0, 0, 40, 20], { display: "inline-block" }),
      frame("b", [50, 0, 40, 20], { display: "inline-block" }),
    ]);

    const stack = frame("stack", [0, 0, 100, 50], {}, [frame("a", [0, 0, 100, 20]), frame("b", [0, 30, 100, 20])]);
    expect([row, col, line, stack].map((el) => layoutOf(el).container?.mode)).toEqual([
      "HORIZONTAL",
      "VERTICAL",
      "HORIZONTAL",
      "VERTICAL",
    ]);
  });

  test("a grid is GRID, with FLEX columns when they are equal and FIXED ones when they are not", () => {
    const equal = frame("grid", [0, 0, 200, 50], { display: "grid", gridCols: "100px 100px", gridRows: "50px" });
    expect(layoutOf(equal).container).toMatchObject({
      mode: "GRID",
      cols: [
        { type: "FLEX", px: 100 },
        { type: "FLEX", px: 100 },
      ],
      rows: [{ type: "FIXED", px: 50 }],
    });
    const unequal = frame("grid", [0, 0, 300, 50], { display: "grid", gridCols: "100px 200px", gridRows: "50px" });
    expect(layoutOf(unequal).container).toMatchObject({
      mode: "GRID",
      cols: [
        { type: "FIXED", px: 100 },
        { type: "FIXED", px: 200 },
      ],
    });
  });
});

test("the measured gap between children becomes the gap, rounded to 0.5", () => {
  const row = frame("row", [0, 0, 60, 10], { display: "flex" }, [
    frame("a", [0, 0, 10, 10]),
    frame("b", [22.3, 0, 10, 10]),
    frame("c", [44.7, 0, 10, 10]),
  ]);

  expect(layoutOf(row).container).toMatchObject({ gap: 12.5 });
});

describe("gap grouping", () => {
  const stack = (secondGap: number) =>
    frame("stack", [0, 0, 100, 100], {}, [
      frame("a", [0, 0, 100, 10]),
      frame("b", [0, 25, 100, 10]),
      frame("c", [0, 35 + secondGap, 100, 10]),
    ]);

  test("gaps of 15 and 18 read as one gap, 15 and 19 split into a stack at the wide gap", () => {
    expect(tags(normalize(stack(18)))).toEqual(["a", "b", "c"]);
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

  test.each([
    ["center row", { display: "flex", justify: "center" }],
    ["space-between row", { display: "flex", justify: "space-between" }],
    ["grid", { display: "grid", gridCols: "200px", gridRows: "40px" }],
  ])("in a %s", (_, style) => {
    expectOffset(frame("parent", [0, 0, 200, 40], style, [child()]));
  });
});

test("a block aligned against the majority of its siblings gets a full-width align wrapper", () => {
  const stack = frame("stack", [0, 0, 200, 50], {}, [
    frame("a", [0, 0, 100, 10]),
    frame("b", [0, 20, 100, 10]),
    frame("c", [100, 40, 100, 10]),
  ]);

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
      frame("row", [0, 0, w, 20], { display: "flex", align: "flex-start", pad: [5, 5, 5, 5] }, [
        frame("a", [5, 5, 20, 10]),
        frame("b", [35, 5, 20, 10]),
      ]);

    expect(layoutOf(row(60)).place).toMatchObject({ w: "HUG", h: "HUG" });
    expect(layoutOf(row(80)).place).toMatchObject({ w: "FIXED", h: "HUG" });
  });

  test("single-line text hugs its width, multi-line text has a fixed width and hugs its height", () => {
    expect(layoutOf(text([0, 0, 120, 20])).place).toMatchObject({ w: "HUG", h: "HUG" });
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

describe("grid columns the page sized by their content", () => {
  const header = (gridTemplate: string | undefined, over: Partial<Style> = {}, action = 60) => {
    const title = frame("title", [0, 0, 194 - action, 20]);
    const badge = frame("badge", [200 - action, 0, action, 20]);

    return frame(
      "header",
      [0, 0, 200, 20],
      {
        display: "grid",
        gridCols: `${194 - action}px ${action}px`,
        gridRows: "20px",
        gap: [0, 6],
        gridTemplate,
        ...over,
      },
      [title, badge],
    );
  };

  const cols = (el: FrameEl) => {
    const { container } = layoutOf(el);

    return container?.mode === "GRID" && container.cols.map((c) => (c.type === "FLEX" ? `${c.fr}fr` : c.type));
  };

  test("an auto column beside a flexible one hugs, and its child keeps its own width while the other child fills", () => {
    const el = header("1fr auto");
    expect(cols(el)).toEqual(["1fr", "HUG"]);
    expect(el.children.map((c) => layoutOf(c, inside(el)).place.w)).toEqual(["FILL", "FIXED"]);
    expect(layoutOf(el).flow).toBe(true);
  });

  test("weights, repeat() and line names are read, and a fixed track stays fixed", () => {
    const three = (gridTemplate: string, gridCols: string) =>
      frame("grid", [0, 0, 300, 20], { display: "grid", gridCols, gridRows: "20px", gridTemplate });

    expect(cols(three("[a] 2fr [b] minmax(0px, 1fr) [c]", "200px 100px"))).toEqual(["2fr", "1fr"]);
    expect(cols(three("60px repeat(2, minmax(0px, 1fr))", "60px 120px 120px"))).toEqual(["FIXED", "1fr", "1fr"]);
  });

  test("a template that does not explain the drawn columns changes nothing", () => {
    const plain = cols(header(undefined));
    expect(plain).toEqual(["FIXED", "FIXED"]);

    for (const template of [
      "1fr",
      "1fr 1fr",
      "repeat(auto-fill, minmax(10px, 1fr))",
      "repeat(9999999999, 1fr)",
      "subgrid",
      "auto auto",
    ])
      expect(cols(header(template))).toEqual(plain);
  });

  test("an auto column wider than its content stays fixed", () => {
    const el = header("1fr auto");
    const loose = { ...el, children: [el.children[0], frame("badge", [160, 0, 40, 20])] };
    expect(cols(loose)).toEqual(["1fr", "FIXED"]);
  });

  test("the only child of a frame in a hug column does not stop the frame from hugging", () => {
    const el = header("1fr auto");
    const badge = frame("badge", [140, 0, 60, 20], {}, [frame("inner", [140, 0, 60, 20])]);
    const held = { ...el, children: [el.children[0], badge] };
    expect(layoutOf(badge, inside(held)).place.w).toBe("HUG");
    expect(layoutOf(badge, inside({ ...held, style: { ...held.style, gridTemplate: undefined } })).place.w).toBe(
      "FILL",
    );
  });
});

describe("single-line text as wide as its grid cell", () => {
  const cell = (contentWidth: number, textAlign = "start") => {
    const label: El = {
      ...words("span", "Desktop", { lineHeight: 20 }),
      box: [0, 0, 50, 20],
      content: [0, 0, contentWidth, 20],
      style: { ...STYLE, textAlign },
    };

    return layoutOf(
      label,
      inside(frame("grid", [0, 0, 50, 20], { display: "grid", gridCols: "50px", gridRows: "20px" }, [label])),
    ).place;
  };

  test("hugs, so a wider font cannot wrap it, and grows away from the side the text is aligned to", () => {
    expect(cell(50)).toMatchObject({ w: "HUG", cell: { h: "MIN" } });
    expect(cell(50, "right")).toMatchObject({ w: "HUG", cell: { h: "MAX" } });
    expect(cell(50, "center")).toMatchObject({ w: "HUG", cell: { h: "CENTER" } });
  });

  test("still fills a cell with room to spare", () => {
    expect(cell(30).w).toBe("FILL");
  });
});

describe("textMismatch", () => {
  const drawn = (text: string, box: Box, content = box, style: Partial<Style> = {}) => ({
    ...words("p", text, { size: 14, lineHeight: 20 }),
    box,
    content,
    style: { ...STYLE, ...style },
  });

  const one = drawn("Desktop", [140, 0, 50, 17]);

  test("accepts ink a little inside or wider than the glyph box, measured from the screen's edge", () => {
    expect(textMismatch(one, [41, 3, 48, 13], 100, 0)).toBeUndefined();
    expect(textMismatch(one, [40, 3, 56, 13], 100, 0)).toBeUndefined();
    expect(textMismatch(one, [40, 6, 48, 7], 100, 0)).toBeUndefined();
  });

  test("names another number of lines", () => {
    expect(textMismatch(one, [40, 3, 40, 31], 100, 0)).toBe("wraps onto 2 lines instead of 1");
    expect(textMismatch(drawn("A long note", [0, 0, 80, 57]), [0, 3, 80, 31], 0, 0)).toBe(
      "wraps onto 2 lines instead of 3",
    );
  });

  test("names a sideways shift, and accepts text that grew from its right edge", () => {
    expect(textMismatch(one, [52, 3, 50, 13], 100, 0)).toBe("sits 12 px too far right");
    expect(textMismatch(one, [30, 3, 48, 13], 100, 0)).toBe("sits 10 px too far left");
    expect(textMismatch(one, [28, 3, 62, 13], 100, 0)).toBeUndefined();
  });

  test("names an up or down shift past the tolerance", () => {
    expect(textMismatch(one, [40, 3, 48, 13], 100, 4)).toBeUndefined();
    expect(textMismatch(one, [40, 3, 48, 13], 100, 10)).toBe("sits 10 px too far down");
    expect(textMismatch(one, [40, 3, 48, 13], 100, -6)).toBe("sits 6 px too far up");
  });

  test("ignores text the page cuts off", () => {
    const cut = drawn("Very long text", [0, 0, 50, 20], [0, 0, 160, 20], { overflow: "hidden" });
    expect(textMismatch(cut, [20, 3, 30, 31], 0, 0)).toBeUndefined();
  });
});

describe("a table row with a collapsed border", () => {
  const cell = frame("td", [0, 0, 100, 53], { display: "table-cell" });
  const row = (display: string) => frame("tr", [0, 0, 100, 53], { display, border: [0, 0, 3, 0] }, [cell]);

  test("hugs the cells its border is drawn over, unlike a box whose border takes room", () => {
    expect(["table-row", "block"].map((display) => layoutOf(row(display)).place.h)).toEqual(["HUG", "FIXED"]);
    expect(["table-row", "block"].map((display) => bordersOverlay(row(display)))).toEqual([true, false]);
  });
});

describe("absolute children", () => {
  const place = (box: Box) => {
    const child = frame("abs", box, { position: "absolute" });

    return layoutOf(child, inside(frame("parent", [100, 100, 200, 100], {}, [child]))).place;
  };

  test("sit relative to the parent box, pinned to the top left, to the far edges they touch, or stretched across both", () => {
    expect(place([110, 120, 30, 30])).toEqual({
      positioning: "ABSOLUTE",
      w: "FIXED",
      h: "FIXED",
      x: 10,
      y: 20,
      constraints: { horizontal: "MIN", vertical: "MIN" },
    });
    expect(place([270, 170, 30, 30])).toMatchObject({
      x: 170,
      y: 70,
      constraints: { horizontal: "MAX", vertical: "MAX" },
    });
    expect(place([100, 100, 200, 100])).toMatchObject({
      x: 0,
      y: 0,
      constraints: { horizontal: "STRETCH", vertical: "STRETCH" },
    });
  });
});

describe("grid cells", () => {
  const grid = (child: El) =>
    inside(
      frame(
        "grid",
        [0, 0, 210, 110],
        { display: "grid", gridCols: "100px 100px", gridRows: "50px 50px", gap: [10, 10] },
        [child],
      ),
    );

  const cellOf = (box: Box) => {
    const child = frame("cell", box);

    return layoutOf(child, grid(child)).place;
  };

  test("row and column come from the child's box, and a child across both columns spans them", () => {
    expect(cellOf([110, 60, 100, 50])).toMatchObject({ cell: { row: 1, col: 1, rowSpan: 1, colSpan: 1 } });
    expect(cellOf([0, 0, 210, 50])).toMatchObject({ cell: { row: 0, col: 0, rowSpan: 1, colSpan: 2 } });
  });

  test("a child centered in its cell is CENTER on both axes, one in its far corner is MAX", () => {
    expect(cellOf([30, 75, 40, 20])).toMatchObject({ cell: { row: 1, col: 0, h: "CENTER", v: "CENTER" } });
    expect(cellOf([160, 30, 50, 20])).toMatchObject({ cell: { row: 0, col: 1, h: "MAX", v: "MAX" } });
  });

  test("overlapping grid items fall back to absolute positioning instead of colliding in one cell", () => {
    const first = frame("a", [0, 0, 100, 50]);
    const second = frame("b", [10, 10, 80, 30]);

    const host = frame("grid", [0, 0, 200, 100], { display: "grid", gridCols: "100px 100px", gridRows: "50px 50px" }, [
      first,
      second,
    ]);

    const parent = inside(host);

    expect(gridCellCollisions(host).has(first)).toBe(false);
    expect(gridCellCollisions(host).has(second)).toBe(true);
    expect(layoutOf(first, parent).place).toMatchObject({ positioning: "AUTO", cell: { row: 0, col: 0 } });
    expect(layoutOf(second, parent).place).toMatchObject({ positioning: "ABSOLUTE", x: 10, y: 10 });
  });
});

test("pseudo elements become children: a flow ::before first, the rest last, absolute ones absolute", () => {
  const pseudo = (which: Pseudo["which"], box: Box, flow: boolean): Pseudo => ({ which, box, flow, style: STYLE });

  const host = frame(
    "host",
    [0, 0, 100, 50],
    {},
    [frame("a", [0, 20, 100, 10])],
    [
      pseudo("after", [0, 40, 100, 10], true),
      pseudo("before", [0, 0, 10, 10], false),
      pseudo("before", [0, 0, 100, 10], true),
    ],
  );

  const out = normalize(host);
  expect(out.kind === "frame" ? out.children.map((c) => [c.tag, isAbsolute(c)]) : []).toEqual([
    ["::before", false],
    ["a", false],
    ["::after", false],
    ["::before", true],
  ]);
});

describe("translateY on a flow child", () => {
  test("a downward shift becomes an offset wrapper with top padding, an upward one keeps the center with twice the shift as bottom padding", () => {
    const moved = frame("moved", [0, 30, 100, 20], { transform: "matrix(1, 0, 0, 1, 0, 10)" });
    const wrapper = childAt(normalize(frame("stack", [0, 0, 100, 100], {}, [moved])), 0);
    expect(wrapper).toMatchObject({ tag: "offset", box: [0, 20, 100, 30], style: { pad: [10, 0, 0, 0] } });
    expect(childAt(wrapper, 0)).toMatchObject({ tag: "moved", style: { transform: "none" } });
    const up = frame("moved", [0, 30, 100, 20], { transform: "matrix(1, 0, 0, 1, 0, -10)" });
    expect(childAt(normalize(frame("stack", [0, 0, 100, 100], {}, [up])), 0)).toMatchObject({
      tag: "offset",
      box: [0, 30, 100, 40],
      style: { pad: [0, 0, 20, 0] },
    });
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

  expect([...els].sort((a, b) => paintOrder(a) - paintOrder(b)).map((e) => e.tag)).toEqual([
    "below",
    "static",
    "auto",
    "z1",
    "z2",
  ]);

  const staticZ3 = frame("static-z3", [0, 0, 1, 1], { zIndex: "3" });
  const staticZ1 = frame("static-z1", [0, 0, 1, 1], { zIndex: "1" });
  expect(paintOrder(staticZ3, true)).toBe(3);
  expect(paintOrder(staticZ3, true)).toBeGreaterThan(paintOrder(staticZ1, true));
  expect(paintOrder(staticZ3, false)).toBe(-0.5);
});

describe("a wrapped flex row", () => {
  // Two lines of two 40px items, 10px apart both ways, in a 100px row.
  const wrapped = () =>
    frame("row", [0, 0, 100, 70], { display: "flex", flexWrap: "wrap", gap: [10, 10] }, [
      frame("a", [0, 0, 40, 30]),
      frame("b", [50, 0, 40, 30]),
      frame("c", [0, 40, 40, 30]),
      frame("d", [50, 40, 40, 30]),
    ]);

  test("measures its gap between neighbors on one line, never across the line break, and spaces lines by the row gap", () => {
    expect(layoutOf(wrapped()).container).toMatchObject({ mode: "HORIZONTAL", wrap: true, gap: 10, rowGap: 10 });
  });

  test("falls back to the CSS gap when every item sits on a line of its own", () => {
    const column = frame("row", [0, 0, 100, 70], { display: "flex", flexWrap: "wrap", gap: [10, 12] }, [
      frame("a", [0, 0, 100, 30]),
      frame("b", [0, 40, 100, 30]),
    ]);

    expect(layoutOf(column).container).toMatchObject({ gap: 12, rowGap: 10 });
  });

  test("keeps its items as they are, without splitting them into stacks at the line break", () => {
    expect(tags(normalize(wrapped()))).toEqual(["a", "b", "c", "d"]);
  });
});

describe("layer order", () => {
  test("in a grid every child moves, so an earlier child with a higher z-index paints above a later one", () => {
    const children = [frame("overlay", [0, 0, 10, 10], { zIndex: "2" }), frame("tile", [0, 0, 10, 10])];
    expect(layerOrder(children, () => true, true).map((i) => children[i].tag)).toEqual(["tile", "overlay"]);
  });

  test("in a stack only absolute children move, above or below the flow by their z-index", () => {
    const children = [
      frame("below", [0, 0, 10, 10], { position: "absolute", zIndex: "-1" }),
      frame("a", [0, 0, 10, 10]),
      frame("b", [0, 0, 10, 10]),
      frame("badge", [0, 0, 10, 10], { position: "absolute" }),
    ];

    const order = layerOrder(children, (i) => isAbsolute(children[i]), true);
    expect(order.map((i) => children[i].tag)).toEqual(["below", "a", "b", "badge"]);
  });

  test("a full-bleed background stays behind raised content even when a lower flow sibling follows", () => {
    const content = frame("content", [0, 0, 100, 80], { zIndex: "1" }, [
      frame("title", [0, 0, 100, 80], { position: "relative", zIndex: "2" }),
    ]);

    const background = frame("background", [0, 0, 100, 100], { position: "absolute", zIndex: "1" });
    const footer = frame("footer", [0, 80, 100, 20], { position: "relative", zIndex: "0" });
    const children = [content, background, footer];
    const order = layerOrder(children, (i) => isAbsolute(children[i]), false);
    expect(order.map((i) => children[i].tag)).toEqual(["background", "content", "footer"]);
  });

  test("a wrapper made for a child's margin or shift paints where the child did, so its z-index survives", () => {
    const raised = frame("raised", [0, 10, 100, 40], { margin: [10, 0, 0, 0], zIndex: "2" });

    const grid = frame("grid", [0, 0, 200, 50], { display: "grid", gridCols: "100px 100px", gridRows: "50px" }, [
      raised,
      frame("tile", [100, 0, 100, 50]),
    ]);

    const wrapper = childAt(normalize(grid), 0);
    expect(wrapper.tag).toBe("offset");
    expect(paintOrder(wrapper, true)).toBe(2);
  });
});

test("rotation comes from a matrix transform, counterclockwise positive", () => {
  const rotated = (transform: string) => layoutOf(frame("r", [0, 0, 10, 10], { transform })).rotation;
  expect(rotated("matrix(0.866025, 0.5, -0.5, 0.866025, 0, 0)")).toBe(-30);
  expect(rotated("matrix(1, 0, 0, 1, 5, 5)")).toBe(0);
});

describe("auto layout is kept only where it puts children where the browser drew them", () => {
  const row = (boxes: Box[], style: Partial<Style> = {}) =>
    frame(
      "row",
      [0, 0, 300, 50],
      { display: "flex", ...style },
      boxes.map((b, i) => frame(`c${i}`, b)),
    );

  const places = (el: FrameEl) => el.children.map((c) => layoutOf(c, inside(el)).place);

  test("an evenly spaced row stays auto layout", () => {
    const even = row([
      [0, 0, 80, 50],
      [100, 0, 80, 50],
      [200, 0, 80, 50],
    ]);

    expect(layoutOf(even).flow).toBe(true);
    expect(places(even).map((p) => p.positioning)).toEqual(["AUTO", "AUTO", "AUTO"]);
  });

  test("a row whose gaps differ places its children absolutely where the browser drew them", () => {
    const uneven = row([
      [0, 0, 80, 50],
      [90, 0, 80, 50],
      [210, 0, 80, 50],
    ]);

    expect(layoutOf(uneven).flow).toBe(false);
    expect(places(uneven)).toMatchObject([
      { positioning: "ABSOLUTE", x: 0, y: 0 },
      { positioning: "ABSOLUTE", x: 90, y: 0 },
      { positioning: "ABSOLUTE", x: 210, y: 0 },
    ]);
  });

  test("a carousel that translates a slide out of document order is placed as drawn, with no negative sizes", () => {
    const track = row([
      [200, 0, 100, 50],
      [0, 0, 100, 50],
      [100, 0, 100, 50],
    ]);

    const sizes: number[] = [];

    const visit = (el: El) => {
      sizes.push(el.box[2], el.box[3]);

      if (el.kind === "frame") el.children.forEach(visit);
    };

    visit(normalize(frame("page", [0, 0, 300, 50], {}, [track])));

    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(0);
    expect(layoutOf(track).flow).toBe(false);
    expect(places(track).map((p) => p.positioning === "ABSOLUTE" && p.x)).toEqual([200, 0, 100]);
  });

  test("a row whose children overlap through a negative gap is not auto layout, since Figma has no negative spacing in the audit", () => {
    const overlapping = row([
      [0, 0, 100, 50],
      [90, 0, 100, 50],
    ]);

    expect(layoutOf(overlapping).flow).toBe(false);
    expect(layoutOf(overlapping).container).toMatchObject({ gap: 0 });
  });

  test("a negative margin never becomes negative padding, which Figma rejects", () => {
    const pulled = frame("pulled", [100, -10, 100, 60], { margin: [-10, 0, 0, 0] });
    const centered = frame("row", [0, 0, 300, 50], { display: "flex", justify: "center" }, [pulled]);
    const pads: number[] = [];

    const visit = (el: El) => {
      if (el.kind !== "frame") return;
      pads.push(...el.style.pad, ...(layoutOf(el).container?.pad ?? []));
      el.children.forEach(visit);
    };

    visit(normalize(centered));

    expect(Math.min(...pads)).toBeGreaterThanOrEqual(0);
  });

  test("a frame that is not auto layout never hugs, so it keeps the size the browser drew", () => {
    const uneven = row(
      [
        [0, 0, 80, 50],
        [90, 0, 80, 50],
        [210, 0, 90, 50],
      ],
      {},
    );

    expect(layoutOf(uneven).place).toMatchObject({ w: "FIXED", h: "FIXED" });
  });
});

describe("CSS fidelity in layout", () => {
  const txt = (tag: string, str: string, box: Box, style: Partial<Style> = {}) => ({
    ...words(tag, str, { lineHeight: 20 }),
    box,
    content: box,
    style: { ...STYLE, ...style },
  });

  test("a rotated absolute box places its unrotated origin so the rotated bounds match the browser", () => {
    const rotated = {
      ...frame("rot", [100, 100, 20, 100], {
        position: "absolute",
        transform: "matrix(0, 1, -1, 0, 0, 0)",
      }),
      size: [100, 20] satisfies [number, number],
    };

    const host = frame("host", [0, 0, 300, 300], {}, [rotated]);
    const layout = layoutOf(rotated, inside(host));

    expect(layout.rotation).toBe(-90);
    expect(layout.place).toMatchObject({ positioning: "ABSOLUTE", x: 120, y: 100 });
  });

  test("stacking contexts and escaping positioned descendants raise paint order", () => {
    const plain = frame("plain", [0, 0, 10, 10]);
    const scaled = frame("scaled", [0, 0, 10, 10], { transform: "matrix(1, 0, 0, 1, 0, 0)" });

    const wrapper = frame("wrap", [0, 0, 10, 10], {}, [
      frame("inner", [0, 0, 10, 10], { position: "relative", zIndex: "2" }),
    ]);

    expect(paintOrder(scaled)).toBe(0);
    expect(paintOrder(scaled)).toBeGreaterThan(paintOrder(plain));
    expect(paintOrder(wrapper)).toBe(2);
  });

  test("grid columns that do not fill their container stay fixed tracks and keep GRID auto layout", () => {
    const reel = frame("reel", [0, 0, 200, 100], { display: "grid", gridCols: "200px 200px", gridRows: "100px" }, [
      frame("s1", [0, 0, 200, 100]),
      frame("s2", [200, 0, 200, 100]),
    ]);

    const layout = layoutOf(reel);
    expect(layout.flow).toBe(true);
    expect(layout.container).toMatchObject({
      mode: "GRID",
      cols: [
        { type: "FIXED", px: 200 },
        { type: "FIXED", px: 200 },
      ],
    });
  });

  test("flex-grow with max-content does not fill, and form fields keep their drawn width", () => {
    const title = frame("span", [0, 0, 80, 20], { flexGrow: "1", maxWidth: "max-content" });
    const flexRow = frame("div", [0, 0, 200, 20], { display: "flex" }, [title]);
    expect(layoutOf(flexRow).flow).toBe(true);
    expect(layoutOf(title, inside(flexRow)).place.w).toBe("FIXED");

    const input = frame("input", [0, 0, 280, 40], { pad: [8, 12, 8, 12] }, [txt("#text", "Email", [12, 10, 40, 20])]);
    expect(layoutOf(input).place).toMatchObject({ w: "FIXED", h: "FIXED" });
  });

  test("inline text and inline-block pills on one line group into a horizontal line wrapper", () => {
    const host = frame("p", [0, 0, 300, 60], {}, [
      txt("#text", "Check ", [0, 4, 50, 16], { display: "inline" }),
      frame("span.pill", [50, 0, 60, 24], { display: "inline-flex" }),
      txt("#text", "next line", [0, 34, 70, 16], { display: "inline" }),
    ]);

    const norm = normalize(host);
    expect(tags(norm)).toEqual(["line", "#text"]);
    const firstLine = childAt(norm, 0);
    expect(
      firstLine.kind === "frame" && firstLine.children[0].kind === "text" && firstLine.children[0].runs[0].text,
    ).toBe("Check\u00a0");
  });

  test("flex column wraps positive cross-axis margins so centered children keep auto layout", () => {
    const centered = frame("div", [50, 0, 100, 30], { margin: [0, 50, 0, 50] });

    const col = frame("div", [0, 0, 200, 80], { display: "flex", flexDirection: "column" }, [
      centered,
      frame("div", [0, 30, 200, 50]),
    ]);

    const norm = normalize(col);
    expect(norm.kind === "frame" && layoutOf(norm).flow).toBe(true);
    expect(tags(norm)).toEqual(["offset", "div"]);
  });

  test("overflow-clipped text reports truncated line count and keeps fixed width", () => {
    const clipped = {
      ...txt("p", "Very long text that overflows", [0, 0, 100, 20], { overflow: "hidden" }),
      content: [0, 0, 260, 20] satisfies Box,
    };

    expect(linesCut(clipped)).toBe(1);
    expect(layoutOf(clipped).place.w).toBe("FIXED");
  });

  test("text-wrap balance shrinks text box to measured line width, and safe/flow alignment keywords map", () => {
    const heading = {
      ...txt("h1", "Balanced heading", [0, 0, 400, 40], { textWrap: "balance" }),
      content: [50, 0, 300, 40] satisfies Box,
    };

    expect(normalize(heading).box).toEqual([50, 0, 300, 40]);

    const flex = frame("div", [0, 0, 200, 40], { display: "flex", justify: "safe center", align: "flow-end" });
    expect(layoutOf(flex).container).toMatchObject({ main: "CENTER", cross: "MAX" });
  });
});
