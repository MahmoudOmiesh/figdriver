export type Snapshot = {
  url: string;
  viewport: [number, number];
  tokens: Record<string, string>;
  root: El;
  assets: Record<string, Asset>;
  embed?: string;
};

export type Asset = { url: string; mime: string; size: [number, number] };

export type Capture = { snapshot: Snapshot; bytes: Record<string, string>; skipped: { url: string; reason: string }[] };

export type Box = [x: number, y: number, w: number, h: number];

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
  gap: [number, number];
  pad: [number, number, number, number];
  margin: [number, number, number, number];
  maxWidth: string;
  gridCols: string;
  gridRows: string;
  textAlign: string;
  bg: string;
  bgImage: string;
  bgSize: string;
  bgPos: string;
  radius: [number, number, number, number];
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

export type Vars = Record<string, string>;

export type Pseudo = { which: "before" | "after"; box: Box; style: Style; flow: boolean; vars?: Vars };

type Common = { tag: string; cls: string[]; box: Box; style: Style; label?: string; vars?: Vars };

export type El =
  | (Common & { kind: "frame"; children: El[]; pseudos: Pseudo[]; bgImages: string[] })
  | (Common & { kind: "text"; runs: Run[]; content: Box })
  | (Common & { kind: "image"; image: string })
  | (Common & { kind: "svg"; svg: string });

export type FrameEl = Extract<El, { kind: "frame" }>;

export type TextEl = Extract<El, { kind: "text" }>;

export type SvgEl = Extract<El, { kind: "svg" }>;

export type ImageEl = Extract<El, { kind: "image" }>;

export const selectorOf = (el: El) => el.tag + el.cls.map((c) => `.${c}`).join("");
export const textOf = (el: TextEl) => el.runs.map((r) => r.text).join("");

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
