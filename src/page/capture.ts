// Serializes the rendered page it runs in. `bun figwright capture` bundles this file and evaluates it in the page.
import { splitTop } from "../core/css";
import type { Asset, Box, Capture, El, Pseudo, Run, Style, Vars } from "../core/snapshot";

const px = (v: string) => parseFloat(v) || 0;
const round = (v: number) => Math.round(v * 100) / 100;
const boxOf = (r: DOMRect): Box => [round(r.x + scrollX), round(r.y + scrollY), round(r.width), round(r.height)];
const transparent = (c: string) => c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);
const BLOCK = /^(block|flex|grid|table|list-item|flow-root)$/;
const PHRASING = /^(EM|STRONG|SPAN|B|I|SMALL|MARK|SUB|SUP|CODE|U|S)$/;

/** Color and style of the first side that draws, since a one-sided border leaves the others at currentColor. */
function borderPaint(cs: CSSStyleDeclaration) {
  const side = (["Top", "Right", "Bottom", "Left"] as const).find((s) => px(cs[`border${s}Width`]) > 0) ?? "Top";

  return { borderColor: cs[`border${side}Color`], borderStyle: cs[`border${side}Style`] };
}

function styleOf(cs: CSSStyleDeclaration, w: number, h: number): Style {
  const corner = (v: string) => {
    const [x, y = x] = v.split(" ");

    return x.endsWith("%") ? Math.min(w * px(x), h * px(y)) / 100 : px(x);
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
    gap: [px(cs.rowGap), px(cs.columnGap)],
    pad: [px(cs.paddingTop), px(cs.paddingRight), px(cs.paddingBottom), px(cs.paddingLeft)],
    margin: [px(cs.marginTop), px(cs.marginRight), px(cs.marginBottom), px(cs.marginLeft)],
    maxWidth: cs.maxWidth,
    gridCols: cs.gridTemplateColumns,
    gridRows: cs.gridTemplateRows,
    textAlign: cs.textAlign,
    bg: cs.backgroundColor,
    bgImage: cs.backgroundImage,
    bgSize: cs.backgroundSize,
    bgPos: cs.backgroundPosition,
    radius: [
      corner(cs.borderTopLeftRadius),
      corner(cs.borderTopRightRadius),
      corner(cs.borderBottomRightRadius),
      corner(cs.borderBottomLeftRadius),
    ],
    border: [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)],
    ...borderPaint(cs),
    shadow: cs.boxShadow,
    opacity: px(cs.opacity),
    overflow: cs.overflow,
    transform: cs.transform,
    backdrop: cs.backdropFilter,
    objectFit: cs.objectFit,
  };
}

const paints = (s: Style) =>
  !transparent(s.bg) ||
  s.bgImage !== "none" ||
  s.border.some((b) => b > 0) ||
  s.shadow !== "none" ||
  s.backdrop !== "none";

function runOf(text: string, cs: CSSStyleDeclaration): Run {
  const size = px(cs.fontSize);

  return {
    text,
    size,
    weight: px(cs.fontWeight),
    lineHeight: px(cs.lineHeight) || round(size * 1.2),
    letterSpacing: px(cs.letterSpacing),
    color: cs.color,
    upper: cs.textTransform === "uppercase",
    underline: cs.textDecorationLine.includes("underline"),
    italic: cs.fontStyle === "italic",
  };
}

function pseudoOf(e: Element, which: Pseudo["which"], box: Box, host: Style): Pseudo | undefined {
  const cs = getComputedStyle(e, `::${which}`);

  if (cs.content === "none" || cs.content === "normal" || cs.display === "none") return;
  const m = cs.transform.match(/^matrix\(([^,]+), [^,]+, [^,]+, ([^,]+),/);

  if (m && (px(m[1]) === 0 || px(m[2]) === 0)) return;
  const [w, h] = [px(cs.width), px(cs.height)];
  const style = styleOf(cs, w, h);

  if (!paints(style) || !w || !h) return;
  const flow = cs.position === "static" || cs.position === "relative";
  const [x, y, bw, bh] = box;
  const [pt, pr, pb, pl] = host.pad.map((p, i) => p + host.border[i]);
  const row = !host.display.includes("flex") || !host.flexDirection.startsWith("column");
  const centered = host.align === "center";
  let at: [number, number];

  if (!flow) at = [x + host.border[3] + px(cs.left), y + host.border[0] + px(cs.top)];
  else if (which === "before") at = [x + pl, centered && row ? y + pt + (bh - pt - pb - h) / 2 : y + pt];
  else at = row ? [x + bw - pr - w, centered ? y + pt + (bh - pt - pb - h) / 2 : y + pt] : [x + pl, y + bh - pb - h];

  return { which, flow, style, box: [round(at[0]), round(at[1]), w, h] };
}

async function capture(): Promise<Capture> {
  for (const img of document.images) img.loading = "eager";
  await Promise.all(
    [...document.images].map((i) =>
      i.complete && i.naturalWidth
        ? null
        : new Promise((r) => {
            i.onload = i.onerror = r;
            setTimeout(r, 8000);
          }),
    ),
  );
  await document.fonts.ready;
  scrollTo(0, 0);

  const tokens: Record<string, string> = {};

  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;

    try {
      rules = sheet.cssRules;
    } catch {
      continue; // Cross-origin sheets, such as web font CSS, refuse reads and hold no tokens of the page's own.
    }

    for (const rule of rules) {
      if (!(rule instanceof CSSStyleRule) || !rule.selectorText.startsWith(":root")) continue;

      for (const p of rule.style)
        if (p.startsWith("--") && !p.startsWith("--tw")) tokens[p.slice(2)] = rule.style.getPropertyValue(p).trim();
    }
  }

  const assetUrls = new Map<string, string>();

  const assetName = (url: string) => {
    const known = [...assetUrls].find(([, u]) => u === url);

    if (known) return known[0];
    const path = new URL(url, location.href).pathname.replace(/^\/(assets\/)?/, "").replace(/\.\w+$/, "");
    let name = path.replace(/[^\w]+/g, "-");

    while (assetUrls.has(name)) name += "-";
    assetUrls.set(name, url);

    return name;
  };

  const visible = (e: Element, cs: CSSStyleDeclaration) =>
    cs.display !== "none" &&
    cs.visibility !== "hidden" &&
    px(cs.opacity) > 0 &&
    (e.getClientRects().length > 0 || cs.position === "absolute" || cs.position === "fixed");

  /**
   * Text that paints nothing itself: plain text, <br>, and unpainted inline or phrasing elements around them.
   * A flex or grid container only qualifies with bare text, because its element children are layout items.
   */
  const isTextLeaf = (e: Element): boolean => {
    const layout = /flex|grid/.test(getComputedStyle(e).display);

    return [...e.childNodes].every((c) => {
      if (c.nodeType === Node.TEXT_NODE) return true;

      if (!(c instanceof HTMLElement) || c instanceof HTMLImageElement) return false;

      if (c.tagName === "BR") return true;
      const cs = getComputedStyle(c);

      if (layout || !(cs.display === "inline" || PHRASING.test(c.tagName))) return false;

      return !paints(styleOf(cs, 0, 0)) && cs.paddingLeft === "0px" && cs.paddingTop === "0px" && isTextLeaf(c);
    });
  };

  const runsOf = (e: Element): Run[] => {
    const out: Run[] = [];

    const push = (r: Run) => {
      const prev = out[out.length - 1];
      let text = r.text;

      if (!prev || /\s$/.test(prev.text)) text = text.replace(/^ +/, "");

      if (text === "\n" && prev) prev.text = prev.text.replace(/ +$/, "");

      if (text) out.push({ ...r, text });
    };

    const walk = (n: Node) => {
      if (n.nodeType === Node.TEXT_NODE) {
        const text = (n.textContent ?? "").replace(/\s+/g, " ");

        if (text) push(runOf(text, getComputedStyle(n.parentElement!)));
      } else if (n instanceof HTMLElement) {
        const block = n.tagName === "BR" || BLOCK.test(getComputedStyle(n).display);

        if (block && out.length) push({ ...out[out.length - 1], text: "\n" });

        if (n.tagName !== "BR") n.childNodes.forEach(walk);
      }
    };

    e.childNodes.forEach(walk);
    const last = out[out.length - 1];
    last.text = last.text.replace(/\s+$/, "");

    return out.filter((r) => r.text);
  };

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
    shadow: "none",
    backdrop: "none",
    transform: "none",
    opacity: 1,
  });

  const textChild = (t: Text, parent: Style, cs: CSSStyleDeclaration): El => {
    const range = document.createRange();
    range.selectNodeContents(t);

    return {
      kind: "text",
      tag: "#text",
      cls: [],
      box: boxOf(range.getBoundingClientRect()),
      content: boxOf(range.getBoundingClientRect()),
      style: inlineStyle(parent),
      runs: [runOf((t.textContent ?? "").trim().replace(/\s+/g, " "), cs)],
    };
  };

  /** A text field paints its value or placeholder without DOM text, so the shown string becomes a text child on the field's centerline. */
  const fieldText = (
    e: HTMLInputElement | HTMLTextAreaElement,
    box: Box,
    style: Style,
    cs: CSSStyleDeclaration,
  ): El[] => {
    const shown = e.value ? (e.type === "password" ? "•".repeat(e.value.length) : e.value) : e.placeholder;

    if (!shown) return [];
    const runCs = e.value ? cs : getComputedStyle(e, "::placeholder");
    const run = runOf(shown, runCs);
    const left = px(cs.paddingLeft) + px(cs.borderLeftWidth);
    const right = px(cs.paddingRight) + px(cs.borderRightWidth);
    const width = box[2] - left - right;

    let content: Box = [
      round(box[0] + left),
      round(box[1] + (box[3] - run.lineHeight) / 2),
      round(width),
      run.lineHeight,
    ];

    if (e instanceof HTMLTextAreaElement) {
      // A textarea wraps from its top padding, so measure the wrapped height in a hidden copy at the same width and font.
      const mirror = document.createElement("div");
      Object.assign(mirror.style, {
        position: "absolute",
        visibility: "hidden",
        whiteSpace: "pre-wrap",
        width: `${width}px`,
        font: runCs.font,
        lineHeight: runCs.lineHeight,
        letterSpacing: runCs.letterSpacing,
      });
      mirror.textContent = shown;
      document.body.append(mirror);
      const height = mirror.getBoundingClientRect().height;
      mirror.remove();
      content = [
        round(box[0] + left),
        round(box[1] + px(cs.paddingTop) + px(cs.borderTopWidth)),
        round(width),
        round(height),
      ];
    }

    return [{ kind: "text", tag: "#text", cls: [], box: content, content, style: inlineStyle(style), runs: [run] }];
  };

  const el = (e: Element): El | undefined => {
    const cs = getComputedStyle(e);

    if (!visible(e, cs)) return;
    const box = boxOf(e.getBoundingClientRect());
    const style = styleOf(cs, box[2], box[3]);

    const base = {
      tag: e.tagName.toLowerCase(),
      cls: [...e.classList],
      box,
      style,
      label: e.getAttribute("aria-label") ?? e.getAttribute("alt") ?? undefined,
    };

    if (e instanceof HTMLImageElement) return { ...base, kind: "image", image: assetName(e.currentSrc) };

    if (e instanceof SVGSVGElement) {
      // SAFETY: a node's clone is an element of the node's own class.
      const clone = e.cloneNode(true) as SVGSVGElement;
      clone.setAttribute("width", String(box[2]));
      clone.setAttribute("height", String(box[3]));
      const sources = e.querySelectorAll("*");
      clone.querySelectorAll("*").forEach((c, i) => {
        const ccs = getComputedStyle(sources[i]);

        for (const a of ["stroke", "fill"] as const) {
          if (c.getAttribute(a) === "currentColor" || c.getAttribute(a) == null) c.setAttribute(a, ccs[a]);
        }
      });

      return { ...base, kind: "svg", svg: clone.outerHTML.replace(/currentColor/g, cs.color) };
    }

    if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) {
      return { ...base, kind: "frame", children: fieldText(e, box, style, cs), pseudos: [], bgImages: [] };
    }

    const pseudos = (["before", "after"] as const).flatMap((w) => pseudoOf(e, w, box, style) ?? []);

    if (
      !paints(style) &&
      !pseudos.length &&
      style.pad.every((p) => p === 0) &&
      e.textContent?.trim() &&
      isTextLeaf(e)
    ) {
      const range = document.createRange();
      range.selectNodeContents(e);

      return { ...base, kind: "text", runs: runsOf(e), content: boxOf(range.getBoundingClientRect()) };
    }

    const children: El[] = [];

    for (const c of e.childNodes) {
      if (c instanceof Element) {
        const k = el(c);

        if (k) children.push(k);
      } else if (c instanceof Text && c.textContent?.trim()) children.push(textChild(c, style, cs));
    }

    const bgImages = [...style.bgImage.matchAll(/url\("?([^")]+)"?\)/g)].map((m) => assetName(m[1]));

    return { ...base, kind: "frame", children, pseudos, bgImages };
  };

  const root = el(document.body)!;
  recordVars(root, Object.keys(tokens), () => el(document.body)!);
  const assets: Record<string, Asset> = {};
  const bytes: Record<string, string> = {};
  const skipped: { url: string; reason: string }[] = [];

  for (const [name, url] of assetUrls) {
    try {
      const { blob, size } = await imageOf(url);
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = "";

      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      bytes[name] = btoa(s);
      assets[name] = { url, mime: blob.type, size };
    } catch (e) {
      skipped.push({ url, reason: e instanceof Error ? e.message : String(e) });
    }
  }

  const snapshot = {
    url: location.href,
    viewport: [innerWidth, document.documentElement.scrollHeight] satisfies [number, number],
    tokens,
    root: withoutImages(root, (name) => !assets[name]),
    assets,
  };

  return { snapshot, bytes, skipped };
}

/**
 * Records which token each element's colors came from, where several opaque tokens share a value: gives each such token a unique color
 * on the root, walks the page again, reads the colors back, and restores them.
 */
function recordVars(root: El, names: string[], walk: () => El) {
  const probe = document.body.appendChild(document.createElement("i"));
  const rootStyle = getComputedStyle(document.documentElement);
  const byValue = new Map<string, string[]>();

  for (const name of names) {
    const value = rootStyle.getPropertyValue(`--${name}`).trim();
    probe.style.color = "";
    probe.style.color = /^(inherit|initial|unset|revert|revert-layer|currentcolor)$/i.test(value) ? "" : value;
    const color = getComputedStyle(probe).color;

    if (probe.style.color && !/rgba|\//.test(color)) byValue.set(color, [...(byValue.get(color) ?? []), name]);
  }

  probe.remove();
  const shared = [...byValue.values()].filter((n) => n.length > 1).flat();

  if (!shared.length) return;

  const sentinel = (i: number) => `rgb(${1 + (i >> 8)}, ${i & 255}, 253)`;
  const tokenOf = new Map(shared.map((n, i) => [sentinel(i), n]));
  const style = document.documentElement.style;
  const saved = shared.map((n) => [style.getPropertyValue(`--${n}`), style.getPropertyPriority(`--${n}`)] as const);

  // Without transitions, so the probe colors apply at once and the real ones come back without animating from them.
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

  /** A color that a token set in `probed` and another token of the same value set elsewhere in the element is left out. */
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

  const colorsIn = (svg: string) => svg.match(/rgba?\([^)]*\)/g) ?? [];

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

/**
 * An image's bytes as PNG or JPEG, with its natural size. Other formats are drawn to a canvas and read back as PNG, and a fetch the
 * page's origin refuses falls back to the image the page already loaded.
 */
async function imageOf(url: string) {
  const response = await fetch(url).catch(() => undefined);

  if (response && !response.ok) throw new Error(`HTTP ${response.status}`);
  const blob = await response?.blob();
  const local = blob ? URL.createObjectURL(blob) : url;

  try {
    const img = new Image();
    img.src = local;
    await img.decode();
    const size: [number, number] = [img.naturalWidth, img.naturalHeight];

    if (blob && /^image\/(png|jpeg)$/.test(blob.type)) return { blob, size };

    if (!size[0] || !size[1]) throw new Error("it has no intrinsic size to draw it at");
    const canvas = Object.assign(document.createElement("canvas"), { width: size[0], height: size[1] });
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));

    if (!png) throw new Error("the browser could not encode it as PNG");

    return { blob: png, size };
  } finally {
    if (blob) URL.revokeObjectURL(local);
  }
}

/** The tree without the images that could not be read: an image element becomes an empty frame, and a background drops that layer. */
function withoutImages(e: El, missing: (name: string) => boolean): El {
  if (e.kind === "image") {
    if (!missing(e.image)) return e;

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

  const pick = (list: string, fallback: string) =>
    splitTop(list)
      .filter((_, i) => keep[i] ?? true)
      .join(", ") || fallback;

  const style = {
    ...e.style,
    bgImage: pick(e.style.bgImage, "none"),
    bgSize: pick(e.style.bgSize, "auto"),
    bgPos: pick(e.style.bgPos, "0% 0%"),
  };

  return { ...e, children, style, bgImages: e.bgImages.filter((n) => !missing(n)) };
}

Object.assign(globalThis, { designCapture: capture() });
