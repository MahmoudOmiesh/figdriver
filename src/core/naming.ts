import { SYNTHETIC_TAGS } from "./layout";
import { textOf, type El, type Run, type TextEl } from "./snapshot";

const SYNTHETIC_ROLES = new Map(Object.entries(SYNTHETIC_TAGS));

const TAG_ROLES = new Map(
  Object.entries({
    h1: "Heading",
    h2: "Heading",
    h3: "Heading",
    h4: "Heading",
    h5: "Heading",
    h6: "Heading",
    p: "Paragraph",
    a: "Link",
    button: "Button",
    nav: "Navigation",
    ul: "List",
    ol: "List",
    li: "Item",
    img: "Image",
    svg: "Icon",
    header: "Header",
    footer: "Footer",
    section: "Section",
    article: "Card",
    main: "Main",
  }),
);

export const titleCase = (s: string) =>
  s
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");

const SCALE =
  "(?:\\d[\\w.]*|px|full|auto|none|min|max|fit|screen(?:-\\w+)?|[sld]v[hw]|\\d?xs|sm|md|lg|\\d*xl|square|video|prose|initial|inherit)";

const PLACED = "(?:start|end|center|between|around|evenly|stretch|baseline|normal|auto)";

const COLOR =
  "(?:(?:\\w+-)*foreground|(?:[a-z]+-)+\\d+|primary|secondary|muted|accent|destructive|background|transparent|current|inherit|black|white)";

const UTILITY = new RegExp(
  `^-?(?:${[
    "(?:inline-)?(?:flex|grid|block)|inline|contents|hidden|static|fixed|absolute|relative|sticky|isolate|group|peer|(?:not-)?sr-only",
    "truncate|(?:subpixel-)?antialiased|uppercase|lowercase|capitalize|(?:not-)?italic|(?:no-)?underline|line-through|tabular-nums",
    "border|rounded|shadow|outline|ring|transition|transform|grow|shrink|grayscale|invert|visible|invisible",
    `(?:[pm][xytrblse]?|[wh]|size|(?:min|max)-[wh]|gap(?:-[xy])?|space-[xy]|inset(?:-[xy])?|top|right|bottom|left|start|end|z|order|basis)-${SCALE}`,
    `(?:flex|grow|shrink|columns|aspect|indent|line-clamp|scroll-[pm][xytrbl]?|text|border(?:-[xytrblse])?|stroke|opacity)-${SCALE}`,
    `(?:(?:col|row)(?:-(?:span|start|end))?|grid-(?:cols|rows)|auto-(?:cols|rows)|translate(?:-[xyz])?|scale(?:-[xyz])?|rotate|skew-[xy])-${SCALE}`,
    `(?:items|content|self|justify|place)(?:-(?:items|self|content))?-${PLACED}|align-(?:baseline|top|middle|bottom|text-top|text-bottom)`,
    "flex-(?:row|col|wrap|nowrap)(?:-reverse)?|grid-flow-\\w+|(?:float|clear)-(?:left|right|both|none|start|end)",
    "text-(?:left|center|right|justify|start|end|base|balance|pretty|wrap|nowrap|ellipsis|clip)|list-(?:none|disc|decimal|inside|outside)",
    `(?:text|border|divide|stroke|fill|from|via|to|caret|accent|decoration)-${COLOR}`,
    "border-(?:[xytrblse]|solid|dashed|dotted|input|border)|select-(?:none|all|text|auto)|caption-(?:top|bottom)",
    "(?:bg|font|leading|tracking|rounded|shadow|ring|outline|transition|duration|delay|ease|animate|cursor|pointer-events|overflow|overscroll|whitespace|object|origin|underline-offset|will-change|appearance|touch|break|backdrop|mix-blend|blur)-.+",
  ].join("|")})$`,
);

export const isUtility = (cls: string) => /[:[\]()/@!]/.test(cls) || (!cls.includes("__") && UTILITY.test(cls));

const bemOf = (el: El) => {
  const cls = el.cls.find((c) => c.includes("__"));

  return cls && titleCase(cls.split("__")[1].split("--")[0]);
};

const slotOf = (el: El) => (el.slot ? titleCase(el.slot) : undefined);

const ICON_SIZE = /^(?:\d*x[sl]|sm|md|lg|fw|\d+x?|icon)$/;

export function iconNameOf(el: El) {
  const named = el.cls.filter((c) => !isUtility(c));

  for (const library of [...named].sort((a, b) => a.length - b.length)) {
    const [name] = named
      .flatMap((c) => (c.startsWith(`${library}-`) ? [c.slice(library.length + 1).replace(/-icon$/, "")] : []))
      .filter((n) => !ICON_SIZE.test(n));

    if (name) return titleCase(name);
  }
}

export function nameOf(el: El): string {
  const synthetic = SYNTHETIC_ROLES.get(el.tag);

  if (synthetic) return synthetic;

  if (el.tag.startsWith("::")) return "Decoration";
  const named = bemOf(el) ?? slotOf(el) ?? (el.kind === "svg" ? iconNameOf(el) : undefined);

  if (named) return named;
  const cls = el.cls.find((c) => !c.includes("--") && !isUtility(c));

  if (cls) return titleCase(cls);

  return TAG_ROLES.get(el.tag) ?? (el.kind === "text" ? "Label" : "Frame");
}

const hostOf = (el: El, parent: El | undefined) => (el.tag === "#text" && parent ? parent : el);

export function textRoleName(el: TextEl, parent: El | undefined) {
  const host = hostOf(el, parent);

  return bemOf(host) ?? (/^h\d$/.test(host.tag) ? "Heading" : host.tag === "p" ? "Paragraph" : "Label");
}

export function textName(el: TextEl, parent: El | undefined, library: boolean) {
  const role = bemOf(hostOf(el, parent)) ?? slotOf(el) ?? textRoleName(el, parent);

  if (library) return role;
  const text = textOf(el).replace(/\n/g, " ");

  return text.length <= 32 ? text : role;
}

export function textRole(el: El, parent: El | undefined, r: Run) {
  const host = hostOf(el, parent);

  if (/^h\d$/.test(host.tag)) return "Heading";

  if (host.tag === "button" || host.cls.some((c) => c === "button" || c.startsWith("button--"))) return "Button";

  if (host.tag === "p" || host.tag === "li") return "Body";

  if (host.tag === "a") return "Link";

  if (r.upper) return r.letterSpacing > 0 ? "Eyebrow" : "Label";

  return "Text";
}

export function fnv1a(input: string) {
  let hash = 0x811c9dc5;

  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16);
}

export function assetSlug(url: string, taken: Set<string>): string {
  const hash = fnv1a(url).padStart(8, "0");
  let base: string;

  if (/^(data|blob):/i.test(url)) {
    base = `inline-${hash}`;
  } else {
    const pathname = url
      .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "")
      .replace(/[?#].*$/, "")
      .replace(/^\/(assets\/)?/, "")
      .replace(/\.\w+$/, "");

    const cleaned = pathname.replace(/[^\w]+/g, "-").replace(/^-+|-+$/g, "");
    base = !cleaned
      ? `asset-${hash}`
      : cleaned.length > 64
        ? `${cleaned.slice(0, 48).replace(/-+$/, "")}-${hash}`
        : cleaned;
  }

  let name = base;

  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;

  return name;
}
