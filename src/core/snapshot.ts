import { splitTop } from "./css";
import type { El, FrameEl, Style, TextEl } from "./types";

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
export const ownSize = (el: El): [number, number] => el.size ?? [el.box[2], el.box[3]];
export const textOf = (el: TextEl) => el.runs.map((r) => r.text).join("");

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

export function withoutImages(e: FrameEl, missing: (name: string) => boolean): FrameEl;
export function withoutImages(e: El, missing: (name: string) => boolean): El;
export function withoutImages(e: El, missing: (name: string) => boolean): El {
  return withoutMissingMask(withoutMissing(e, missing), missing);
}

function withoutMissing(e: El, missing: (name: string) => boolean): El {
  if (e.kind === "image") {
    if (!missing(e.image)) return e.video && missing(e.video) ? { ...e, video: undefined } : e;

    return {
      tag: e.tag,
      cls: e.cls,
      box: e.box,
      size: e.size,
      style: e.style,
      slot: e.slot,
      label: e.label,
      vars: e.vars,
      kind: "frame",
      children: [],
      pseudos: [],
      bgImages: [],
    };
  }

  if (e.kind !== "frame") return e;

  return {
    ...withoutBgImages(e, missing),
    children: e.children.map((c) => withoutImages(c, missing)),
    pseudos: e.pseudos.map((p) => withoutBgImages(withoutMissingMask(p, missing), missing)),
  };
}

const withoutMissingMask = <T extends { style: Style }>(e: T, missing: (name: string) => boolean): T =>
  e.style.mask?.images.some((name) => name !== "" && missing(name))
    ? { ...e, style: { ...e.style, mask: undefined } }
    : e;

function withoutBgImages<T extends { style: Style; bgImages?: string[] }>(e: T, missing: (name: string) => boolean): T {
  if (!e.bgImages?.some(missing)) return e;
  const { bgImages } = e;
  let url = 0;
  const keep = splitTop(e.style.bgImage).map((layer) => !layer.startsWith("url(") || !missing(bgImages[url++]));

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

  return { ...e, style, bgImages: bgImages.filter((n) => !missing(n)) };
}

export type TextTarget = { replace?: string | RegExp; range?: [number, number] };

const withoutStatefulFlags = (re: RegExp) => new RegExp(re.source, re.flags.replace(/[gy]/g, ""));

export function textSpan(text: string, target: TextTarget = {}): [number, number] {
  const { replace, range } = target;

  if (replace !== undefined && range !== undefined) throw new Error("Pass either replace or range, not both.");

  if (range) {
    const [start, end] = range;

    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length)
      throw new Error(`range [${start}, ${end}] is outside the text, which has ${text.length} characters.`);

    return [start, end];
  }

  if (replace instanceof RegExp) {
    const match = withoutStatefulFlags(replace).exec(text);

    if (!match) throw new Error(`${replace} does not match the text.`);

    return [match.index, match.index + match[0].length];
  }

  if (replace !== undefined) {
    const at = text.indexOf(replace);

    if (at < 0) throw new Error(`"${replace}" does not occur in the text.`);

    return [at, at + replace.length];
  }

  return [0, text.length];
}
