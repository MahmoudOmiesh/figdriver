import { assetSlug, titleCase } from "../core/naming";
import {
  BLOCK_LEVEL,
  round,
  selectorOf,
  truncateList,
  withoutImages,
  type Asset,
  type Box,
  type Capture,
  type El,
  type Pseudo,
  type Run,
  type Style,
  type Vars,
} from "../core/snapshot";

const px = (v: string) => parseFloat(v) || 0;
const boxOf = (r: DOMRect): Box => [round(r.x + scrollX), round(r.y + scrollY), round(r.width), round(r.height)];
const transparent = (c: string) => c === "transparent" || /rgba\(.*,\s*0\)$/.test(c);
const PHRASING = /^(EM|STRONG|SPAN|B|I|SMALL|MARK|SUB|SUP|CODE|U|S)$/;
const BG_URL = /url\("?([^")]+)"?\)/g;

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
    filter: cs.filter === "none" ? undefined : cs.filter,
    mixBlendMode: cs.mixBlendMode === "normal" ? undefined : cs.mixBlendMode,
  };
}

const paints = (s: Style) =>
  !transparent(s.bg) ||
  s.bgImage !== "none" ||
  s.border.some((b) => b > 0) ||
  s.shadow !== "none" ||
  s.backdrop !== "none";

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
  filter: undefined,
  mixBlendMode: undefined,
});

/** `at` is the element the text sits in, for the link around it. */
function runOf(text: string, cs: CSSStyleDeclaration, at?: Element | null): Run {
  const size = px(cs.fontSize);
  const link = at?.closest("a[href]");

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
    fontFamily:
      cs.fontFamily
        .split(",")[0]
        .trim()
        .replace(/^["']|["']$/g, "") || undefined,
    strike: cs.textDecorationLine.includes("line-through") || undefined,
    href: link instanceof HTMLAnchorElement && link.href ? link.href : undefined,
  };
}

function hasPseudoText(cs: CSSStyleDeclaration) {
  if (cs.display === "none") return false;
  const raw = cs.content.trim();

  if (raw.length < 2) return false;
  const quote = raw[0];

  if ((quote !== '"' && quote !== "'") || raw[raw.length - 1] !== quote) return false;

  return raw.slice(1, -1).replace(/\\(.)/g, "$1").trim().length > 0;
}

function pseudoOf(cs: CSSStyleDeclaration, which: Pseudo["which"], box: Box, host: Style): Pseudo | undefined {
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

const isVisible = (e: Element, cs: CSSStyleDeclaration) =>
  cs.display !== "none" &&
  cs.visibility !== "hidden" &&
  px(cs.opacity) > 0 &&
  (e.getClientRects().length > 0 || cs.position === "absolute" || cs.position === "fixed");

/**
 * Text that paints nothing itself: plain text, <br>, and unpainted inline or phrasing elements around them.
 * A flex or grid container only qualifies with bare text, because its element children are layout items.
 */
function isTextLeaf(e: Element): boolean {
  const layout = /flex|grid/.test(getComputedStyle(e).display);

  return [...e.childNodes].every((c) => {
    if (c.nodeType === Node.TEXT_NODE) return true;

    if (!(c instanceof HTMLElement) || c instanceof HTMLImageElement) return false;

    if (c.tagName === "BR") return true;
    const cs = getComputedStyle(c);

    if (!isVisible(c, cs)) return true;

    if (layout || !(cs.display === "inline" || PHRASING.test(c.tagName))) return false;

    return !paints(styleOf(cs, 0, 0)) && cs.paddingLeft === "0px" && cs.paddingTop === "0px" && isTextLeaf(c);
  });
}

function runsOf(e: Element): Run[] {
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

      if (text) push(runOf(text, getComputedStyle(n.parentElement!), n.parentElement));
    } else if (n instanceof HTMLElement) {
      const cs = getComputedStyle(n);

      if (n.tagName !== "BR" && !isVisible(n, cs)) return;
      const block = n.tagName === "BR" || BLOCK_LEVEL.test(cs.display);

      if (block && out.length) push({ ...out[out.length - 1], text: "\n" });

      if (n.tagName !== "BR") n.childNodes.forEach(walk);
    }
  };

  e.childNodes.forEach(walk);

  if (!out.length) return [];
  const last = out[out.length - 1];
  last.text = last.text.replace(/\s+$/, "");

  return out.filter((r) => r.text);
}

function textChild(t: Text, parent: Style, cs: CSSStyleDeclaration): El {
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
    runs: [runOf((t.textContent ?? "").trim().replace(/\s+/g, " "), cs, t.parentElement)],
  };
}

function measureFieldText(
  e: HTMLInputElement | HTMLTextAreaElement,
  box: Box,
  style: Style,
  cs: CSSStyleDeclaration,
): El[] {
  const shown = e.value ? (e.type === "password" ? "•".repeat(e.value.length) : e.value) : e.placeholder;

  if (!shown) return [];
  const runCs = e.value ? cs : getComputedStyle(e, "::placeholder");
  const run = runOf(shown, runCs, e);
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
}

function serializeSvg(e: SVGSVGElement, box: Box, cs: CSSStyleDeclaration) {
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

  return clone.outerHTML.replace(/currentColor/g, cs.color);
}

async function waitForPageMedia() {
  for (const img of document.images) img.loading = "eager";
  await Promise.all(
    [...document.images].map((i) =>
      i.complete && i.naturalWidth
        ? null
        : new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(timer);
              i.removeEventListener("load", done);
              i.removeEventListener("error", done);
              resolve();
            };

            const timer = setTimeout(done, 8000);
            i.addEventListener("load", done, { once: true });
            i.addEventListener("error", done, { once: true });
          }),
    ),
  );
  await document.fonts.ready;
  scrollTo(0, 0);
}

function collectRootTokens() {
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

  return tokens;
}

const THEME_SELECTOR = /^(?::root|html|body)?(?:\[data-theme=["']?([\w-]+)["']?\]|\.(dark))$/;

/**
 * Token overrides by color mode: `[data-theme="x"]` and `.dark` rules, and `:root` rules inside `prefers-color-scheme: dark`. The page's
 * `:root` tokens are the light mode, so a `light` theme adds nothing.
 */
function collectThemes() {
  const themes: Record<string, Record<string, string>> = {};

  const add = (theme: string, style: CSSStyleDeclaration) => {
    if (/^light$/i.test(theme)) return;
    const mode = (themes[titleCase(theme)] ??= {});

    for (const p of style)
      if (p.startsWith("--") && !p.startsWith("--tw")) mode[p.slice(2)] = style.getPropertyValue(p).trim();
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

  for (const sheet of document.styleSheets) {
    try {
      visit(sheet.cssRules, false);
    } catch {
      continue; // Cross-origin sheets refuse reads, as in collectRootTokens.
    }
  }

  return themes;
}

const collectBgImages = (bgImage: string, assetName: (url: string) => string) =>
  [...bgImage.matchAll(BG_URL)].map((m) => assetName(m[1]));

async function fetchAssets(assetUrls: Map<string, string>) {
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

  return { assets, bytes, skipped };
}

async function capture(): Promise<Capture> {
  await waitForPageMedia();
  const tokens = collectRootTokens();
  const themes = collectThemes();
  const assetUrls = new Map<string, string>();
  const urlToAsset = new Map<string, string>();
  const takenAssetNames = new Set<string>();

  const assetName = (url: string) => {
    const known = urlToAsset.get(url);

    if (known !== undefined) return known;
    const name = assetSlug(url, takenAssetNames);
    takenAssetNames.add(name);
    assetUrls.set(name, url);
    urlToAsset.set(url, name);

    return name;
  };

  const pseudoTextHosts = new Set<string>();
  let recordNotes = true;

  const captureElement = (e: Element): El | undefined => {
    if (e.tagName === "BR") return;
    const cs = getComputedStyle(e);

    if (!isVisible(e, cs)) return;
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

    if (e instanceof SVGSVGElement) return { ...base, kind: "svg", svg: serializeSvg(e, box, cs) };

    if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) {
      return { ...base, kind: "frame", children: measureFieldText(e, box, style, cs), pseudos: [], bgImages: [] };
    }

    const pseudoStyles = (["before", "after"] as const).map((w) => [w, getComputedStyle(e, `::${w}`)] as const);

    if (recordNotes) {
      for (const [w, pcs] of pseudoStyles) {
        if (hasPseudoText(pcs)) pseudoTextHosts.add(`${selectorOf(base)}::${w}`);
      }
    }

    const pseudos = pseudoStyles.flatMap(([w, pcs]) => pseudoOf(pcs, w, box, style) ?? []);

    if (e.textContent?.trim() && isTextLeaf(e)) {
      const bare = !paints(style) && !pseudos.length && style.pad.every((p) => p === 0);

      const hasMixedInlineText = [...e.childNodes].some(
        (c) =>
          (c.nodeType === Node.TEXT_NODE && c.textContent?.trim()) || (c instanceof HTMLElement && c.tagName === "BR"),
      );

      if (bare || hasMixedInlineText) {
        const runs = runsOf(e);

        if (runs.length) {
          const range = document.createRange();
          range.selectNodeContents(e);
          const content = boxOf(range.getBoundingClientRect());

          if (bare) return { ...base, kind: "text", runs, content };

          // Keep text + <br>/phrasing as one text child inside painted or padded containers so grids and flex boxes never collide on split text nodes.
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

    for (const c of e.childNodes) {
      if (c instanceof Element) {
        const k = captureElement(c);

        if (k) children.push(k);
      } else if (c instanceof Text && c.textContent?.trim()) children.push(textChild(c, style, cs));
    }

    return { ...base, kind: "frame", children, pseudos, bgImages: collectBgImages(style.bgImage, assetName) };
  };

  const root = captureElement(document.body)!;
  recordNotes = false;
  recordVars(root, Object.keys(tokens), () => captureElement(document.body)!);
  const { assets, bytes, skipped } = await fetchAssets(assetUrls);

  const snapshot = {
    url: location.href,
    viewport: [innerWidth, document.documentElement.scrollHeight] satisfies [number, number],
    tokens,
    root: withoutImages(root, (name) => !assets[name]),
    assets,
    themes: Object.keys(themes).length ? themes : undefined,
  };

  const notes = pseudoTextHosts.size
    ? [
        `Pseudo-element text content is dropped (put the text in a real element instead): ${truncateList([...pseudoTextHosts], 8)}`,
      ]
    : [];

  return { snapshot, bytes, skipped, notes };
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

Object.assign(globalThis, { designCapture: capture() });
