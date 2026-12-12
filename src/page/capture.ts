import { parseColor } from "../core/css";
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
}

const px = (v: string) => parseFloat(v) || 0;
const boxOf = (r: DOMRect): Box => [round(r.x + scrollX), round(r.y + scrollY), round(r.width), round(r.height)];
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
  assetName: (url: string) => string,
  fontProbes: FontProbes,
): Pseudo | undefined {
  if (cs.content === "none" || cs.content === "normal" || cs.display === "none") return;
  const m = cs.transform.match(/^matrix\(([^,]+), [^,]+, [^,]+, ([^,]+),/);

  if (m && (px(m[1]) === 0 || px(m[2]) === 0)) return;
  const zoom = zoomOf(hostEl);
  const [w, h] = [px(cs.width) * zoom, px(cs.height) * zoom];
  const style = styleOf(cs, w, h, assetName, zoom);
  const flow = cs.position === "static" || cs.position === "relative";
  const text = flow ? undefined : pseudoText(cs);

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
    bgImages: collectBgImages(style.bgImage, assetName),
    text: text ? runOf(text, cs, hostEl, fontProbes) : undefined,
  };
}

const isPicture = (e: Element) =>
  e instanceof HTMLImageElement || e instanceof HTMLCanvasElement || e instanceof HTMLVideoElement;

const isVisible = (e: Element, cs: CSSStyleDeclaration) =>
  cs.display !== "none" &&
  cs.visibility !== "hidden" &&
  px(cs.opacity) > 0 &&
  (e.getClientRects().length > 0 || cs.display === "contents" || cs.position === "absolute" || cs.position === "fixed");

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
  const texts = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);

  for (let t = texts.nextNode(); t; t = texts.nextNode()) {
    const parent = t.parentElement;

    if (!parent || !isVisible(parent, getComputedStyle(parent))) continue;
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

  let content: Box = [
    round(box[0] + left),
    round(box[1] + (box[3] - run.lineHeight) / 2),
    round(width),
    run.lineHeight,
  ];

  if (e instanceof HTMLTextAreaElement) {
    const mirror = document.createElement("div");
    Object.assign(mirror.style, {
      position: "absolute",
      visibility: "hidden",
      whiteSpace: "pre-wrap",
      width: `${width / zoom}px`,
      font: runCs.font,
      lineHeight: runCs.lineHeight,
      letterSpacing: runCs.letterSpacing,
    });
    mirror.textContent = shown;
    document.body.append(mirror);
    const height = mirror.getBoundingClientRect().height * zoom;
    mirror.remove();
    content = [
      round(box[0] + left),
      round(box[1] + (px(cs.paddingTop) + px(cs.borderTopWidth)) * zoom),
      round(width),
      round(height),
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

const settled = (e: HTMLElement, ready: string) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      e.removeEventListener(ready, done);
      e.removeEventListener("error", done);
      resolve();
    };

    const timer = setTimeout(done, 8000);
    e.addEventListener(ready, done, { once: true });
    e.addEventListener("error", done, { once: true });
  });

async function waitForPageMedia() {
  for (const img of document.images) img.loading = "eager";
  await Promise.all([
    ...[...document.images].flatMap((i) => (i.complete && i.naturalWidth ? [] : [settled(i, "load")])),
    ...[...document.querySelectorAll("video")].flatMap((v) =>
      v.autoplay && v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ? [settled(v, "loadeddata")] : [],
    ),
  ]);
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

const collectBgImages = (bgImage: string, assetName: (url: string) => string) =>
  [...bgImage.matchAll(BG_URL)].map((m) => assetName(m[1]));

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
let markRead = () => {};
const read = new Promise<void>((done) => (markRead = done));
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

async function capture(): Promise<Capture> {
  await waitForPageMedia();
  await holdAnimations();
  freezeMotion();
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

  const assetName = (url: string) => nameOf(url, url, { url, read: () => imageOf(url) });

  const pictureOf = (e: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement, selector: string) => {
    if (e instanceof HTMLImageElement) return { image: assetName(e.currentSrc) };
    const tag = e.tagName.toLowerCase();

    const image =
      e instanceof HTMLVideoElement && e.readyState < HTMLMediaElement.HAVE_CURRENT_DATA && e.poster
        ? assetName(e.poster)
        : nameOf(e, tag, {
            url: selector,
            read: () => stillOf(e),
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
            return await (e instanceof HTMLVideoElement ? videoOf(e) : clipOf(e));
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
    if (e.tagName === "BR") return;
    const cs = getComputedStyle(e);

    if (!isVisible(e, cs)) return;
    const zoom = zoomOf(e);
    const box = boxOf(e.getBoundingClientRect());
    const style = styleOf(cs, box[2], box[3], assetName, zoom);

    const base = {
      tag: e.tagName.toLowerCase(),
      cls: [...e.classList],
      box,
      style,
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
            read: () => imageOf("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)),
          });

          cutouts.set(vector, { ...base, kind: "image", image });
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
            bgImages: collectBgImages(style.bgImage, assetName),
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

    return { ...base, kind: "frame", children, pseudos, bgImages: collectBgImages(style.bgImage, assetName) };
  };

  const root = captureElement(document.body)!;
  recordNotes = false;
  recordVars(root, Object.keys(tokens), () => captureElement(document.body)!);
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
    viewport: [innerWidth, document.documentElement.scrollHeight] satisfies [number, number],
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

function backdropOf(e: Element) {
  for (let at: Element | null = e; at; at = at.parentElement) {
    const bg = getComputedStyle(at).backgroundColor;

    if (!transparent(bg)) return bg;
  }

  return "white";
}

async function clipOf(c: HTMLCanvasElement): Promise<Raster | undefined> {
  const before = (await frameOf(c)).data;
  await new Promise((done) => setTimeout(done, 250));
  const after = (await frameOf(c)).data;

  if (before.every((v, i) => v === after[i])) return;

  if (after.every((v, i) => i % 4 !== 3 || v === 255))
    return { blob: await recorded(c.captureStream(30)), size: sizeOf(c) };
  const flat = Object.assign(document.createElement("canvas"), { width: c.width, height: c.height });
  const context = flat.getContext("2d")!;
  const backdrop = backdropOf(c);
  let live = true;

  const draw = () => {
    if (!live) return;
    context.fillStyle = backdrop;
    context.fillRect(0, 0, c.width, c.height);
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

async function imageOf(url: string) {
  const response = await fetch(url).catch(() => undefined);

  if (response && !response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response?.blob();
  const local = blob ? URL.createObjectURL(blob) : url;

  try {
    const img = new Image();

    if (!blob && /^https?:/.test(url) && new URL(url).origin !== location.origin) img.crossOrigin = "anonymous";
    img.src = local;
    await img.decode();
    const size: [number, number] = [img.naturalWidth, img.naturalHeight];

    if (blob && /^image\/(png|jpeg)$/.test(blob.type)) return { blob, size };

    if (!size[0] || !size[1]) throw new Error("it has no intrinsic size to draw it at");
    const canvas = Object.assign(document.createElement("canvas"), { width: size[0], height: size[1] });
    canvas.getContext("2d")!.drawImage(img, 0, 0);

    return { blob: await pngOf(canvas), size };
  } finally {
    if (blob) URL.revokeObjectURL(local);
  }
}

Object.assign(globalThis, {
  designCapture: capture(),
  designRead: read,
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
