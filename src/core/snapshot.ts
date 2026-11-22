/** A rendered web page, serialized by src/page/capture.ts and rebuilt by src/figma/import.ts. Coordinates are CSS px in page space. */
export type Snapshot = {
  url: string;
  /** [width, scrollHeight] of the captured page. */
  viewport: [number, number];
  /** `:root` custom properties, without the leading `--`. These become the Color variables. */
  tokens: Record<string, string>;
  root: El;
  /** Images by name. Elements reference them through `image` and `bgImages`. The bytes live in `assets/img/<name>.<ext>`. */
  assets: Record<string, Asset>;
  /** The id of the Figma Make embed a capture of one came from, when the page held only that one. A rebuild replaces only it. */
  embed?: string;
};

export type Asset = { url: string; mime: string; /** Natural [width, height]. */ size: [number, number] };

/** What src/page/capture.ts resolves to: the snapshot, base64 PNG or JPEG bytes per asset name, and the images it could not read. */
export type Capture = { snapshot: Snapshot; bytes: Record<string, string>; skipped: { url: string; reason: string }[] };

export type Box = [x: number, y: number, w: number, h: number];

/** Computed CSS, kept as the browser reports it. The importer parses what it needs. */
export type Style = {
  display: string;
  position: string;
  zIndex: string;
  flexDirection: string;
  flexWrap: string;
  justify: string;
  align: string;
  alignSelf: string;
  flexGrow: string;
  /** [row, column] */
  gap: [number, number];
  /** [top, right, bottom, left] */
  pad: [number, number, number, number];
  /** [top, right, bottom, left] */
  margin: [number, number, number, number];
  maxWidth: string;
  gridCols: string;
  gridRows: string;
  textAlign: string;
  bg: string;
  bgImage: string;
  bgSize: string;
  bgPos: string;
  /** [topLeft, topRight, bottomRight, bottomLeft], percentages resolved to px. */
  radius: [number, number, number, number];
  /** [top, right, bottom, left] */
  border: [number, number, number, number];
  borderColor: string;
  borderStyle: string;
  shadow: string;
  opacity: number;
  overflow: string;
  transform: string;
  backdrop: string;
  objectFit: string;
};

export type Run = {
  text: string;
  weight: number;
  size: number;
  lineHeight: number;
  letterSpacing: number;
  color: string;
  upper: boolean;
  underline: boolean;
  italic: boolean;
};

/**
 * The `:root` token each color an element paints came from, keyed by the color as captured. Only for tokens that share their value
 * with another, since a value names a unique token by itself.
 */
export type Vars = Record<string, string>;

/** A ::before or ::after box that paints something, resolved to a box in page space. Flow pseudos sit first or last among the children. */
export type Pseudo = { which: "before" | "after"; box: Box; style: Style; flow: boolean; vars?: Vars };

type Common = { tag: string; cls: string[]; box: Box; style: Style; label?: string; vars?: Vars };

export type El =
  | (Common & { kind: "frame"; children: El[]; pseudos: Pseudo[]; bgImages: string[] })
  | (Common & {
      kind: "text";
      runs: Run[];
      /** Bounds of the glyph lines, narrower than `box` when a block stretches. */ content: Box;
    })
  | (Common & { kind: "image"; image: string })
  | (Common & { kind: "svg"; svg: string });

export type FrameEl = Extract<El, { kind: "frame" }>;

export type TextEl = Extract<El, { kind: "text" }>;

export type SvgEl = Extract<El, { kind: "svg" }>;

export type ImageEl = Extract<El, { kind: "image" }>;

/** An element as a CSS selector would name it: `a.button.button--ghost`. */
export const selectorOf = (el: El) => el.tag + el.cls.map((c) => `.${c}`).join("");
export const textOf = (el: TextEl) => el.runs.map((r) => r.text).join("");

/** Visits every element, parents first. `context` is the nearest ancestor's BEM element class, or else its first class. */
export function walk(
  el: El,
  visit: (el: El, parent: El | undefined, context: string) => void,
  parent?: El,
  context = "",
) {
  visit(el, parent, context);

  if (el.kind !== "frame") return;
  const own = el.cls.find((c) => c.includes("__")) ?? el.cls[0];

  for (const c of el.children) walk(c, visit, el, own ?? context);
}
