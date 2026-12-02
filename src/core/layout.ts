import { BLOCK_LEVEL, round, type Box, type El, type FrameEl, type Pseudo, type Style } from "./snapshot";

export type Sizing = "FIXED" | "HUG" | "FILL";

export type Align = "MIN" | "CENTER" | "MAX";

type Axis = "x" | "y";

type Pad = [top: number, right: number, bottom: number, left: number];

export type Track = { type: "FLEX" | "FIXED"; px: number };

export type Container =
  | {
      mode: "HORIZONTAL" | "VERTICAL";
      gap: number;
      main: Align | "SPACE_BETWEEN";
      cross: Align | "BASELINE";
      wrap: boolean;
      /** The gap between wrapped lines. */
      rowGap?: number;
      pad: Pad;
    }
  | { mode: "GRID"; cols: Track[]; rows: Track[]; gap: [row: number, col: number]; pad: Pad };

export type Cell = { row: number; col: number; rowSpan: number; colSpan: number; h: Align; v: Align };

type Constraint = "MIN" | "MAX" | "STRETCH";

export type Place =
  | { positioning: "AUTO"; w: Sizing; h: Sizing; cell?: Cell }
  | {
      positioning: "ABSOLUTE";
      w: Sizing;
      h: Sizing;
      x: number;
      y: number;
      constraints: { horizontal: Constraint; vertical: Constraint };
    };

export type Layout = { container?: Container; place: Place; maxWidth?: number; minHeight?: number; rotation: number };

export type Parent = { el: FrameEl; container: Container; w: Sizing; h: Sizing };

const TOL = 1.5;

/** Gaps within this of the tightest gap are one gap. Wider gaps split the stack. Sub-pixel layout makes an exact 3px read as 3.01. */
const GAP_SPREAD = 3.5;
const near = (a: number, b: number, tol = TOL) => Math.abs(a - b) <= tol;
const px = (v: string) => (v.endsWith("px") ? parseFloat(v) : undefined);

export const isAbsolute = (el: El) => el.style.position === "absolute" || el.style.position === "fixed";
const flowOf = (el: FrameEl) => el.children.filter((c) => !isAbsolute(c));
const start = (b: Box, a: Axis) => (a === "x" ? b[0] : b[1]);
const size = (b: Box, a: Axis) => (a === "x" ? b[2] : b[3]);
const end = (b: Box, a: Axis) => start(b, a) + size(b, a);
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

function contentBox(el: El): Box {
  const [x, y, w, h] = el.box;
  const { pad, border } = el.style;

  return [
    x + border[3] + pad[3],
    y + border[0] + pad[0],
    w - border[1] - border[3] - pad[1] - pad[3],
    h - border[0] - border[2] - pad[0] - pad[2],
  ];
}

function alignIn(b: Box, within: Box, a: Axis): Align {
  const lead = start(b, a) - start(within, a);
  const trail = end(within, a) - end(b, a);

  if (near(lead, 0)) return "MIN";

  if (near(lead, trail)) return "CENTER";

  if (near(trail, 0)) return "MAX";

  return lead < trail ? "MIN" : "MAX";
}

const gapsOf = (els: El[], a: Axis) => els.slice(1).map((c, i) => start(c.box, a) - end(els[i].box, a));

const overlaps = (p: Box, n: Box, a: Axis) => start(n, a) < end(p, a) && end(n, a) > start(p, a);

/** Gaps between neighbors on one line of a wrapped row or column, never across a line break. */
const lineGapsOf = (els: El[], a: Axis) => {
  const cross: Axis = a === "x" ? "y" : "x";

  return els
    .slice(1)
    .flatMap((c, i) =>
      overlaps(els[i].box, c.box, cross) && start(c.box, a) >= start(els[i].box, a)
        ? [start(c.box, a) - end(els[i].box, a)]
        : [],
    );
};

type Direction = "HORIZONTAL" | "VERTICAL" | "GRID";

const tracksOf = (v: string) =>
  v === "none"
    ? []
    : v
        .split(" ")
        .map((t) => parseFloat(t))
        .filter((n) => !Number.isNaN(n));

function directionOf(el: FrameEl): Direction {
  const s = el.style;

  if (s.display.endsWith("grid") && tracksOf(s.gridCols).length && tracksOf(s.gridRows).length) return "GRID";

  if (s.display.endsWith("flex")) return s.flexDirection.startsWith("column") ? "VERTICAL" : "HORIZONTAL";
  const flow = flowOf(el);
  const [first] = flow;

  const oneLine =
    flow.length > 1 &&
    flow.every((c) => c.box[1] < first.box[1] + first.box[3] - 1 && c.box[1] + c.box[3] > first.box[1] + 1);

  return oneLine ? "HORIZONTAL" : "VERTICAL";
}

const JUSTIFY = new Map(
  Object.entries({
    "flex-start": "MIN",
    start: "MIN",
    left: "MIN",
    normal: "MIN",
    center: "CENTER",
    "flex-end": "MAX",
    end: "MAX",
    right: "MAX",
    "space-between": "SPACE_BETWEEN",
    "space-around": "SPACE_BETWEEN",
    "space-evenly": "SPACE_BETWEEN",
  } as const),
);

const ALIGN = new Map(
  Object.entries({
    normal: "MIN",
    stretch: "MIN",
    "flex-start": "MIN",
    start: "MIN",
    "self-start": "MIN",
    center: "CENTER",
    "flex-end": "MAX",
    end: "MAX",
    "self-end": "MAX",
    baseline: "BASELINE",
  } as const),
);

const TEXT_ALIGN = new Map(
  Object.entries({
    start: "MIN",
    left: "MIN",
    center: "CENTER",
    end: "MAX",
    right: "MAX",
    justify: "MIN",
  } as const),
);

function mainAlignOf(el: FrameEl, dir: Direction) {
  if (el.style.display.endsWith("flex")) return JUSTIFY.get(el.style.justify) ?? "MIN";

  return dir === "HORIZONTAL" ? (TEXT_ALIGN.get(el.style.textAlign) ?? "MIN") : "MIN";
}

function looseAlign(el: FrameEl, dir: Direction): Align {
  const a: Axis = dir === "HORIZONTAL" ? "y" : "x";
  const cb = contentBox(el);

  const votes = flowOf(el)
    .filter((c) => !near(size(c.box, a), size(cb, a)))
    .map((c) => alignIn(c.box, cb, a));

  const counts = (["MIN", "CENTER", "MAX"] as const).map((v) => [v, votes.filter((x) => x === v).length] as const);

  return counts.reduce((best, c) => (c[1] > best[1] ? c : best))[0];
}

function crossAlignOf(el: FrameEl, dir: Direction) {
  return el.style.display.endsWith("flex") ? (ALIGN.get(el.style.align) ?? "MIN") : looseAlign(el, dir);
}

function trackSpans(sizes: number[], gap: number, from: number) {
  let at = from;

  return sizes.map((s) => {
    const span: [number, number] = [at, at + s];
    at += s + gap;

    return span;
  });
}

type GridInfo = {
  cols: [number, number][];
  rows: [number, number][];
  cells: Map<El, { box: Box; cell: Cell }>;
  collisions: Set<El>;
};

const gridCache = new WeakMap<FrameEl, GridInfo>();

function spanIndex(spans: [number, number][], at: number) {
  const i = spans.findIndex(([, e]) => at < e);

  return i < 0 ? spans.length - 1 : i;
}

function measureCell(c: El, cols: [number, number][], rows: [number, number][]) {
  const [x, y, w, h] = c.box;

  const col = spanIndex(cols, x + 1),
    colEnd = Math.max(col, spanIndex(cols, x + w - 1));

  const row = spanIndex(rows, y + 1),
    rowEnd = Math.max(row, spanIndex(rows, y + h - 1));

  const box: Box = [cols[col][0], rows[row][0], cols[colEnd][1] - cols[col][0], rows[rowEnd][1] - rows[row][0]];

  return {
    box,
    cell: {
      row,
      col,
      rowSpan: rowEnd - row + 1,
      colSpan: colEnd - col + 1,
      h: alignIn(c.box, box, "x"),
      v: alignIn(c.box, box, "y"),
    },
  };
}

function gridInfoOf(grid: FrameEl): GridInfo {
  const cached = gridCache.get(grid);

  if (cached) return cached;
  const cb = contentBox(grid);
  const cols = trackSpans(tracksOf(grid.style.gridCols), grid.style.gap[1], cb[0]);
  const rows = trackSpans(tracksOf(grid.style.gridRows), grid.style.gap[0], cb[1]);
  const cells = new Map<El, { box: Box; cell: Cell }>();
  const collisions = new Set<El>();
  const occupied = new Set<string>();

  if (cols.length && rows.length) {
    for (const child of flowOf(grid)) {
      const measured = measureCell(child, cols, rows);
      cells.set(child, measured);
      const { row, col, rowSpan, colSpan } = measured.cell;
      let clash = false;

      for (let r = row; r < row + rowSpan && !clash; r++) {
        for (let k = col; k < col + colSpan; k++) {
          if (occupied.has(`${r},${k}`)) {
            clash = true;
            break;
          }
        }
      }

      if (clash) {
        collisions.add(child);
        continue;
      }

      for (let r = row; r < row + rowSpan; r++) {
        for (let k = col; k < col + colSpan; k++) occupied.add(`${r},${k}`);
      }
    }
  }

  const info: GridInfo = { cols, rows, cells, collisions };
  gridCache.set(grid, info);

  return info;
}

function cellOf(c: El, grid: FrameEl) {
  const info = gridInfoOf(grid);

  return info.cells.get(c) ?? measureCell(c, info.cols, info.rows);
}

/**
 * Flow children of a CSS Grid whose cell span overlaps an earlier child.
 * Figma's Grid auto layout refuses two children in the same cell, so colliding items fall back to absolute positioning.
 */
export function gridCellCollisions(grid: FrameEl): Set<El> {
  return directionOf(grid) === "GRID" ? gridInfoOf(grid).collisions : new Set();
}

function wantsFill(c: El, parent: FrameEl, a: Axis): boolean {
  if (isAbsolute(c)) return false;
  const dir = directionOf(parent);

  if (dir === "GRID") {
    if (gridCellCollisions(parent).has(c)) return false;

    return near(size(c.box, a), size(cellOf(c, parent).box, a));
  }

  const primary = (dir === "HORIZONTAL") === (a === "x");
  const flex = parent.style.display.endsWith("flex");

  if (primary) return flex && parseFloat(c.style.flexGrow) > 0;

  if (c.kind === "text" && (a === "y" || (singleLine(c) && near(c.content[2], c.box[2], 2)))) return false;
  const avail = size(contentBox(parent), a);

  if (flex)
    return (
      /^(normal|stretch)$/.test(parent.style.align) &&
      /^(auto|normal|stretch)$/.test(c.style.alignSelf) &&
      near(size(c.box, a), avail)
    );

  if (dir === "HORIZONTAL") return false;

  return BLOCK_LEVEL.test(c.style.display) && near(c.box[2], Math.min(avail, px(c.style.maxWidth) ?? Infinity));
}

function hugs(el: FrameEl, container: Container, a: Axis): boolean {
  const flow = flowOf(el);

  if (!flow.length) return false;
  const { pad } = container;
  const { border } = el.style;
  const edges = a === "x" ? pad[1] + pad[3] + border[1] + border[3] : pad[0] + pad[2] + border[0] + border[2];
  let content: number;

  if (container.mode === "GRID") {
    const tracks = a === "x" ? container.cols : container.rows;

    if (tracks.some((t) => t.type === "FLEX")) return false;
    content = tracks.reduce((s, t) => s + t.px, 0) + container.gap[a === "x" ? 1 : 0] * (tracks.length - 1);
  } else if ((container.mode === "HORIZONTAL") === (a === "x")) {
    if (container.main === "SPACE_BETWEEN" && flow.length > 1) return false;
    content = flow.reduce((s, c) => s + size(c.box, a), 0) + container.gap * (flow.length - 1);
  } else {
    content = Math.max(...flow.map((c) => size(c.box, a)));
  }

  return near(content + edges, size(el.box, a));
}

const singleLine = (el: Extract<El, { kind: "text" }>) =>
  !el.runs.some((r) => r.text.includes("\n")) && el.box[3] <= Math.max(...el.runs.map((r) => r.lineHeight)) * 1.5;

function containerOf(el: FrameEl): Container {
  const s = el.style;
  const dir = directionOf(el);

  if (dir === "GRID") {
    const cols = tracksOf(s.gridCols);
    const equal = cols.every((c) => near(c, cols[0], 0.5));

    return {
      mode: "GRID",
      gap: s.gap,
      pad: [...s.pad],
      cols: cols.map((v) => ({ type: equal ? "FLEX" : "FIXED", px: v })),
      rows: tracksOf(s.gridRows).map((v) => ({ type: "FIXED", px: v })),
    };
  }

  const a: Axis = dir === "HORIZONTAL" ? "x" : "y";
  const flow = flowOf(el);
  const main = mainAlignOf(el, dir);
  const wrap = s.flexWrap.startsWith("wrap");
  const gaps = wrap ? lineGapsOf(flow, a) : gapsOf(flow, a);

  const gap =
    main === "SPACE_BETWEEN" ? 0 : gaps.length ? Math.round(mean(gaps) * 2) / 2 : s.gap[dir === "HORIZONTAL" ? 1 : 0];

  const pad: Pad = [...s.pad];
  const [startSide, endSide] = dir === "HORIZONTAL" ? [3, 1] : [0, 2];

  if (main === "MIN" && flow.length) {
    // Margins on the first and last child read as padding, which is what the browser laid out.
    const lead = start(flow[0].box, a) - start(el.box, a) - s.border[startSide];

    if (lead > pad[startSide]) pad[startSide] = round(lead);
    const last = flow[flow.length - 1];
    const trail = end(el.box, a) - s.border[endSide] - end(last.box, a);

    if (trail >= 0 && near(trail, pad[endSide] + last.style.margin[endSide])) pad[endSide] = round(trail);
  }

  return {
    mode: dir,
    gap,
    main,
    cross: crossAlignOf(el, dir),
    wrap,
    rowGap: wrap ? s.gap[dir === "HORIZONTAL" ? 0 : 1] : undefined,
    pad,
  };
}

const matrixOf = (t: string) => (t.startsWith("matrix(") ? t.slice(7, -1).split(",").map(Number) : undefined);

function rotationOf(t: string) {
  const m = matrixOf(t);

  return m && m[1] !== 0 ? Math.round((-Math.atan2(m[1], m[0]) * 180) / Math.PI) : 0;
}

export function layoutOf(el: El, parent?: Parent): Layout {
  const container = el.kind === "frame" ? containerOf(el) : undefined;
  const rotation = rotationOf(el.style.transform);

  const sizing = (a: Axis): Sizing => {
    if (parent && parent[a === "x" ? "w" : "h"] !== "HUG" && wantsFill(el, parent.el, a)) return "FILL";

    if (el.kind === "text") return a === "y" || singleLine(el) ? "HUG" : "FIXED";

    if (el.kind === "frame" && container && !flowOf(el).some((c) => wantsFill(c, el, a)) && hugs(el, container, a))
      return "HUG";

    return "FIXED";
  };

  const w = sizing("x"),
    h = sizing("y");

  const gridClash =
    !!parent && !isAbsolute(el) && parent.container.mode === "GRID" && gridCellCollisions(parent.el).has(el);

  if (parent && (isAbsolute(el) || gridClash)) {
    const [px0, py0, pw, ph] = parent.el.box;
    const [x, y, cw, ch] = el.box;

    const constraint = (lead: number, trail: number): Constraint =>
      near(lead, 0) && near(trail, 0) ? "STRETCH" : near(trail, 0) ? "MAX" : "MIN";

    return {
      container,
      rotation,
      place: {
        positioning: "ABSOLUTE",
        w,
        h,
        x: round(x - px0),
        y: round(y - py0),
        constraints: {
          horizontal: constraint(x - px0, px0 + pw - x - cw),
          vertical: constraint(y - py0, py0 + ph - y - ch),
        },
      },
    };
  }

  const cap = px(el.style.maxWidth);
  const reserved = el.kind === "text" && el.box[3] - el.content[3] > Math.max(...el.runs.map((r) => r.lineHeight)) / 2;

  return {
    container,
    rotation,
    maxWidth: w === "FILL" ? cap : undefined,
    minHeight: reserved ? el.box[3] : undefined,
    place: {
      positioning: "AUTO",
      w,
      h,
      cell: parent?.container.mode === "GRID" ? cellOf(el, parent.el).cell : undefined,
    },
  };
}

/** CSS paint order: positioned boxes (and flex/grid items with explicit z-index) above static ones, DOM order breaking ties. */
export function paintOrder(el: El, flexOrGrid = false) {
  const z = parseInt(el.style.zIndex);
  const positioned = el.style.position !== "static" || (flexOrGrid && !Number.isNaN(z));

  return !positioned ? -0.5 : Number.isNaN(z) ? 0 : z;
}

/**
 * The layer order of a frame's children, bottom first, as indexes into `children`. Only `movable` children change places: in a
 * stack, moving a flow child would reflow its siblings, so only absolute ones move, while a grid pins every child to its cell.
 */
export function layerOrder(children: El[], movable: (i: number) => boolean, flexOrGrid: boolean) {
  const order = children.flatMap((_, i) => (movable(i) ? [] : [i]));
  const rank = (i: number) => paintOrder(children[i], flexOrGrid);
  const above = (a: number, b: number) => rank(a) > rank(b) || (rank(a) === rank(b) && a > b);

  for (const i of children.flatMap((_, idx) => (movable(idx) ? [idx] : []))) {
    let pos = order.length;

    while (pos > 0 && above(order[pos - 1], i)) pos--;
    order.splice(pos, 0, i);
  }

  return order;
}

const SYNTHETIC: Style = {
  display: "block",
  position: "static",
  zIndex: "auto",
  flexDirection: "row",
  flexWrap: "nowrap",
  justify: "normal",
  align: "normal",
  alignSelf: "auto",
  flexGrow: "0",
  gap: [0, 0],
  pad: [0, 0, 0, 0],
  margin: [0, 0, 0, 0],
  maxWidth: "none",
  gridCols: "none",
  gridRows: "none",
  textAlign: "start",
  bg: "rgba(0, 0, 0, 0)",
  bgImage: "none",
  bgSize: "auto",
  bgPos: "0% 0%",
  radius: [0, 0, 0, 0],
  border: [0, 0, 0, 0],
  borderColor: "rgba(0, 0, 0, 0)",
  borderStyle: "none",
  shadow: "none",
  opacity: 1,
  overflow: "visible",
  transform: "none",
  backdrop: "none",
  objectFit: "fill",
};

export const SYNTHETIC_TAGS = { stack: "Stack", offset: "Offset", align: "Wrapper" } as const;

/** A wrapper paints where the element it wraps did, so a z-index survives the wrapping. */
const paintedAs = (c: El): Partial<Style> => ({ position: c.style.position, zIndex: c.style.zIndex });

const synthetic = (
  tag: keyof typeof SYNTHETIC_TAGS,
  box: Box,
  children: El[],
  style: Partial<Style> = {},
): FrameEl => ({
  kind: "frame",
  tag,
  cls: [],
  box: [round(box[0]), round(box[1]), round(box[2]), round(box[3])],
  style: { ...SYNTHETIC, ...style },
  children,
  pseudos: [],
  bgImages: [],
});

const pseudoEl = (p: Pseudo): FrameEl => ({
  kind: "frame",
  tag: `::${p.which}`,
  cls: [],
  box: p.box,
  style: { ...p.style, position: p.flow ? "static" : "absolute" },
  children: [],
  pseudos: [],
  bgImages: [],
  vars: p.vars,
});

/** A flow child moved by translateY: wrap it in a box whose padding reproduces the offset under the parent's alignment. */
function offsetWrapper(c: El, parent: FrameEl): El {
  const m = matrixOf(c.style.transform);

  if (!m || isAbsolute(c) || m[0] !== 1 || m[1] !== 0 || m[2] !== 0 || m[3] !== 1 || Math.abs(m[5]) < 0.5) return c;
  const ty = m[5];
  const [x, y, w, h] = c.box;
  const origin = y - ty;
  const cb = contentBox(parent);
  const centered = near(origin + h / 2, cb[1] + cb[3] / 2);

  if (!centered && ty < 0) return c;
  const grow = centered ? 2 * Math.abs(ty) : ty;

  return synthetic(
    "offset",
    [x, centered ? origin - Math.abs(ty) : origin, w, h + grow],
    [{ ...c, style: { ...c.style, transform: "none" } }],
    { ...paintedAs(c), pad: [ty > 0 ? grow : 0, 0, ty < 0 ? grow : 0, 0] },
  );
}

/**
 * Measured gaps already hold the margins of a start-aligned stack. Grid cells and centered or spread rows have no such gap,
 * so there a child's margins become the padding of a wrapper that takes its place.
 */
function marginWrapper(c: El, parent: FrameEl): El {
  const [t, r, b, l] = c.style.margin;
  const dir = directionOf(parent);

  if (
    isAbsolute(c) ||
    (dir !== "GRID" && mainAlignOf(parent, dir) === "MIN") ||
    [t, r, b, l].every((m) => Math.abs(m) < 0.5)
  )
    return c;
  const [x, y, w, h] = c.box;

  return synthetic(
    "offset",
    [x - l, y - t, w + l + r, h + t + b],
    [{ ...c, style: { ...c.style, margin: [0, 0, 0, 0] } }],
    { ...paintedAs(c), pad: [t, r, b, l] },
  );
}

function alignWrappers(el: FrameEl): El[] {
  if (directionOf(el) !== "VERTICAL" || el.style.display.endsWith("flex")) return el.children;
  const majority = looseAlign(el, "VERTICAL");
  const cb = contentBox(el);

  return el.children.map((c) =>
    isAbsolute(c) || near(c.box[2], cb[2]) || alignIn(c.box, cb, "x") === majority
      ? c
      : synthetic("align", [cb[0], c.box[1], cb[2], c.box[3]], [c], paintedAs(c)),
  );
}

function groupByGaps(el: FrameEl): El[] {
  const dir = directionOf(el);
  const flow = flowOf(el);

  if (dir === "GRID" || mainAlignOf(el, dir) !== "MIN" || el.style.flexWrap.startsWith("wrap") || flow.length < 3)
    return el.children;
  const a: Axis = dir === "HORIZONTAL" ? "x" : "y";
  const gaps = gapsOf(flow, a);
  const tight = Math.min(...gaps) + GAP_SPREAD;

  if (Math.max(...gaps) <= tight) return el.children;
  const segments: El[][] = [[flow[0]]];
  gaps.forEach((g, i) => (g > tight ? segments.push([flow[i + 1]]) : segments[segments.length - 1].push(flow[i + 1])));
  const cb = contentBox(el);

  const stacks = segments.map((seg) => {
    if (seg.length === 1) return seg[0];

    const top = Math.min(...seg.map((c) => c.box[1])),
      bottom = Math.max(...seg.map((c) => c.box[1] + c.box[3]));

    const stack =
      dir === "VERTICAL"
        ? synthetic("stack", [cb[0], top, cb[2], bottom - top], seg)
        : synthetic(
            "stack",
            [seg[0].box[0], top, end(seg[seg.length - 1].box, "x") - seg[0].box[0], bottom - top],
            seg,
            { display: "flex", align: el.style.align },
          );

    return restructure(stack);
  });

  return [...stacks, ...el.children.filter(isAbsolute)];
}

function restructure(el: FrameEl): FrameEl {
  const aligned: FrameEl = { ...el, children: alignWrappers(el) };

  return { ...aligned, children: groupByGaps(aligned) };
}

export function normalize(el: El): El {
  if (el.kind !== "frame") return el;
  const children = el.children.map(normalize);

  for (const p of el.pseudos) {
    if (p.flow && p.which === "before") children.unshift(pseudoEl(p));
    else children.push(pseudoEl(p));
  }

  const self: FrameEl = { ...el, children, pseudos: [] };

  return restructure({ ...self, children: children.map((c) => offsetWrapper(marginWrapper(c, self), self)) });
}
