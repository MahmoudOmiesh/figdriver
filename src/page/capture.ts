import { parseColor, splitTop } from "../core/css";
import { assetSlug, titleCase } from "../core/naming";
import {
  BLOCK_LEVEL,
  messageOf,
  round,
  selectorOf,
  truncateList,
  walk,
  withoutImages,
  type Asset,
  type Box,
  type Capture,
  type El,
  type ImageEl,
  type Pseudo,
  type Run,
  type Style,
  type Vars,
} from "../core/snapshot";

declare global {
  interface HTMLMediaElement {
    captureStream(): MediaStream;
  }

  interface Window {
    figdriverImages?: HTMLImageElement[];
    figdriverRoot?: string;
  }
}

const px = (v: string) => parseFloat(v) || 0;
let origin: [x: number, y: number] = [0, 0];

const boxOf = (r: DOMRect): Box => [
  round(r.x + scrollX - origin[0]),
  round(r.y + scrollY - origin[1]),
  round(r.width),
  round(r.height),
];

const transparent = (c: string) => (parseColor(c)?.a ?? 1) === 0;
const PHRASING = /^(EM|STRONG|SPAN|B|I|SMALL|MARK|SUB|SUP|CODE|U|S)$/;
const BG_URL = /url\("?([^")]+)"?\)/g;

function borderPaint(cs: CSSStyleDeclaration) {
  const side = (["Top", "Right", "Bottom", "Left"] as const).find((s) => px(cs[`border${s}Width`]) > 0) ?? "Top";

  return { borderColor: cs[`border${side}Color`], borderStyle: cs[`border${side}Style`] };
}

const scales = new WeakMap<Element, number>();

function scaleOf(e: Element): number {
  const known = scales.get(e);

  if (known !== undefined) return known;

  const [a = 1, b = 0, c = 0, d = 1] =
    /^matrix\(([^)]+)\)/.exec(getComputedStyle(e).transform)?.[1].split(",").map(Number) ?? [];

  const scale = (Math.sqrt(Math.abs(a * d - b * c)) || 1) * (e.parentElement ? scaleOf(e.parentElement) : 1);

  scales.set(e, scale);

  return scale;
}

const zoomOf = (e: Element) => (e.currentCSSZoom ?? 1) * scaleOf(e);

const zoomed = (css: string, zoom: number) =>
  zoom === 1 ? css : css.replace(/(-?\d*\.?\d+)px/g, (_, n: string) => `${round(parseFloat(n) * zoom)}px`);

const COLOR_FILTER = /(?:grayscale|sepia|saturate|hue-rotate|invert|brightness|contrast)\([^)]*\)/g;
const NO_FILTER = /^(?:(?:grayscale|sepia|invert|hue-rotate)\(0(?:deg)?\)|(?:saturate|brightness|contrast)\(1\))$/;
const colorFilters = new WeakMap<Element, string>();

const colorFilterIn = (filter: string) =>
  (filter.match(COLOR_FILTER) ?? []).filter((f) => !NO_FILTER.test(f)).join(" ");

function colorFilterOf(e: Element): string {
  const known = colorFilters.get(e);

  if (known !== undefined) return known;
  const outer = e.parentElement ? colorFilterOf(e.parentElement) : "";
  const filter = `${colorFilterIn(getComputedStyle(e).filter)} ${outer}`.trim();
  colorFilters.set(e, filter);

  return filter;
}

const withoutColorFilter = (style: Style): Style => ({
  ...style,
  filter: style.filter?.replace(COLOR_FILTER, "").trim().replace(/\s+/g, " ") || undefined,
});

const paintsOnlyImages = (s: Style) =>
  transparent(s.bg) &&
  s.shadow === "none" &&
  s.border.every((b) => b === 0) &&
  splitTop(s.bgImage).every((layer) => layer === "none" || layer.startsWith("url("));

const drawsOnlyImages = (el: El): boolean =>
  el.kind === "image"
    ? el.tag !== "video"
    : el.kind === "frame" &&
      paintsOnlyImages(el.style) &&
      el.pseudos.every((p) => !p.text && paintsOnlyImages(p.style)) &&
      el.children.every(drawsOnlyImages);

function styleOf(cs: CSSStyleDeclaration, w: number, h: number, assetName: (url: string) => string, zoom = 1): Style {
  const len = (v: string) => px(v) * zoom;

  const corner = (v: string) => {
    const [x, y = x] = v.split(" ");

    return x.endsWith("%") ? Math.min(w * px(x), h * px(y)) / 100 : len(x);
  };

  return {
    display: cs.display,
    position: cs.position,
    zIndex: cs.zIndex,
    flexDirection: cs.flexDirection,
    flexWrap: cs.flexWrap,
    justify: cs.justifyContent,
    align: cs.alignItems,
    alignSelf: cs.alignSelf,
    flexGrow: cs.flexGrow,
    gap: [len(cs.rowGap), len(cs.columnGap)],
    pad: [len(cs.paddingTop), len(cs.paddingRight), len(cs.paddingBottom), len(cs.paddingLeft)],
    margin: [len(cs.marginTop), len(cs.marginRight), len(cs.marginBottom), len(cs.marginLeft)],
    maxWidth: zoomed(cs.maxWidth, zoom),
    gridCols: zoomed(cs.gridTemplateColumns, zoom),
    gridRows: zoomed(cs.gridTemplateRows, zoom),
    textAlign: cs.textAlign,
    bg: cs.backgroundColor,
    bgImage: cs.backgroundImage,
    bgSize: zoomed(cs.backgroundSize, zoom),
    bgPos: zoomed(cs.backgroundPosition, zoom),
    radius: [
      corner(cs.borderTopLeftRadius),
      corner(cs.borderTopRightRadius),
      corner(cs.borderBottomRightRadius),
      corner(cs.borderBottomLeftRadius),
    ],
    border: [len(cs.borderTopWidth), len(cs.borderRightWidth), len(cs.borderBottomWidth), len(cs.borderLeftWidth)],
    ...borderPaint(cs),
    borderImage: cs.borderImageSource === "none" ? undefined : cs.borderImageSource,
    shadow: zoomed(cs.boxShadow, zoom),
    opacity: px(cs.opacity),
    overflow: cs.overflow,
    transform: cs.transform,
    backdrop: zoomed(cs.backdropFilter, zoom),
    objectFit: cs.objectFit,
    filter: cs.filter === "none" ? undefined : zoomed(cs.filter, zoom),
    mixBlendMode: cs.mixBlendMode === "normal" ? undefined : cs.mixBlendMode,
    clipPath: cs.clipPath === "none" ? undefined : zoomed(cs.clipPath, zoom),
    mask:
      cs.maskImage === "none"
        ? undefined
        : {
            image: cs.maskImage,
            size: zoomed(cs.maskSize, zoom),
            pos: zoomed(cs.maskPosition, zoom),
            repeat: cs.maskRepeat,
            clip: cs.maskClip,
            origin: cs.maskOrigin,
            composite: cs.maskComposite,
            mode: cs.maskMode,
            images: [...cs.maskImage.matchAll(BG_URL)].map(([, url]) => (inPage(url) ? "" : assetName(url))),
          },
    textWrap: /balance|pretty/.exec(cs.getPropertyValue("text-wrap-style"))?.[0],
  };
}

function sizeBeforeTransform(cs: CSSStyleDeclaration, zoom: number): [number, number] {
  const frame =
    cs.boxSizing === "border-box"
      ? [0, 0]
      : [
          px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth),
          px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth),
        ];

  return [round((px(cs.width) + frame[0]) * zoom), round((px(cs.height) + frame[1]) * zoom)];
}

function inPage(url: string) {
  const u = new URL(url, location.href);

  return !!u.hash && u.origin + u.pathname + u.search === location.origin + location.pathname + location.search;
}

const paints = (s: Style) =>
  !transparent(s.bg) ||
  s.bgImage !== "none" ||
  s.border.some((b) => b > 0) ||
  s.shadow !== "none" ||
  s.backdrop !== "none" ||
  !!s.mask ||
  !!s.clipPath;

const inlineStyle = (parent: Style): Style => ({
  ...parent,
  display: "inline",
  position: "static",
  flexGrow: "0",
  gridTemplate: undefined,
  maxWidth: "none",
  pad: [0, 0, 0, 0],
  margin: [0, 0, 0, 0],
  bg: "rgba(0, 0, 0, 0)",
  bgImage: "none",
  border: [0, 0, 0, 0],
  borderImage: undefined,
  shadow: "none",
  backdrop: "none",
  transform: "none",
  opacity: 1,
  filter: undefined,
  mixBlendMode: undefined,
  mask: undefined,
  clipPath: undefined,
  textWrap: undefined,
});

const normalLineHeights = new Map<string, number>();

function normalLineHeight(cs: CSSStyleDeclaration) {
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const known = normalLineHeights.get(font);

  if (known !== undefined) return known;
  const probe = document.body.appendChild(document.createElement("span"));
  Object.assign(probe.style, { font, lineHeight: "normal", display: "inline-block", position: "absolute" });
  probe.textContent = "x";
  const height = probe.getBoundingClientRect().height / zoomOf(document.body);
  probe.remove();
  normalLineHeights.set(font, height);

  return height;
}

type FontProbes = Map<string, { el: Element; length: number }>;

function runOf(text: string, cs: CSSStyleDeclaration, at: Element | null | undefined, fontProbes: FontProbes): Run {
  const zoom = at ? zoomOf(at) : 1;
  const size = round(px(cs.fontSize) * zoom);
  const link = at?.closest("a[href]");
  const fontFamily = cs.fontFamily.trim() || undefined;

  if (fontFamily && at && text.trim().length > (fontProbes.get(fontFamily)?.length ?? 0))
    fontProbes.set(fontFamily, { el: at, length: text.trim().length });

  return {
    text,
    size,
    weight: px(cs.fontWeight),
    lineHeight:
      round((cs.lineHeight === "normal" ? normalLineHeight(cs) : px(cs.lineHeight)) * zoom) || round(size * 1.2),
    letterSpacing: round(px(cs.letterSpacing) * zoom),
    color: cs.color,
    upper: cs.textTransform === "uppercase",
    underline: cs.textDecorationLine.includes("underline"),
    italic: cs.fontStyle === "italic",
    fontFamily,
    strike: cs.textDecorationLine.includes("line-through") || undefined,
    href: link instanceof HTMLAnchorElement && link.href ? link.href : undefined,
  };
}

function pseudoText(cs: CSSStyleDeclaration) {
  if (cs.display === "none") return;
  const raw = cs.content.trim();

  if (raw.length < 2) return;
  const quote = raw[0];

  if ((quote !== '"' && quote !== "'") || raw[raw.length - 1] !== quote) return;
  const text = raw.slice(1, -1).replace(/\\(.)/g, "$1");

  return text.trim() ? text : undefined;
}

function inlinePseudoRun(e: Element, which: Pseudo["which"], fontProbes: FontProbes) {
  const cs = getComputedStyle(e, `::${which}`);
  const text = cs.display === "inline" && cs.visibility !== "hidden" && px(cs.opacity) > 0 && pseudoText(cs);

  return text ? runOf(text, cs, e, fontProbes) : undefined;
}

function pseudoOf(
  cs: CSSStyleDeclaration,
  which: Pseudo["which"],
  box: Box,
  host: Style,
  hostEl: Element,
  assetName: (url: string, filter?: string) => string,
  fontProbes: FontProbes,
): Pseudo | undefined {
  if (cs.content === "none" || cs.content === "normal" || cs.display === "none") return;
  const m = cs.transform.match(/^matrix\(([^,]+), [^,]+, [^,]+, ([^,]+),/);

  if (m && (px(m[1]) === 0 || px(m[2]) === 0)) return;
  const zoom = zoomOf(hostEl);
  const [w, h] = [px(cs.width) * zoom, px(cs.height) * zoom];
  const drawn = styleOf(cs, w, h, assetName, zoom);
  const flow = cs.position === "static" || cs.position === "relative";
  const text = flow ? undefined : pseudoText(cs);
  const style = !text && paintsOnlyImages(drawn) ? withoutColorFilter(drawn) : drawn;

  if ((!paints(style) && !text) || !w || !h) return;
  const [x, y, bw, bh] = box;
  const [pt, pr, pb, pl] = host.pad.map((p, i) => p + host.border[i]);
  const row = !host.display.includes("flex") || !host.flexDirection.startsWith("column");
  const centered = host.align === "center";
  let at: [number, number];

  if (!flow) at = [x + host.border[3] + px(cs.left) * zoom, y + host.border[0] + px(cs.top) * zoom];
  else if (which === "before") at = [x + pl, centered && row ? y + pt + (bh - pt - pb - h) / 2 : y + pt];
  else at = row ? [x + bw - pr - w, centered ? y + pt + (bh - pt - pb - h) / 2 : y + pt] : [x + pl, y + bh - pb - h];

  return {
    which,
    flow,
    style,
    box: [round(at[0]), round(at[1]), round(w), round(h)],
    bgImages: collectBgImages(style.bgImage, assetName, `${colorFilterIn(cs.filter)} ${colorFilterOf(hostEl)}`.trim()),
    text: text ? runOf(text, cs, hostEl, fontProbes) : undefined,
  };
}

const isPicture = (e: Element) =>
  e instanceof HTMLImageElement || e instanceof HTMLCanvasElement || e instanceof HTMLVideoElement;

function clippedAway(e: Element, cs: CSSStyleDeclaration) {
  const inset = /^inset\((.*?)(?: round .*)?\)/.exec(cs.clipPath);

  if (inset) {
    const [width, height] = e instanceof HTMLElement ? [e.offsetWidth, e.offsetHeight] : sizeBeforeTransform(cs, 1);
    const [top, right = top, bottom = top, left = right] = inset[1].split(" ");

    const cutsAll = (from: string, to: string, size: number) => {
      const cut = (v: string) => (v.endsWith("%") ? (size * px(v)) / 100 : px(v));

      return (size > 0 || e instanceof HTMLElement) && cut(from) + cut(to) >= size;
    };

    if (cutsAll(top, bottom, height) || cutsAll(left, right, width)) return true;
  }

  if (!/absolute|fixed/.test(cs.position)) return false;
  const rect = /^rect\((.*)\)/.exec(cs.clip);

  if (rect) {
    const [top, right, bottom, left] = rect[1].split(/,\s*/);
    const edge = (v: string, auto: number) => (v === "auto" ? auto : px(v));

    if (edge(bottom, Infinity) <= edge(top, 0) || edge(right, Infinity) <= edge(left, 0)) return true;
  }

  if (!(e instanceof HTMLElement) || isPicture(e) || cs.overflow.includes("visible")) return false;
  const { width, height } = e.getBoundingClientRect();

  return (
    width <= 1 &&
    height <= 1 &&
    !paints(styleOf(cs, 0, 0, String)) &&
    ![...e.querySelectorAll("*")].some((c) => getComputedStyle(c).position === "fixed")
  );
}

const isVisible = (e: Element, cs: CSSStyleDeclaration) =>
  cs.display !== "none" &&
  cs.visibility !== "hidden" &&
  px(cs.opacity) > 0 &&
  (e.getClientRects().length > 0 ||
    cs.display === "contents" ||
    cs.position === "absolute" ||
    cs.position === "fixed") &&
  !clippedAway(e, cs);

function isTextLeaf(e: Element): boolean {
  const layout = /flex|grid/.test(getComputedStyle(e).display);

  return [...e.childNodes].every((c) => {
    if (c.nodeType !== Node.ELEMENT_NODE) return true;

    if (!(c instanceof HTMLElement) || isPicture(c)) return false;

    if (c.tagName === "BR") return true;
    const cs = getComputedStyle(c);

    if (!isVisible(c, cs)) return true;

    if (layout || !(cs.display === "inline" || cs.display === "contents" || PHRASING.test(c.tagName))) return false;

    return !paints(styleOf(cs, 0, 0, String)) && cs.paddingLeft === "0px" && cs.paddingTop === "0px" && isTextLeaf(c);
  });
}

function runsOf(e: Element, fontProbes: FontProbes): Run[] {
  const out: Run[] = [];

  const push = (r: Run) => {
    const prev = out[out.length - 1];
    let text = r.text;

    if (!prev || /\s$/.test(prev.text)) text = text.replace(/^ +/, "");

    if (text === "\n" && prev) prev.text = prev.text.replace(/ +$/, "");

    if (text) out.push({ ...r, text });
  };

  const inside = (n: Element) => {
    const [before, after] = [inlinePseudoRun(n, "before", fontProbes), inlinePseudoRun(n, "after", fontProbes)];

    if (before) push(before);
    n.childNodes.forEach(walk);

    if (after) push(after);
  };

  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) {
      const text = (n.textContent ?? "").replace(/\s+/g, " ");

      if (text) push(runOf(text, getComputedStyle(n.parentElement!), n.parentElement, fontProbes));
    } else if (n instanceof HTMLElement) {
      const cs = getComputedStyle(n);

      if (n.tagName !== "BR" && !isVisible(n, cs)) return;
      const block = n.tagName === "BR" || BLOCK_LEVEL.test(cs.display);

      if (block && out.length) push({ ...out[out.length - 1], text: "\n" });

      if (n.tagName !== "BR") inside(n);
    }
  };

  inside(e);

  if (!out.length) return [];
  const last = out[out.length - 1];
  last.text = last.text.replace(/\s+$/, "");

  return out.filter((r) => r.text);
}

function linesOf(e: Element): Box {
  const lines: DOMRect[] = [];

  const texts = document.createTreeWalker(e, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (n) => {
    if (!(n instanceof Element)) return NodeFilter.FILTER_ACCEPT;

    return isVisible(n, getComputedStyle(n)) ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_REJECT;
  });

  for (let t = texts.nextNode(); t; t = texts.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(t);
    lines.push(...[...range.getClientRects()].filter((r) => r.width && r.height));
  }

  if (!lines.length) {
    const range = document.createRange();
    range.selectNodeContents(e);
    const rect = range.getBoundingClientRect();

    return boxOf(rect.width ? rect : e.getBoundingClientRect());
  }

  const [left, top] = [Math.min(...lines.map((r) => r.left)), Math.min(...lines.map((r) => r.top))];
  const [right, bottom] = [Math.max(...lines.map((r) => r.right)), Math.max(...lines.map((r) => r.bottom))];

  return boxOf(new DOMRect(left, top, right - left, bottom - top));
}

function renderedText(t: Text) {
  const raw = t.textContent ?? "";
  const lead = /^\s*/.exec(raw)?.[0].length ?? 0;
  const trail = /\s*$/.exec(raw)?.[0].length ?? 0;

  const shown = (from: number, to: number) => {
    const range = document.createRange();
    range.setStart(t, from);
    range.setEnd(t, to);

    return from < to && range.getBoundingClientRect().width > 0;
  };

  const text = raw.trim().replace(/\s+/g, " ");

  return `${shown(0, lead) ? " " : ""}${text}${shown(raw.length - trail, raw.length) ? " " : ""}`;
}

function textChild(t: Text, parent: Style, cs: CSSStyleDeclaration, fontProbes: FontProbes): El {
  const range = document.createRange();
  range.selectNodeContents(t);
  const box = boxOf(range.getBoundingClientRect());

  return {
    kind: "text",
    tag: "#text",
    cls: [],
    box,
    content: box,
    style: inlineStyle(parent),
    runs: [runOf(renderedText(t), cs, t.parentElement, fontProbes)],
  };
}

const FONT_PROPERTIES = [
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "font-stretch",
  "font-kerning",
  "font-feature-settings",
  "font-variation-settings",
  "font-variant-caps",
  "font-variant-ligatures",
  "font-variant-numeric",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-transform",
];

function sizeOfText(text: string, cs: CSSStyleDeclaration, zoom: number, width?: number): [number, number] {
  const mirror = document.body.appendChild(document.createElement("div"));
  mirror.style.all = "initial";

  for (const p of FONT_PROPERTIES) mirror.style.setProperty(p, cs.getPropertyValue(p));
  Object.assign(mirror.style, {
    position: "absolute",
    visibility: "hidden",
    display: "block",
    whiteSpace: width === undefined ? "pre" : "pre-wrap",
    overflowWrap: "break-word",
    width: width === undefined ? "max-content" : `${width / zoom}px`,
  });
  mirror.textContent = text;
  const rect = mirror.getBoundingClientRect();
  mirror.remove();
  const drawn = zoom / zoomOf(document.body);

  return [rect.width * drawn, rect.height * drawn];
}

const FIELD_ALIGN = new Map([
  ["center", 0.5],
  ["-webkit-center", 0.5],
  ["right", 1],
  ["-webkit-right", 1],
]);

function fieldAlign(cs: CSSStyleDeclaration) {
  const rtl = cs.direction === "rtl";

  if (/^(start|justify)$/.test(cs.textAlign)) return rtl ? 1 : 0;

  if (cs.textAlign === "end") return rtl ? 0 : 1;

  return FIELD_ALIGN.get(cs.textAlign) ?? 0;
}

function measureFieldText(
  e: HTMLInputElement | HTMLTextAreaElement,
  box: Box,
  style: Style,
  cs: CSSStyleDeclaration,
  fontProbes: FontProbes,
): El[] {
  const shown = e.value ? (e.type === "password" ? "•".repeat(e.value.length) : e.value) : e.placeholder;

  if (!shown) return [];
  const runCs = e.value ? cs : getComputedStyle(e, "::placeholder");
  const run = runOf(shown, runCs, e, fontProbes);
  const zoom = zoomOf(e);
  const left = (px(cs.paddingLeft) + px(cs.borderLeftWidth)) * zoom;
  const right = (px(cs.paddingRight) + px(cs.borderRightWidth)) * zoom;
  const width = box[2] - left - right;
  let content: Box;

  if (e instanceof HTMLTextAreaElement)
    content = [
      round(box[0] + left),
      round(box[1] + (px(cs.paddingTop) + px(cs.borderTopWidth)) * zoom),
      round(width),
      round(sizeOfText(shown, runCs, zoom, width)[1]),
    ];
  else {
    const drawn = Math.min(width, sizeOfText(shown, runCs, zoom)[0]);
    content = [
      round(box[0] + left + (width - drawn) * fieldAlign(runCs)),
      round(box[1] + (box[3] - run.lineHeight) / 2),
      round(drawn),
      run.lineHeight,
    ];
  }

  return [{ kind: "text", tag: "#text", cls: [], box: content, content, style: inlineStyle(style), runs: [run] }];
}

function serializeSvg(e: SVGSVGElement, box: Box, cs: CSSStyleDeclaration) {
  // SAFETY: a node's clone is an element of the node's own class.
  const clone = e.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("width", String(box[2]));
  clone.setAttribute("height", String(box[3]));
  const sources = e.querySelectorAll("*");
  clone.querySelectorAll("*").forEach((c, i) => {
    const source = sources[i];
    const ccs = getComputedStyle(source);

    for (const a of ["stroke", "fill"] as const) {
      if (!ccs[a].startsWith("url(") || c.getAttribute(a) == null) c.setAttribute(a, ccs[a]);
    }

    if (source instanceof SVGTextElement && source.closest("mask")) {
      c.setAttribute("font-size", ccs.fontSize);
      c.setAttribute("font-family", ccs.fontFamily);
      c.setAttribute("font-weight", ccs.fontWeight);
    }

    if (ccs.opacity !== "1") c.setAttribute("opacity", ccs.opacity);

    if (ccs.visibility === "hidden") c.setAttribute("visibility", "hidden");

    if (ccs.transform !== "none" && source instanceof SVGGraphicsElement) {
      const bbox = ccs.transformBox === "fill-box" ? source.getBBox() : { x: 0, y: 0 };
      const [ox, oy] = ccs.transformOrigin.split(" ").map(px);
      const [x, y] = [bbox.x + ox, bbox.y + oy];
      c.setAttribute("transform", `translate(${x} ${y}) ${ccs.transform} translate(${-x} ${-y})`);
    }
  });
  clone.querySelectorAll("foreignObject").forEach((f) => f.remove());
  const uses = [...e.querySelectorAll("use")];
  clone.querySelectorAll("use").forEach((c, i) => inlineUse(c, uses[i]));

  const markup = clone.querySelector("mask text") ? new XMLSerializer().serializeToString(clone) : clone.outerHTML;

  return markup.replace(/currentColor/g, cs.color);
}

const USE_GEOMETRY = new Set(["href", "xlink:href", "x", "y", "width", "height"]);
const VIEWPORT_ATTRS = new Set(["id", "viewBox", "preserveAspectRatio", "x", "y", "width", "height"]);

function inlineUse(target: SVGUseElement, source: SVGUseElement, depth = 0) {
  const id = (source.getAttribute("href") ?? source.getAttribute("xlink:href"))?.match(/^#(.+)/)?.[1];
  // SAFETY: an element's root node is its document or the shadow root holding it.
  const ref = id && (source.getRootNode() as Document | ShadowRoot).getElementById(id);

  if (!(ref instanceof SVGElement) || depth > 8) return;
  const ns = "http://www.w3.org/2000/svg";
  const viewport = ref instanceof SVGSymbolElement || ref instanceof SVGSVGElement;
  const wrapper = document.createElementNS(ns, viewport ? "svg" : "g");

  for (const { name, value } of target.attributes) if (!USE_GEOMETRY.has(name)) wrapper.setAttribute(name, value);
  const [x, y] = ["x", "y"].map((a) => source.getAttribute(a) ?? "0");

  if (viewport) {
    for (const a of ["viewBox", "preserveAspectRatio"]) {
      const v = ref.getAttribute(a);

      if (v) wrapper.setAttribute(a, v);
    }

    wrapper.setAttribute("x", x);
    wrapper.setAttribute("y", y);

    for (const a of ["width", "height"])
      wrapper.setAttribute(a, source.getAttribute(a) ?? ref.getAttribute(a) ?? "100%");
  } else if (x !== "0" || y !== "0") wrapper.setAttribute("transform", `translate(${x} ${y})`);

  const color = getComputedStyle(source).color;
  const content = (viewport ? [...ref.childNodes] : [ref]).map((n) => n.cloneNode(true));

  if (viewport) {
    const paint = document.createElementNS(ns, "g");

    for (const { name, value } of ref.attributes) if (!VIEWPORT_ATTRS.has(name)) paint.setAttribute(name, value);
    paint.append(...content);
    wrapper.append(paint);
  } else wrapper.append(...content);

  for (const c of wrapper.querySelectorAll("*"))
    for (const a of ["fill", "stroke"]) if (c.getAttribute(a) === "currentColor") c.setAttribute(a, color);

  const sources = [ref, ...ref.querySelectorAll("use")].filter((n) => n instanceof SVGUseElement);
  wrapper.querySelectorAll("use").forEach((c, i) => inlineUse(c, sources[i], depth + 1));
  target.replaceWith(wrapper);
}

const settled = (e: HTMLElement, ready: string, limit: number) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      e.removeEventListener(ready, done);
      e.removeEventListener("error", done);
      resolve();
    };

    const timer = setTimeout(done, limit);
    e.addEventListener(ready, done, { once: true });
    e.addEventListener("error", done, { once: true });
  });

const MEDIA_LIMIT_MS = 8000;
const QUIET_MS = 500;
const QUIET_LIMIT_MS = 5000;
const waited = new Set<Element>();

async function loadMedia(limit: number) {
  const created = window.figdriverImages?.filter((i) => !i.complete) ?? [];
  const images = [...document.images, ...created];

  for (const img of images) img.loading = "eager";

  const loading = [
    ...images.flatMap((e) => (e.complete && e.currentSrc ? [] : [{ e, ready: "load" }])),
    ...[...document.querySelectorAll("video")].flatMap((e) =>
      e.autoplay && e.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ? [{ e, ready: "loadeddata" }] : [],
    ),
  ].filter(({ e }) => !waited.has(e));

  for (const { e } of loading) waited.add(e);
  await Promise.all(loading.map(({ e, ready }) => settled(e, ready, limit)));

  return loading.length > 0;
}

const quietDom = (until: number) =>
  new Promise<void>((done) => {
    const finish = () => {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(limit);
      done();
    };

    const observer = new MutationObserver((records) => {
      if (!records.some((r) => [...r.addedNodes].some((n) => n instanceof Element))) return;
      clearTimeout(quiet);
      quiet = setTimeout(finish, QUIET_MS);
    });

    let quiet = setTimeout(finish, QUIET_MS);
    const limit = setTimeout(finish, until - performance.now());
    observer.observe(document, { childList: true, subtree: true });
  });

async function waitForPageMedia() {
  await loadMedia(MEDIA_LIMIT_MS);
  const until = performance.now() + QUIET_LIMIT_MS;
  const left = () => Math.max(0, until - performance.now());
  const isFilled = (e: Element) => isPicture(e) || e.childElementCount > 0 || !!e.textContent?.trim();
  const awaitsRoot = () => wantedRoot !== undefined && !rootsNamed(wantedRoot).some((e) => isDrawn(e) && isFilled(e));

  do await quietDom(until);
  while (((await loadMedia(left())) || awaitsRoot()) && left());
  await document.fonts.ready;
  scrollTo(0, 0);
}

function eachAccessibleSheet(visit: (rules: CSSRuleList) => void) {
  for (const sheet of document.styleSheets) {
    try {
      visit(sheet.cssRules);
    } catch {
      continue;
    }
  }
}

function addCustomProps(target: Record<string, string>, style: CSSStyleDeclaration) {
  for (const p of style)
    if (p.startsWith("--") && !p.startsWith("--tw")) target[p.slice(2)] = style.getPropertyValue(p).trim();
}

function collectRootTokens() {
  const tokens: Record<string, string> = {};

  eachAccessibleSheet((rules) => {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule && rule.selectorText.startsWith(":root")) addCustomProps(tokens, rule.style);
    }
  });

  return tokens;
}

const THEME_SELECTOR = /^(?::root|html|body)?(?:\[data-theme=["']?([\w-]+)["']?\]|\.(dark))$/;

function collectThemes() {
  const themes: Record<string, Record<string, string>> = {};

  const add = (theme: string, style: CSSStyleDeclaration) => {
    if (/^light$/i.test(theme)) return;
    addCustomProps((themes[titleCase(theme)] ??= {}), style);
  };

  const visit = (rules: CSSRuleList, dark: boolean) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule)
        visit(rule.cssRules, dark || /prefers-color-scheme:\s*dark/.test(rule.conditionText));
      else if (rule instanceof CSSStyleRule) {
        const selectors = rule.selectorText.split(",").map((s) => s.trim());
        const theme = selectors.map((s) => s.match(THEME_SELECTOR)).find(Boolean);

        if (theme) add(theme[1] ?? theme[2], rule.style);
        else if (dark && selectors.some((s) => /^(:root|html)$/.test(s))) add("dark", rule.style);
      } else if (rule instanceof CSSGroupingRule) visit(rule.cssRules, dark);
    }
  };

  eachAccessibleSheet((rules) => visit(rules, false));

  return themes;
}

const collectBgImages = (bgImage: string, assetName: (url: string, filter: string) => string, filter: string) =>
  [...bgImage.matchAll(BG_URL)].map((m) => assetName(m[1], filter));

type Raster = { blob: Blob; size: [number, number] };

type Source = { url: string; read: () => Promise<Raster | undefined>; retryWithMotion?: boolean };

const clips = new Map<string, Source>();

class BlankCanvasError extends Error {}

async function fetchAssets(sources: Map<string, Source>, deferBlank = false) {
  const assets: Record<string, Asset> = {};
  const bytes: Record<string, string> = {};
  const skipped: { url: string; reason: string }[] = [];

  const read = await Promise.all(
    [...sources].map(
      async ([name, source]): Promise<{
        name: string;
        source: Source;
        raster?: Raster;
        reason?: string;
        deferred?: boolean;
      }> => {
        try {
          return { name, source, raster: await source.read() };
        } catch (e) {
          if (deferBlank && source.retryWithMotion && e instanceof BlankCanvasError)
            return { name, source, deferred: true };

          return { name, source, reason: messageOf(e) };
        }
      },
    ),
  );

  for (const r of read) {
    if (r.deferred) {
      clips.set(r.name, r.source);
      continue;
    }

    if (r.reason) skipped.push({ url: r.source.url, reason: r.reason });

    if (!r.raster) continue;
    const { blob, size } = r.raster;
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = "";

    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    bytes[r.name] = btoa(s);
    assets[r.name] = { url: r.source.url, mime: blob.type.split(";")[0], size };
  }

  return { assets, bytes, skipped };
}

const raf = requestAnimationFrame.bind(window);
const heldFrames: FrameRequestCallback[] = [];
const paused: Animation[] = [];
const FROZEN = Symbol.for("figdriver.frozen");
const holdResize = (e: Event) => e.stopImmediatePropagation();
let frozen = false;
let markRead: (problem?: string) => void = () => {};
const read = new Promise<string | undefined>((done) => (markRead = done));
let fetchAfterShot = () => {};
const shot = new Promise<void>((done) => (fetchAfterShot = done));

async function holdAnimations() {
  const running = () =>
    document.getAnimations().filter((a) => a.playState === "running" && a.timeline?.currentTime != null);

  const ending = running().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.race([
    Promise.allSettled(ending.map((a) => a.finished)),
    new Promise((done) => setTimeout(done, 5000)),
  ]);
  paused.push(...running());

  for (const a of paused) a.pause();
  await Promise.allSettled(paused.map((a) => a.ready));
}

function freezeMotion() {
  if (frozen) return;
  frozen = true;
  window.requestAnimationFrame = (frame) => heldFrames.push(frame);
  Reflect.set(window, FROZEN, true);
  addEventListener("resize", holdResize, true);
}

function thawMotion() {
  if (frozen) {
    frozen = false;
    removeEventListener("resize", holdResize, true);
    Reflect.set(window, FROZEN, false);
    window.requestAnimationFrame = raf;
    heldFrames.splice(0).forEach(raf);
  }

  for (const a of paused.splice(0)) a.play();
}

const wantedRoot = window.figdriverRoot;
let clip: Box | undefined;

function isDrawn(e: Element) {
  const { width, height } = e.getBoundingClientRect();

  if (!width || !height || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;

  for (let at: Element | null = e; at; at = at.parentElement) if (clippedAway(at, getComputedStyle(at))) return false;

  return true;
}

type Drawn = { element: Element; cutOff: boolean };

async function drawn(candidates: Element[]) {
  const elements = candidates.filter(
    (e) => (e instanceof HTMLElement || (e instanceof SVGSVGElement && !e.ownerSVGElement)) && isDrawn(e),
  );

  if (!elements.length) return [];
  const { scrollWidth, scrollHeight } = document.documentElement;
  const right = Math.max(0, scrollWidth - innerWidth);
  const bottom = Math.max(0, scrollHeight - innerHeight);

  return new Promise<Drawn[]>((resolve) => {
    const observer = new IntersectionObserver(
      (entries) => {
        observer.disconnect();
        resolve(
          entries.flatMap(({ target, intersectionRect: r, boundingClientRect: b }) =>
            r.width > 0 && r.height > 0
              ? [{ element: target, cutOff: r.width < b.width - 1 || r.height < b.height - 1 }]
              : [],
          ),
        );
      },
      { rootMargin: `0px ${right}px ${bottom}px 0px` },
    );

    for (const element of elements) observer.observe(element);
  });
}

function outlined(selector: string) {
  const [, path, cut, slot] = /^(.*?)(…)?(?:\[data-slot=(".*")\])?$/.exec(selector) ?? [];

  return (e: Element) => {
    const own = selectorOf({ tag: e.tagName.toLowerCase(), cls: [...e.classList] });

    return (
      `${own}${cut ? "" : "."}`.startsWith(`${path}.`) &&
      (!slot || JSON.stringify(e.getAttribute("data-slot")) === slot)
    );
  };
}

function rootsNamed(selector: string) {
  try {
    const found = [...document.querySelectorAll(selector)];

    if (found.some(isDrawn)) return found;
  } catch {}

  return [...document.querySelectorAll("*")].filter(outlined(selector));
}

async function findRoot(selector: string): Promise<Drawn | { problem: string }> {
  const selectorIn = (e: Element) => selectorOf({ tag: e.tagName.toLowerCase(), cls: [...e.classList] });

  const found = await drawn(rootsNamed(selector));

  if (found.length === 1) return found[0];
  const named = `At ${innerWidth}×${innerHeight}, --root ${JSON.stringify(selector)}`;

  if (!found.length)
    return {
      problem: `${named} matches no element that the page draws. Pass a CSS selector, or an element's selector as \`figdriver import outline\` prints it.`,
    };
  const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

  const samples = found.map(({ element: e }) => {
    const [x, y, w, h] = boxOf(e.getBoundingClientRect()).map(Math.round);
    const text = e instanceof HTMLElement ? cut(e.innerText.trim().replace(/\s+/g, " "), 40) : "";

    return `${cut(selectorIn(e), 80)} ${w}×${h} at ${x},${y}${text && ` ${JSON.stringify(text)}`}`;
  });

  return {
    problem: `${named} matches ${found.length} elements. Narrow it to one of them: ${truncateList(samples, 5, "; ")}`,
  };
}

function plainBody(child: El, [, , w, h]: Box, bg: string): El {
  const plain = document.body.appendChild(document.createElement("div"));
  plain.style.cssText = "all: initial !important; display: block !important";
  const style = styleOf(getComputedStyle(plain), 0, 0, String);
  plain.remove();
  child.style = {
    ...child.style,
    margin: [0, 0, 0, 0],
    position: child.style.position === "static" ? "static" : "relative",
    transform: child.style.transform.startsWith("matrix(1, 0, 0, 1,") ? "none" : child.style.transform,
  };

  return {
    kind: "frame",
    tag: "body",
    cls: [...document.body.classList],
    box: [0, 0, w, h],
    style: { ...style, bg },
    children: [child],
    pseudos: [],
    bgImages: [],
  };
}

async function capture(): Promise<Capture> {
  await waitForPageMedia();
  await holdAnimations();
  freezeMotion();
  const found = wantedRoot === undefined ? { element: document.body, cutOff: false } : await findRoot(wantedRoot);

  if ("problem" in found) {
    markRead(found.problem);
    throw new Error(found.problem);
  }

  const target = found.element;

  if (wantedRoot !== undefined) {
    const { x, y, width, height } = target.getBoundingClientRect();
    origin = [x + scrollX, y + scrollY];
    clip = [
      Math.round(origin[0]),
      Math.round(origin[1]),
      Math.max(1, Math.round(width)),
      Math.max(1, Math.round(height)),
    ];
  }

  const tokens = collectRootTokens();
  const themes = collectThemes();
  const sources = new Map<string, Source>();
  const named = new Map<string | Element, string>();
  const namedVideos = new Map<string | Element, string>();
  const clipForStill = new Map<string, string>();
  const takenAssetNames = new Set<string>();
  const fontProbes: FontProbes = new Map();
  const cutouts = new Map<El, ImageEl>();

  const nameOf = (key: string | Element, slug: string, source: Source, into = sources, registry = named) => {
    const known = registry.get(key);

    if (known !== undefined) return known;
    const name = assetSlug(slug, takenAssetNames);
    takenAssetNames.add(name);
    into.set(name, source);
    registry.set(key, name);

    return name;
  };

  const assetName = (url: string, filter = "") =>
    nameOf(filter ? `${url} ${filter}` : url, url, {
      url,
      read: async () => tinted(await imageOf(url), filter),
    });

  const pictureOf = (e: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement, selector: string) => {
    const filter = colorFilterOf(e);

    if (e instanceof HTMLImageElement) return { image: assetName(e.currentSrc, filter) };
    const tag = e.tagName.toLowerCase();

    const image =
      e instanceof HTMLVideoElement && e.readyState < HTMLMediaElement.HAVE_CURRENT_DATA && e.poster
        ? assetName(e.poster, filter)
        : nameOf(e, tag, {
            url: selector,
            read: async () => tinted(await stillOf(e), filter),
            retryWithMotion: e instanceof HTMLCanvasElement,
          });

    const videoKey = e instanceof HTMLVideoElement && e.currentSrc ? e.currentSrc : e;
    const videoSlug = e instanceof HTMLVideoElement && e.currentSrc ? e.currentSrc : `${tag}-video`;

    const video = nameOf(
      videoKey,
      videoSlug,
      {
        url: e instanceof HTMLVideoElement ? e.currentSrc || selector : selector,
        async read() {
          try {
            return await (e instanceof HTMLVideoElement ? videoOf(e) : clipOf(e, filter));
          } catch (err) {
            throw new Error(`${messageOf(err)}, so its still frame stands in`);
          }
        },
      },
      clips,
      namedVideos,
    );

    clipForStill.set(video, image);

    return { image, video };
  };

  const pseudoTextHosts = new Set<string>();
  let recordNotes = true;

  const captureElement = (e: Element): El | undefined => {
    const el = readElement(e);

    return el?.style.filter && drawsOnlyImages(el) ? { ...el, style: withoutColorFilter(el.style) } : el;
  };

  const readElement = (e: Element): El | undefined => {
    if (e.tagName === "BR") return;
    const cs = getComputedStyle(e);

    if (!isVisible(e, cs)) return;
    const zoom = zoomOf(e);
    const box = boxOf(e.getBoundingClientRect());
    const style = styleOf(cs, box[2], box[3], assetName, zoom);
    const gridTemplate = cs.display.endsWith("grid") && e.computedStyleMap().get("grid-template-columns")?.toString();

    if (gridTemplate && gridTemplate !== "none") style.gridTemplate = zoomed(gridTemplate, zoom);

    const base = {
      tag: e.tagName.toLowerCase(),
      cls: [...e.classList],
      box,
      style,
      slot: e.getAttribute("data-slot") || undefined,
      label: e.getAttribute("aria-label") ?? e.getAttribute("alt") ?? undefined,
      size: /^matrix\([^,]+, (?!0,)/.test(cs.transform) ? sizeBeforeTransform(cs, zoom) : undefined,
    };

    if (isPicture(e)) return { ...base, kind: "image", ...pictureOf(e, selectorOf(base)) };

    if (e instanceof SVGSVGElement) {
      const svg = serializeSvg(e, box, cs);
      const embedded = [...e.querySelectorAll("foreignObject")];

      if (!embedded.length) {
        const vector: El = { ...base, kind: "svg", svg };

        if (recordNotes && e.querySelector("mask text")) {
          const image = nameOf(e, "svg-mask", {
            url: selectorOf(base),
            read: async () =>
              tinted(await imageOf("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)), colorFilterOf(e)),
          });

          cutouts.set(vector, { ...base, style: withoutColorFilter(style), kind: "image", image });
        }

        return vector;
      }

      const absolute = (c: El): El => ({ ...c, style: { ...c.style, position: "absolute" } });
      const html = embedded.flatMap((fo) => [...fo.children].flatMap((c) => captureElement(c) ?? []));
      const drawn = [...e.children].some((c) => !/^(foreignObject|defs|title|desc|style)$/.test(c.tagName));
      const drawing: El = { ...base, kind: "svg", style: inlineStyle(style), svg };

      return {
        ...base,
        kind: "frame",
        children: [...(drawn ? [drawing] : []), ...html].map(absolute),
        pseudos: [],
        bgImages: [],
      };
    }

    if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) {
      return {
        ...base,
        style: {
          ...style,
          display: style.display.startsWith("inline") ? "inline-block" : "block",
          gridTemplate: undefined,
        },
        kind: "frame",
        children: measureFieldText(e, box, style, cs, fontProbes),
        pseudos: [],
        bgImages: [],
      };
    }

    const pseudoStyles = (["before", "after"] as const).map((w) => [w, getComputedStyle(e, `::${w}`)] as const);
    const ownText = pseudoStyles.some(([, pcs]) => pcs.display === "inline" && pseudoText(pcs));
    const textual = (e.textContent?.trim() || ownText) && isTextLeaf(e);

    if (recordNotes) {
      for (const [w, pcs] of pseudoStyles) {
        if (pseudoText(pcs) && /static|relative/.test(pcs.position) && !(textual && pcs.display === "inline"))
          pseudoTextHosts.add(`${selectorOf(base)}::${w}`);
      }
    }

    const pseudos = pseudoStyles.flatMap(([w, pcs]) => pseudoOf(pcs, w, box, style, e, assetName, fontProbes) ?? []);

    if (textual) {
      const bare =
        !/flex|grid/.test(style.display) && !paints(style) && !pseudos.length && style.pad.every((p) => p === 0);

      const hasMixedInlineText =
        ownText ||
        [...e.childNodes].some(
          (c) =>
            (c.nodeType === Node.TEXT_NODE && c.textContent?.trim()) ||
            (c instanceof HTMLElement && c.tagName === "BR"),
        );

      if (bare || hasMixedInlineText) {
        const runs = runsOf(e, fontProbes);

        if (runs.length) {
          const content = linesOf(e);

          if (bare) return { ...base, kind: "text", runs, content };

          const text: El = {
            kind: "text",
            tag: "#text",
            cls: [],
            box: content,
            content,
            style: inlineStyle(style),
            runs,
          };

          return {
            ...base,
            kind: "frame",
            children: [text],
            pseudos,
            bgImages: collectBgImages(style.bgImage, assetName, colorFilterOf(e)),
          };
        }
      }
    }

    const children: El[] = [];

    const appendChildren = (host: Element, parentStyle: Style, parentCs: CSSStyleDeclaration) => {
      for (const c of host.childNodes) {
        if (c instanceof Element) {
          const ccs = getComputedStyle(c);

          if (ccs.display === "contents") {
            if (ccs.visibility !== "hidden") appendChildren(c, parentStyle, ccs);
            continue;
          }

          const k = captureElement(c);

          if (k) children.push(k);
        } else if (c instanceof Text && c.textContent?.trim())
          children.push(textChild(c, parentStyle, parentCs, fontProbes));
      }
    };

    appendChildren(e, style, cs);

    return {
      ...base,
      kind: "frame",
      children,
      pseudos,
      bgImages: collectBgImages(style.bgImage, assetName, colorFilterOf(e)),
    };
  };

  const captureRoot = () => {
    const el = captureElement(target)!;

    if (!clip) return el;
    const root = plainBody(el, clip, backdropOf(target.parentElement));
    const cutout = cutouts.get(el);

    if (cutout) cutouts.set(el, { ...cutout, style: withoutColorFilter(el.style) });

    return root;
  };

  const root = captureRoot();
  recordNotes = false;
  recordVars(root, Object.keys(tokens), captureRoot);
  markRead();
  await shot;
  const { assets, bytes, skipped } = await fetchAssets(sources, true);

  for (const [video, still] of clipForStill) if (!assets[still] && !clips.has(still)) clips.delete(video);

  const rasterized: string[] = [];

  if (cutouts.size)
    walk(root, (el) => {
      if (el.kind !== "frame") return;
      el.children = el.children.map((child) => {
        const cutout = cutouts.get(child);

        if (!cutout || !assets[cutout.image]) return child;
        rasterized.push(selectorOf(child));

        return cutout;
      });
    });

  const snapshot = {
    url: location.href,
    viewport: (clip ? [clip[2], clip[3]] : [innerWidth, document.documentElement.scrollHeight]) satisfies [
      number,
      number,
    ],
    tokens,
    root: withoutImages(root, (name) => !assets[name] && !clips.has(name)),
    assets,
    themes: Object.keys(themes).length ? themes : undefined,
  };

  const notes = pseudoTextHosts.size
    ? [
        `Pseudo-element text outside a line of text is dropped (make it inline, position it absolutely, or put the text in a real element instead): ${truncateList([...pseudoTextHosts], 8)}`,
      ]
    : [];

  if (found.cutOff)
    notes.push(
      `Part of ${selectorOf({ tag: target.tagName.toLowerCase(), cls: [...target.classList] })} is cut off on the page, so the snapshot holds more than the reference image shows. Capture with a taller or wider --viewport, or capture the element that cuts it off.`,
    );

  if (rasterized.length)
    notes.push(`SVG text masks captured as images to preserve the cutout lettering: ${truncateList(rasterized, 8)}`);
  const fonts = [...fontProbes.keys()];
  Object.assign(globalThis, { designFontProbes: fonts.map((f) => fontProbes.get(f)!.el) });

  return { snapshot, bytes, skipped, notes, hasClips: clips.size > 0, fonts };
}

function recordVars(root: El, names: string[], walk: () => El) {
  const probe = document.body.appendChild(document.createElement("i"));
  const rootStyle = getComputedStyle(document.documentElement);
  const byValue = new Map<string, string[]>();

  for (const name of names) {
    const value = rootStyle.getPropertyValue(`--${name}`).trim();
    probe.style.color = "";
    probe.style.color = /^(inherit|initial|unset|revert|revert-layer|currentcolor)$/i.test(value) ? "" : value;
    const color = getComputedStyle(probe).color;

    if (probe.style.color && !/rgba|\//.test(color)) {
      const list = byValue.get(color);

      if (list) list.push(name);
      else byValue.set(color, [name]);
    }
  }

  probe.remove();
  const shared = [...byValue.values()].filter((n) => n.length > 1).flat();

  if (!shared.length) return;

  const sentinel = (i: number) => `rgb(${1 + (i >> 8)}, ${i & 255}, 253)`;
  const tokenOf = new Map(shared.map((n, i) => [sentinel(i), n]));
  const style = document.documentElement.style;
  const saved = shared.map((n) => [style.getPropertyValue(`--${n}`), style.getPropertyPriority(`--${n}`)] as const);

  const still = document.head.appendChild(
    Object.assign(document.createElement("style"), {
      textContent: "*, ::before, ::after { transition: none !important; }",
    }),
  );

  shared.forEach((n, i) => style.setProperty(`--${n}`, sentinel(i), "important"));
  let probed: El;

  try {
    probed = walk();
  } finally {
    shared.forEach((n, i) => (saved[i][0] ? style.setProperty(`--${n}`, ...saved[i]) : style.removeProperty(`--${n}`)));
    document.documentElement.getBoundingClientRect();
    still.remove();
  }

  const varsOf = (pairs: [string, string | undefined][]) => {
    const vars: Vars = {};

    for (const [real, seen] of pairs) {
      const token = seen && tokenOf.get(seen);

      if (token) vars[real] = real in vars && vars[real] !== token ? "" : token;
    }

    for (const color in vars) if (!vars[color]) delete vars[color];

    return Object.keys(vars).length ? vars : undefined;
  };

  const boxPairs = (a: Style, b: Style): [string, string][] =>
    a.border.some((w) => w > 0)
      ? [
          [a.bg, b.bg],
          [a.borderColor, b.borderColor],
        ]
      : [[a.bg, b.bg]];

  const colorsIn = (svg: string) =>
    [...svg.matchAll(/ (?:fill|stroke)="([^"]*)"/g)].flatMap(([, v]) =>
      v !== "none" && v !== "transparent" && parseColor(v) ? [v] : [],
    );

  const zip = (a: El, b: El | undefined) => {
    if (!b || a.kind !== b.kind) return;
    const pairs: [string, string | undefined][] = boxPairs(a.style, b.style);

    if (a.kind === "text" && b.kind === "text") a.runs.forEach((r, i) => pairs.push([r.color, b.runs[i]?.color]));

    if (a.kind === "svg" && b.kind === "svg") {
      const seen = colorsIn(b.svg);
      colorsIn(a.svg).forEach((c, i) => pairs.push([c, seen[i]]));
    }

    const vars = varsOf(pairs);

    if (vars) a.vars = vars;

    if (a.kind !== "frame" || b.kind !== "frame") return;
    a.children.forEach((c, i) => zip(c, b.children[i]));
    a.pseudos.forEach((p, i) => {
      const vars = b.pseudos[i] && varsOf(boxPairs(p.style, b.pseudos[i].style));

      if (vars) p.vars = vars;
    });
  };

  zip(root, probed);
}

const pngOf = async (canvas: HTMLCanvasElement) => {
  const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));

  if (!png) throw new Error("the browser could not encode it as PNG");

  return png;
};

const sizeOf = (e: HTMLCanvasElement | HTMLVideoElement): [number, number] =>
  e instanceof HTMLVideoElement ? [e.videoWidth, e.videoHeight] : [e.width, e.height];

async function frameOf(e: HTMLCanvasElement | HTMLVideoElement) {
  const size = sizeOf(e);

  if (!size[0] || !size[1]) throw new Error("it has no pixels to copy");
  const copy = Object.assign(document.createElement("canvas"), { width: size[0], height: size[1] });
  const context = copy.getContext("2d", { willReadFrequently: true })!;

  await new Promise<void>((done) => {
    const timer = setTimeout(draw, 1000);
    const frame = raf(draw);

    function draw() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      context.drawImage(e, 0, 0);
      done();
    }
  });

  return { copy, data: context.getImageData(0, 0, size[0], size[1]).data };
}

async function pixelsOf(e: HTMLCanvasElement | HTMLVideoElement): Promise<Raster> {
  const { copy, data } = await frameOf(e);

  if (!data.some((v, i) => i % 4 === 3 && v > 0))
    throw new BlankCanvasError(
      "it read back blank, as a WebGL canvas does once it shows a frame without preserveDrawingBuffer",
    );

  return { blob: await pngOf(copy), size: sizeOf(e) };
}

async function stillOf(e: HTMLCanvasElement | HTMLVideoElement): Promise<Raster> {
  try {
    return await pixelsOf(e);
  } catch (err) {
    if (e instanceof HTMLVideoElement && e.poster) return imageOf(e.poster);

    if (err instanceof DOMException && err.name === "SecurityError")
      throw new Error("it is cross-origin and cannot be read back");

    throw err;
  }
}

const CLIP_SECONDS = 5;
const MAX_VIDEO_MB = 8;
const RECORDER_MIMES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];

const VIDEO_EXT_MIMES = new Map([
  [".mp4", "video/mp4"],
  [".webm", "video/webm"],
  [".mov", "video/quicktime"],
]);

const checkVideoSize = (bytes: number) => {
  if (bytes > MAX_VIDEO_MB * 2 ** 20)
    throw new Error(`it is ${Math.round(bytes / 2 ** 20)} MB, over the ${MAX_VIDEO_MB} MB a design bundles`);
};

async function recorded(stream: MediaStream) {
  try {
    const mimeType = RECORDER_MIMES.find((m) => MediaRecorder.isTypeSupported(m));

    if (!mimeType) throw new Error("the browser cannot record WebM video");
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };

    const stopped = new Promise<void>((done, fail) => {
      recorder.onstop = () => done();
      recorder.onerror = (e) => fail(e.error ?? new Error(e.message || "video recording failed"));
    });

    recorder.start();
    await new Promise((done) => setTimeout(done, CLIP_SECONDS * 1000));

    if (recorder.state !== "inactive") recorder.stop();
    await stopped;
    const blob = new Blob(chunks, { type: "video/webm" });

    if (!blob.size) throw new Error("the recording produced no frames");
    checkVideoSize(blob.size);

    return blob;
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

function backdropOf(e: Element | null) {
  const layers: string[] = [];

  for (let at = e; at; at = at.parentElement) {
    const bg = getComputedStyle(at).backgroundColor;
    const alpha = parseColor(bg)?.a ?? 1;

    if (alpha > 0) layers.push(bg);

    if (alpha < 1) continue;

    if (layers.length === 1) return bg;
    break;
  }

  if (!layers.length) return "rgb(255, 255, 255)";
  const pixel = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d")!;

  for (const color of ["white", ...layers.reverse()]) {
    pixel.fillStyle = color;
    pixel.fillRect(0, 0, 1, 1);
  }

  return `rgb(${[...pixel.getImageData(0, 0, 1, 1).data.subarray(0, 3)].join(", ")})`;
}

async function clipOf(c: HTMLCanvasElement, filter: string): Promise<Raster | undefined> {
  const before = (await frameOf(c)).data;
  await new Promise((done) => setTimeout(done, 250));
  let after = (await frameOf(c)).data;
  const unchanged = () => before.length === after.length && before.every((v, i) => v === after[i]);

  if (unchanged()) {
    after = (await frameOf(c)).data;

    if (unchanged()) return;
  }

  if (!filter && after.every((v, i) => i % 4 !== 3 || v === 255))
    return { blob: await recorded(c.captureStream(30)), size: sizeOf(c) };
  const flat = Object.assign(document.createElement("canvas"), { width: c.width, height: c.height });
  const context = flat.getContext("2d")!;
  const backdrop = backdropOf(c);
  let live = true;

  const draw = () => {
    if (!live) return;
    context.fillStyle = backdrop;
    context.filter = "none";
    context.fillRect(0, 0, c.width, c.height);
    context.filter = filter || "none";
    context.drawImage(c, 0, 0);
    raf(draw);
  };

  draw();

  try {
    return { blob: await recorded(flat.captureStream(30)), size: sizeOf(c) };
  } finally {
    live = false;
  }
}

function videoMimeOf(response: Response, url: string) {
  const header = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();

  if (header && /^video\/(mp4|webm|quicktime)$/.test(header)) return header;

  if (header && !/^(application|binary)\/octet-stream$/.test(header)) return;

  const ext = url
    .replace(/[?#].*$/, "")
    .match(/\.[a-z0-9]+$/i)?.[0]
    .toLowerCase();

  return ext ? VIDEO_EXT_MIMES.get(ext) : undefined;
}

async function videoOf(v: HTMLVideoElement): Promise<Raster | undefined> {
  const [vw, vh] = sizeOf(v);
  const size: [number, number] = vw && vh ? [vw, vh] : [Math.round(v.clientWidth), Math.round(v.clientHeight)];
  const response = /^https?:/.test(v.currentSrc) ? await fetch(v.currentSrc).catch(() => undefined) : undefined;
  const type = response?.ok ? videoMimeOf(response, v.currentSrc) : undefined;

  if (response && type) {
    checkVideoSize(Number(response.headers.get("content-length")));
    const raw = await response.blob();
    checkVideoSize(raw.size);

    return { blob: new Blob([raw], { type }), size };
  }

  if (v.paused) return;

  return { blob: await recorded(v.captureStream()), size };
}

async function decoded(src: string) {
  const img = new Image();

  if (/^https?:/.test(src) && new URL(src).origin !== location.origin) img.crossOrigin = "anonymous";
  img.src = src;
  await img.decode();

  return img;
}

async function imageOf(url: string): Promise<Raster> {
  const response = await fetch(url).catch(() => undefined);

  if (response && !response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response?.blob();
  const local = blob ? URL.createObjectURL(blob) : url;

  try {
    const fetched = await decoded(local).catch(() => undefined);
    const img = fetched ?? (await decoded(url));
    const size: [number, number] = [img.naturalWidth, img.naturalHeight];

    if (fetched && blob && /^image\/(png|jpeg)$/.test(blob.type)) return { blob, size };

    if (!size[0] || !size[1]) throw new Error("it has no intrinsic size to draw it at");
    const canvas = Object.assign(document.createElement("canvas"), { width: size[0], height: size[1] });
    canvas.getContext("2d")!.drawImage(img, 0, 0);

    return { blob: await pngOf(canvas), size };
  } finally {
    if (blob) URL.revokeObjectURL(local);
  }
}

async function tinted(raster: Raster, filter: string): Promise<Raster> {
  if (!filter) return raster;
  const [width, height] = raster.size;
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d")!;
  const image = await createImageBitmap(raster.blob);
  context.filter = filter;
  context.drawImage(image, 0, 0);

  return { blob: await pngOf(canvas), size: raster.size };
}

Object.assign(globalThis, {
  designCapture: capture(),
  designRead: read,
  designClip: (): Box => clip ?? [0, 0, document.documentElement.scrollWidth, document.documentElement.scrollHeight],
  designShot: () => fetchAfterShot(),
  designClips: () => {
    thawMotion();

    return fetchAssets(clips);
  },
  designResume: () => {
    fetchAfterShot();
    thawMotion();
    Reflect.deleteProperty(globalThis, "designFontProbes");
  },
});
