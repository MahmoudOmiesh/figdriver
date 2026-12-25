import {
  BLOCK_LEVEL,
  ownSize,
  round,
  type Box,
  type El,
  type FrameEl,
  type Pseudo,
  type Style,
  type TextEl,
} from "./snapshot";

export type Sizing = "FIXED" | "HUG" | "FILL";

type Align = "MIN" | "CENTER" | "MAX";

type Axis = "x" | "y";

type Pad = [top: number, right: number, bottom: number, left: number];

export type Track = { type: "FLEX"; px: number; fr: number } | { type: "FIXED" | "HUG"; px: number };

export type Container =
  | {
      mode: "HORIZONTAL" | "VERTICAL";
      gap: number;
      main: Align | "SPACE_BETWEEN";
      cross: Align | "BASELINE";
      wrap: boolean;
      rowGap?: number;
      pad: Pad;
    }
  | { mode: "GRID"; cols: Track[]; rows: Track[]; gap: [row: number, col: number]; pad: Pad };

type Cell = { row: number; col: number; rowSpan: number; colSpan: number; h: Align; v: Align };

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

export type Layout = {
  container?: Container;
  flow: boolean;
  place: Place;
  maxWidth?: number;
  minHeight?: number;
  rotation: number;
};

export type Parent = { el: FrameEl; container: Container; flow: boolean; w: Sizing; h: Sizing };

const TOL = 1.5;
const FIT_TOL = 2;

const UNIFORM_GAP_TOLERANCE_PX = 3.5;
const MAX_TEXT_SHIFT_PX = 4;
const INK_HEIGHT = 0.8;
const GLYPH_HEIGHT = 1.2;

const near = (a: number, b: number, tol = TOL) => Math.abs(a - b) <= tol;
const px = (v: string) => (v.endsWith("px") ? parseFloat(v) : undefined);

const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

export const isAbsolute = (el: El) => el.style.position === "absolute" || el.style.position === "fixed";
const flowOf = (el: FrameEl) => el.children.filter((c) => !isAbsolute(c));
const start = (b: Box, a: Axis) => (a === "x" ? b[0] : b[1]);
const size = (b: Box, a: Axis) => (a === "x" ? b[2] : b[3]);
const end = (b: Box, a: Axis) => start(b, a) + size(b, a);
const mean = (xs: number[]) => sum(xs) / xs.length;

export const bordersOverlay = (el: El) => /^table-(row|row-group|header-group|footer-group)$/.test(el.style.display);
const borderOf = (el: El): Pad => (bordersOverlay(el) ? [0, 0, 0, 0] : el.style.border);

function contentBox(el: El, pad = el.style.pad): Box {
  const [x, y, w, h] = el.box;
  const border = borderOf(el);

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

const unsafe = (keyword: string) => keyword.replace(/^(un)?safe /, "");

const JUSTIFY = new Map(
  Object.entries({
    "flex-start": "MIN",
    "flow-start": "MIN",
    start: "MIN",
    left: "MIN",
    normal: "MIN",
    center: "CENTER",
    "flex-end": "MAX",
    "flow-end": "MAX",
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
    "flow-start": "MIN",
    start: "MIN",
    "self-start": "MIN",
    center: "CENTER",
    "flex-end": "MAX",
    "flow-end": "MAX",
    end: "MAX",
    "self-end": "MAX",
    baseline: "BASELINE",
    "last baseline": "BASELINE",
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
  if (el.style.display.endsWith("flex")) return JUSTIFY.get(unsafe(el.style.justify)) ?? "MIN";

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
  return el.style.display.endsWith("flex") ? (ALIGN.get(unsafe(el.style.align)) ?? "MIN") : looseAlign(el, dir);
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
  tracks: Track[];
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

const TRACK = /^(?:[\d.]+[a-z%]+|0|auto|min-content|max-content|(?:minmax|fit-content|calc|min|max|clamp)\(.*\))$/;
const CONTENT_SIZED = /^(?:auto|min-content|max-content|fit-content\(.*\))$/;
const weightOf = (track: string) => Number(track.match(/^(?:minmax\(.*,\s*)?([\d.]+)fr\)?$/)?.[1] ?? 0);

function authoredTracks(template: string, limit: number): string[] | undefined {
  const tokens = template.replace(/\[[^\]]*\]/g, " ").match(/(?:[^\s()]|\((?:[^()]|\([^()]*\))*\))+/g) ?? [];

  const tracks = tokens.flatMap((t): string[] => {
    if (!t.startsWith("repeat(")) return [t];
    const [, count, list] = t.match(/^repeat\(\s*(\d+)\s*,(.*)\)$/) ?? [];
    const repeated = list === undefined ? undefined : authoredTracks(list, limit);

    return repeated?.length && Number(count) * repeated.length <= limit
      ? Array.from({ length: Number(count) }, () => repeated).flat()
      : [""];
  });

  return tracks.every((t) => TRACK.test(t)) ? tracks : undefined;
}

function columnsOf(grid: FrameEl, drawn: number[], cells: GridInfo["cells"]): Track[] {
  const room = contentBox(grid)[2] - grid.style.gap[1] * (drawn.length - 1);
  const equal = near(sum(drawn), room) && drawn.every((c) => near(c, drawn[0], 0.5));
  const measured = drawn.map((px): Track => (equal ? { type: "FLEX", px, fr: 1 } : { type: "FIXED", px }));
  const authored = authoredTracks(grid.style.gridTemplate ?? "", drawn.length);

  if (authored?.length !== drawn.length || !authored.some(weightOf)) return measured;

  const widest = (col: number) =>
    Math.max(0, ...[...cells].flatMap(([c, { cell }]) => (cell.col === col && cell.colSpan === 1 ? [c.box[2]] : [])));

  const tracks = authored.map((track, i): Track => {
    const px = drawn[i];
    const fr = weightOf(track);

    if (fr) return { type: "FLEX", px, fr };

    return { type: CONTENT_SIZED.test(track) && near(px, widest(i)) ? "HUG" : "FIXED", px };
  });

  return flexed(tracks, room).every((px, i) => near(px, drawn[i], FIT_TOL)) ? tracks : measured;
}

function flexed(tracks: Track[], room: number) {
  const free = room - sum(tracks.map((t) => (t.type === "FLEX" ? 0 : t.px)));
  const weights = sum(tracks.map((t) => (t.type === "FLEX" ? t.fr : 0)));

  return tracks.map((t) => (t.type === "FLEX" ? (free * t.fr) / weights : t.px));
}

export const singleLine = (el: Extract<El, { kind: "text" }>) =>
  !el.runs.some((r) => r.text.includes("\n")) && el.box[3] <= Math.max(...el.runs.map((r) => r.lineHeight)) * 1.5;

const isTight = (c: El) => c.kind === "text" && singleLine(c) && near(c.content[2], c.box[2], 2);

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
      h: isTight(c) && near(w, box[2]) ? (TEXT_ALIGN.get(c.style.textAlign) ?? "MIN") : alignIn(c.box, box, "x"),
      v: alignIn(c.box, box, "y"),
    },
  };
}

function gridInfoOf(grid: FrameEl): GridInfo {
  const cached = gridCache.get(grid);

  if (cached) return cached;
  const cb = contentBox(grid);
  const drawn = tracksOf(grid.style.gridCols);
  const cols = trackSpans(drawn, grid.style.gap[1], cb[0]);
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

  const info: GridInfo = { tracks: columnsOf(grid, drawn, cells), cols, rows, cells, collisions };
  gridCache.set(grid, info);

  return info;
}

function cellOf(c: El, grid: FrameEl) {
  const info = gridInfoOf(grid);

  return info.cells.get(c) ?? measureCell(c, info.cols, info.rows);
}

export function gridCellCollisions(grid: FrameEl): Set<El> {
  return directionOf(grid) === "GRID" ? gridInfoOf(grid).collisions : new Set();
}

const inHugColumn = (c: El, grid: FrameEl) => {
  const { col, colSpan } = cellOf(c, grid).cell;

  return gridInfoOf(grid)
    .tracks.slice(col, col + colSpan)
    .some((t) => t.type === "HUG");
};

function wantsFill(c: El, parent: FrameEl, a: Axis): boolean {
  if (isAbsolute(c)) return false;
  const dir = directionOf(parent);

  if (dir === "GRID") {
    if (gridCellCollisions(parent).has(c)) return false;

    if (a === "x" && (isTight(c) || inHugColumn(c, parent))) return false;

    return near(size(c.box, a), size(cellOf(c, parent).box, a));
  }

  const primary = (dir === "HORIZONTAL") === (a === "x");
  const flex = parent.style.display.endsWith("flex");

  if (primary) return flex && parseFloat(c.style.flexGrow) > 0 && !c.style.maxWidth.endsWith("content");

  if (c.kind === "text" && (a === "y" || isTight(c))) return false;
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
  const border = borderOf(el);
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

export function linesCut(el: TextEl) {
  if (!/hidden|clip/.test(el.style.overflow)) return;
  const [, , w, h] = el.box;
  const [, , cw, ch] = el.content;

  if (cw <= w + TOL && ch <= h + TOL) return;

  return Math.max(1, Math.round(h / Math.max(...el.runs.map((r) => r.lineHeight))));
}

export function containerOf(el: FrameEl): Container {
  const s = el.style;
  const border = borderOf(el);
  const dir = directionOf(el);

  if (dir === "GRID")
    return {
      mode: "GRID",
      gap: s.gap,
      pad: [...s.pad],
      cols: gridInfoOf(el).tracks,
      rows: tracksOf(s.gridRows).map((v) => ({ type: "FIXED", px: v })),
    };

  const a: Axis = dir === "HORIZONTAL" ? "x" : "y";
  const flow = flowOf(el);
  const main = mainAlignOf(el, dir);
  const wrap = dir === "HORIZONTAL" && s.flexWrap.startsWith("wrap");
  const gaps = wrap ? lineGapsOf(flow, a) : gapsOf(flow, a);

  const gap =
    main === "SPACE_BETWEEN" ? 0 : gaps.length ? Math.round(mean(gaps) * 2) / 2 : s.gap[dir === "HORIZONTAL" ? 1 : 0];

  const pad: Pad = [...s.pad];
  const [startSide, endSide] = dir === "HORIZONTAL" ? [3, 1] : [0, 2];

  if (main === "MIN" && flow.length) {
    const lead = start(flow[0].box, a) - start(el.box, a) - border[startSide];

    if (lead > pad[startSide]) pad[startSide] = round(lead);
    const last = flow[flow.length - 1];
    const trail = end(el.box, a) - border[endSide] - end(last.box, a);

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

const capOf = (k: El, a: Axis) => (a === "x" ? (px(k.style.maxWidth) ?? Infinity) : Infinity);

const FIELD = /^(input|textarea|select)$/;

function solveLinear(
  c: Extract<Container, { mode: "HORIZONTAL" | "VERTICAL" }>,
  cb: Box,
  kids: El[],
  fills: (k: El, a: Axis) => boolean,
) {
  const out = new Map<El, Box>();

  if (!kids.length) return out;
  const a: Axis = c.mode === "HORIZONTAL" ? "x" : "y";
  const x: Axis = a === "x" ? "y" : "x";
  const cross = c.mode === "VERTICAL" && c.cross === "BASELINE" ? "MIN" : c.cross;
  const lines: El[][] = [[]];

  for (const k of kids) {
    const line = lines[lines.length - 1];
    const used = sum(line.map((l) => size(l.box, a))) + c.gap * line.length + size(k.box, a);

    if (c.wrap && line.length && used > size(cb, a) + TOL) lines.push([k]);
    else line.push(k);
  }

  let lineAt = start(cb, x);

  for (const line of lines) {
    const fixed = sum(line.flatMap((k) => (fills(k, a) ? [] : [size(k.box, a)])));
    const growers = line.filter((k) => fills(k, a)).length;
    const share = growers ? Math.max(0, (size(cb, a) - fixed - c.gap * (line.length - 1)) / growers) : 0;
    const sizes = line.map((k) => (fills(k, a) ? Math.min(share, capOf(k, a)) : size(k.box, a)));
    const free = size(cb, a) - sum(sizes) - c.gap * (line.length - 1);
    const between = c.main === "SPACE_BETWEEN" && line.length > 1;
    const gap = between ? Math.max(0, (size(cb, a) - sum(sizes)) / (line.length - 1)) : c.gap;
    let at = start(cb, a) + (c.main === "CENTER" ? free / 2 : c.main === "MAX" ? free : 0);
    const lineSize = c.wrap ? Math.max(...line.map((k) => size(k.box, x))) : size(cb, x);

    line.forEach((k, i) => {
      const cs = fills(k, x) ? Math.min(lineSize, capOf(k, x)) : size(k.box, x);

      const crossAt =
        cross === "BASELINE"
          ? start(k.box, x)
          : lineAt + (cross === "CENTER" ? (lineSize - cs) / 2 : cross === "MAX" ? lineSize - cs : 0);

      out.set(k, a === "x" ? [at, crossAt, sizes[i], cs] : [crossAt, at, cs, sizes[i]]);
      at += sizes[i] + gap;
    });
    lineAt += lineSize + (c.rowGap ?? 0);
  }

  return out;
}

function solveGrid(
  c: Extract<Container, { mode: "GRID" }>,
  cb: Box,
  el: FrameEl,
  kids: El[],
  fills: (k: El, a: Axis) => boolean,
) {
  const tracks = (ts: Track[], gap: number, from: number, room: number) =>
    trackSpans(flexed(ts, room - gap * (ts.length - 1)), gap, from);

  const cols = tracks(c.cols, c.gap[1], cb[0], cb[2]);
  const rows = tracks(c.rows, c.gap[0], cb[1], cb[3]);
  const out = new Map<El, Box>();

  for (const k of kids) {
    const { row, col, rowSpan, colSpan, h, v } = cellOf(k, el).cell;
    const [x0, x1] = [cols[col]?.[0], cols[Math.min(col + colSpan, cols.length) - 1]?.[1]];
    const [y0, y1] = [rows[row]?.[0], rows[Math.min(row + rowSpan, rows.length) - 1]?.[1]];

    if ([x0, x1, y0, y1].some((n) => n === undefined)) continue;

    const place = (from: number, room: number, own: number, fill: boolean, align: Align) =>
      fill ? [from, room] : [from + (align === "CENTER" ? (room - own) / 2 : align === "MAX" ? room - own : 0), own];

    const [x, w] = place(x0, x1 - x0, k.box[2], fills(k, "x"), h);
    const [y, hh] = place(y0, y1 - y0, k.box[3], fills(k, "y"), v);
    out.set(k, [x, y, w, hh]);
  }

  return out;
}

export function misfits(self: Parent): { el: El; solved?: Box }[] {
  const { el, container } = self;

  const kids = el.children.filter(
    (c) => !isAbsolute(c) && !(container.mode === "GRID" && gridCellCollisions(el).has(c)),
  );

  const fills = (k: El, a: Axis) => self[a === "x" ? "w" : "h"] !== "HUG" && wantsFill(k, el, a);
  const cb = contentBox(el, container.pad);

  const solved =
    container.mode === "GRID" ? solveGrid(container, cb, el, kids, fills) : solveLinear(container, cb, kids, fills);

  return kids.flatMap((k) => {
    const p = solved.get(k);

    return !p || p.some((v, i) => Math.abs(v - k.box[i]) > FIT_TOL) ? [{ el: k, solved: p }] : [];
  });
}

export const gridTextAlign = (el: El, parent: Parent) =>
  el.kind === "text" &&
  parent.container.mode === "GRID" &&
  parent.flow &&
  !gridCellCollisions(parent.el).has(el) &&
  !inHugColumn(el, parent.el) &&
  near(el.box[2], cellOf(el, parent.el).box[2])
    ? (TEXT_ALIGN.get(el.style.textAlign) ?? "MIN")
    : undefined;

export function layoutOf(el: El, parent?: Parent): Layout {
  let container = el.kind === "frame" ? containerOf(el) : undefined;
  const rotation = rotationOf(el.style.transform);

  const shrinks = (a: Axis) =>
    a === "x" &&
    el.kind === "frame" &&
    flowOf(el).length === 1 &&
    parent?.container.mode === "GRID" &&
    !isAbsolute(el) &&
    inHugColumn(el, parent.el);

  const sizing = (a: Axis): Sizing => {
    if (parent?.flow && parent[a === "x" ? "w" : "h"] !== "HUG" && wantsFill(el, parent.el, a)) return "FILL";

    if (el.kind === "text") return a === "y" || (singleLine(el) && !linesCut(el)) ? "HUG" : "FIXED";

    if (
      el.kind === "frame" &&
      container &&
      !FIELD.test(el.tag) &&
      (shrinks(a) || !flowOf(el).some((c) => wantsFill(c, el, a))) &&
      hugs(el, container, a)
    )
      return "HUG";

    return "FIXED";
  };

  const [w0, h0] = [sizing("x"), sizing("y")];
  const negative = container?.mode !== "GRID" && Math.min(container?.gap ?? 0, container?.rowGap ?? 0) < 0;

  const flow =
    !container || el.kind !== "frame" || (!negative && !misfits({ el, container, flow: true, w: w0, h: h0 }).length);

  const [w, h] = [w0, h0].map((s) => (!flow && s === "HUG" ? "FIXED" : s));

  if (!flow && container)
    container = { mode: "VERTICAL", gap: 0, main: "MIN", cross: "MIN", wrap: false, pad: [0, 0, 0, 0] };

  const gridClash =
    !!parent && !isAbsolute(el) && parent.container.mode === "GRID" && gridCellCollisions(parent.el).has(el);

  if (parent && (isAbsolute(el) || gridClash || !parent.flow)) {
    const [px0, py0, pw, ph] = parent.el.box;
    const [x, y, cw, ch] = el.box;

    const constraint = (lead: number, trail: number): Constraint =>
      near(lead, 0) && near(trail, 0) ? "STRETCH" : near(trail, 0) ? "MAX" : "MIN";

    const [sw, sh] = ownSize(el);
    const [cos, sin] = [Math.cos((rotation * Math.PI) / 180), Math.sin((rotation * Math.PI) / 180)];

    const corners = [
      [0, 0],
      [sw, 0],
      [0, sh],
      [sw, sh],
    ];

    const left = Math.min(...corners.map(([u, v]) => u * cos + v * sin));
    const top = Math.min(...corners.map(([u, v]) => v * cos - u * sin));

    return {
      container,
      flow,
      rotation,
      place: {
        positioning: "ABSOLUTE",
        w,
        h,
        x: round(x - px0 - left),
        y: round(y - py0 - top),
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
    flow,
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

const stacks = (s: Style) =>
  s.transform !== "none" ||
  s.opacity < 1 ||
  !!s.filter ||
  s.backdrop !== "none" ||
  !!s.mixBlendMode ||
  !!s.mask ||
  !!s.clipPath;

const escapeCache = new WeakMap<El, number>();

function escaping(el: El): number {
  if (el.kind !== "frame") return -0.5;
  const cached = escapeCache.get(el);

  if (cached !== undefined) return cached;
  const flexOrGrid = /flex|grid/.test(el.style.display);
  const rank = Math.max(-0.5, ...el.children.map((c) => paintOrder(c, flexOrGrid)));
  escapeCache.set(el, rank);

  return rank;
}

export function paintOrder(el: El, flexOrGrid = false): number {
  const z = parseInt(el.style.zIndex);

  if (el.style.position !== "static" || (flexOrGrid && !Number.isNaN(z))) return Number.isNaN(z) ? 0 : z;

  return stacks(el.style) ? 0 : escaping(el);
}

export function layerOrder(children: El[], movable: (i: number) => boolean, flexOrGrid: boolean) {
  const order = children.flatMap((_, i) => (movable(i) ? [] : [i]));
  const rank = (i: number) => paintOrder(children[i], flexOrGrid);
  const above = (a: number, b: number) => rank(a) > rank(b) || (rank(a) === rank(b) && a > b);

  for (const i of children.flatMap((_, idx) => (movable(idx) ? [idx] : []))) {
    const pos = order.findIndex((j) => above(j, i));

    if (pos < 0) order.push(i);
    else order.splice(pos, 0, i);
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

export const SYNTHETIC_TAGS = { stack: "Stack", offset: "Offset", align: "Wrapper", line: "Line" } as const;

const paintedAs = (c: El): Partial<Style> => ({
  position: c.style.position === "static" && stacks(c.style) ? "relative" : c.style.position,
  zIndex: c.style.zIndex,
});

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
  children: p.text
    ? [{ kind: "text", tag: "#text", cls: [], box: p.box, content: p.box, style: SYNTHETIC, runs: [p.text] }]
    : [],
  pseudos: [],
  bgImages: p.bgImages ?? [],
  vars: p.vars,
});

function offsetWrapper(c: El, parent: FrameEl): El {
  const m = matrixOf(c.style.transform);

  if (!m || isAbsolute(c) || m[0] !== 1 || m[1] !== 0 || m[2] !== 0 || m[3] !== 1 || Math.abs(m[5]) < 0.5) return c;
  const ty = m[5];
  const [x, y, w, h] = c.box;
  const origin = y - ty;
  const cb = contentBox(parent);
  const dir = directionOf(parent);

  const centered =
    (dir !== "HORIZONTAL" || crossAlignOf(parent, dir) === "CENTER") && near(origin + h / 2, cb[1] + cb[3] / 2);

  if (!centered && ty < 0) return c;
  const grow = centered ? 2 * Math.abs(ty) : ty;

  return synthetic(
    "offset",
    [x, centered ? origin - Math.abs(ty) : origin, w, h + grow],
    [{ ...c, style: { ...c.style, transform: "none" } }],
    { ...paintedAs(c), pad: [ty > 0 ? grow : 0, 0, ty < 0 ? grow : 0, 0] },
  );
}

function marginWrapper(c: El, parent: FrameEl): El {
  const [mt, mr, mb, ml] = c.style.margin;
  const dir = directionOf(parent);
  const gapsHoldMain = dir !== "GRID" && mainAlignOf(parent, dir) === "MIN";

  if (isAbsolute(c) || [mt, mr, mb, ml].some((m) => m < 0) || (gapsHoldMain && !parent.style.display.endsWith("flex")))
    return c;
  const row = dir === "HORIZONTAL";
  const keep = (m: number, main: boolean) => (gapsHoldMain && main ? 0 : m);
  const [t, r, b, l] = [keep(mt, !row), keep(mr, row), keep(mb, !row), keep(ml, row)];

  if ([t, r, b, l].every((m) => m < 0.5)) return c;
  const [x, y, w, h] = c.box;

  return synthetic(
    "offset",
    [x - l, y - t, w + l + r, h + t + b],
    [{ ...c, style: { ...c.style, margin: [0, 0, 0, 0] } }],
    { ...paintedAs(c), pad: [t, r, b, l] },
  );
}

const inlineLevel = (c: El) =>
  c.style.display.startsWith("inline") && (c.kind !== "text" || singleLine(c)) && !isAbsolute(c);

function lineWrappers(el: FrameEl): El[] {
  if (directionOf(el) !== "VERTICAL" || /flex|grid/.test(el.style.display)) return el.children;
  const lines: El[][] = [];

  for (const c of el.children) {
    const line = lines[lines.length - 1];
    const last = line?.[line.length - 1];

    if (
      line &&
      last &&
      inlineLevel(c) &&
      inlineLevel(last) &&
      overlaps(last.box, c.box, "y") &&
      c.box[0] >= end(last.box, "x") - TOL
    )
      line.push(c);
    else lines.push([c]);
  }

  if (lines.every((l) => l.length === 1)) return el.children;

  return lines.map((line) => {
    if (line.length === 1) return line[0];
    const [x, y] = [Math.min(...line.map((c) => c.box[0])), Math.min(...line.map((c) => c.box[1]))];
    const right = Math.max(...line.map((c) => end(c.box, "x")));
    const bottom = Math.max(...line.map((c) => end(c.box, "y")));

    return synthetic("line", [x, y, right - x, bottom - y], line, { display: "flex", align: "center" });
  });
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
  const tight = Math.min(...gaps) + UNIFORM_GAP_TOLERANCE_PX;

  if (Math.min(...gaps) < -TOL || Math.max(...gaps) <= tight) return el.children;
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
  const lined: FrameEl = { ...el, children: lineWrappers(el) };
  const aligned: FrameEl = { ...lined, children: alignWrappers(lined) };

  return { ...aligned, children: groupByGaps(aligned) };
}

function lineBoxed(el: TextEl): TextEl {
  const lh = Math.max(...el.runs.map((r) => r.lineHeight));
  const [x, y, w, h] = el.box;
  const lines = Math.max(1, Math.round(h / lh));
  const glyphs = h - (lines - 1) * lh;

  return glyphs < lh ? { ...el, box: [x, round(y - (lh - glyphs) / 2), w, lines * lh] } : el;
}

function keptSpace(el: TextEl): TextEl {
  const last = el.runs[el.runs.length - 1];

  return last.text.endsWith(" ")
    ? { ...el, runs: [...el.runs.slice(0, -1), { ...last, text: last.text.replace(/ $/, "\u00a0") }] }
    : el;
}

function balanced(el: TextEl): TextEl {
  const [x, , w] = el.content;
  const lines = el.content[3] / Math.max(...el.runs.map((r) => r.lineHeight));

  return el.style.textWrap && lines > 1.5 && w < el.box[2] - TOL
    ? { ...el, wrapWidth: el.box[2], box: [x, el.box[1], Math.ceil(w), el.box[3]] }
    : el;
}

export function normalize(el: El): El {
  if (el.kind === "text") return balanced(el.tag === "#text" ? keptSpace(lineBoxed(el)) : el);

  if (el.kind !== "frame") return el;
  const children = el.children.map(normalize);

  for (const p of el.pseudos) {
    if (p.flow && p.which === "before") children.unshift(pseudoEl(p));
    else children.push(pseudoEl(p));
  }

  const self: FrameEl = { ...el, children, pseudos: [] };

  return restructure({ ...self, children: children.map((c) => offsetWrapper(marginWrapper(c, self), self)) });
}

export function textMismatch(el: TextEl, ink: Box, screenX: number, below: number): string | undefined {
  if (linesCut(el)) return;
  const size = Math.max(...el.runs.map((r) => r.size));
  const lineHeight = Math.max(...el.runs.map((r) => r.lineHeight));
  const lines = (height: number, oneLine: number) => 1 + Math.max(0, Math.round((height - oneLine) / lineHeight));
  const [drawn, wanted] = [lines(ink[3], INK_HEIGHT * size), lines(el.content[3], GLYPH_HEIGHT * size)];

  if (drawn !== wanted) return `wraps onto ${drawn} line${drawn > 1 ? "s" : ""} instead of ${wanted}`;
  const lead = ink[0] - (el.content[0] - screenX);
  const trail = lead + ink[2] - el.content[2];
  const shift = [lead, (lead + trail) / 2, trail].reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));

  if (Math.abs(shift) > MAX_TEXT_SHIFT_PX)
    return `sits ${Math.round(Math.abs(shift))} px too far ${shift > 0 ? "right" : "left"}`;

  if (Math.abs(below) > MAX_TEXT_SHIFT_PX)
    return `sits ${Math.round(Math.abs(below))} px too far ${below > 0 ? "down" : "up"}`;
}
