import type { Box, El, FrameEl, Pseudo, Run, Snapshot, Style, SvgEl, TextEl } from "../src/core/snapshot";

/** What the browser reports for an unstyled block. */
export const STYLE: Style = {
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

export const frame = (
  tag: string,
  box: Box,
  style: Partial<Style> = {},
  children: El[] = [],
  pseudos: Pseudo[] = [],
): FrameEl => ({ kind: "frame", tag, cls: [], box, style: { ...STYLE, ...style }, children, pseudos, bgImages: [] });

/** A frame named by its classes, as `div.card.card--wide`. */
export const block = (selector: string, children: El[] = [], style: Partial<Style> = {}): FrameEl => {
  const [tag, ...cls] = selector.split(".");

  return { ...frame(tag, [0, 0, 100, 100], style, children), cls };
};

/** A flex container as the browser draws it: children in order from its padding edge with no gap, and its box hugging them. */
export const flex = (selector: string, children: El[], style: Partial<Style> = {}): FrameEl => {
  const el = block(selector, [], { display: "flex", ...style });
  const [t, r, b, l] = el.style.pad;
  const column = el.style.flexDirection.startsWith("column");
  let at = column ? t : l;

  const laid = children.map((c): El => {
    const [, , w, h] = c.box;
    const box: Box = column ? [l, at, w, h] : [at, t, w, h];
    at += column ? h : w;

    return c.kind === "text" ? { ...c, box, content: box } : { ...c, box };
  });

  const across = Math.max(0, ...children.map((c) => c.box[column ? 2 : 3]));

  return { ...el, box: column ? [0, 0, across + l + r, at + b] : [0, 0, at + r, across + t + b], children: laid };
};

export const run = (text: string, over: Partial<Run> = {}): Run => ({
  text,
  weight: 400,
  size: 16,
  lineHeight: 24,
  letterSpacing: 0,
  color: "rgb(0, 0, 0)",
  upper: false,
  underline: false,
  italic: false,
  ...over,
});

export const words = (selector: string, text: string, over: Partial<Run> = {}): TextEl => {
  const [tag, ...cls] = selector.split(".");

  return {
    kind: "text",
    tag,
    cls,
    box: [0, 0, 100, 24],
    content: [0, 0, 100, 24],
    style: STYLE,
    runs: [run(text, over)],
  };
};

/** A 24px line icon drawn with `path` in `color`. */
export const icon = (path: string, color = "rgb(0, 0, 0)", px = 24): SvgEl => ({
  kind: "svg",
  tag: "svg",
  cls: ["icon"],
  box: [0, 0, px, px],
  style: STYLE,
  svg: `<svg width="${px}" height="${px}" viewBox="0 0 24 24"><path d="${path}" stroke="${color}" fill="none"></path></svg>`,
});

export const page = (root: El, tokens: Record<string, string> = {}): Snapshot => ({
  url: "http://localhost/",
  viewport: [1440, 900],
  tokens,
  root,
  assets: {},
});
