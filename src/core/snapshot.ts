import { splitTop } from "./css";
import type { El, FrameEl, TextEl } from "./types";

export type {
  Asset,
  Box,
  Capture,
  Clips,
  El,
  FrameEl,
  ImageEl,
  Pseudo,
  Run,
  Snapshot,
  Style,
  SvgEl,
  TextEl,
  Vars,
} from "./types";

export const round = (v: number) => Math.round(v * 100) / 100;
export const BLOCK_LEVEL = /^(block|flex|grid|table|list-item|flow-root)$/;
export const selectorOf = (el: Pick<El, "tag" | "cls">) => el.tag + el.cls.map((c) => `.${c}`).join("");
export const textOf = (el: TextEl) => el.runs.map((r) => r.text).join("");

/** A thrown value's message, for a sentence of ours. */
export const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export const truncateList = (items: readonly string[], max: number, sep = ", ") =>
  `${items.slice(0, max).join(sep)}${items.length > max ? `${sep}and ${items.length - max} more` : ""}`;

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

/** Drop images and background-image URL layers whose assets could not be fetched. */
export function withoutImages(e: FrameEl, missing: (name: string) => boolean): FrameEl;
export function withoutImages(e: El, missing: (name: string) => boolean): El;
export function withoutImages(e: El, missing: (name: string) => boolean): El {
  if (e.kind === "image") {
    if (!missing(e.image)) return e.video && missing(e.video) ? { ...e, video: undefined } : e;

    return {
      tag: e.tag,
      cls: e.cls,
      box: e.box,
      style: e.style,
      label: e.label,
      vars: e.vars,
      kind: "frame",
      children: [],
      pseudos: [],
      bgImages: [],
    };
  }

  if (e.kind !== "frame") return e;
  const children = e.children.map((c) => withoutImages(c, missing));

  if (!e.bgImages.some(missing)) return { ...e, children };
  let url = 0;
  const keep = splitTop(e.style.bgImage).map((layer) => !layer.startsWith("url(") || !missing(e.bgImages[url++]));

  const pick = (list: string, fallback: string) => {
    const items = splitTop(list);

    return keep.flatMap((ok, i) => (ok ? [items[i % items.length]] : [])).join(", ") || fallback;
  };

  const style = {
    ...e.style,
    bgImage: pick(e.style.bgImage, "none"),
    bgSize: pick(e.style.bgSize, "auto"),
    bgPos: pick(e.style.bgPos, "0% 0%"),
  };

  return { ...e, children, style, bgImages: e.bgImages.filter((n) => !missing(n)) };
}
