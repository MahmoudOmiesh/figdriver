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

export function nameOf(el: El): string {
  const synthetic = SYNTHETIC_ROLES.get(el.tag);

  if (synthetic) return synthetic;

  if (el.tag.startsWith("::")) return "Decoration";
  const element = el.cls.find((c) => c.includes("__"));

  if (element) return titleCase(element.split("__")[1].split("--")[0]);
  const block = el.cls.find((c) => !c.includes("--"));

  if (block) return titleCase(block);

  return TAG_ROLES.get(el.tag) ?? (el.kind === "text" ? "Label" : "Frame");
}

const hostOf = (el: El, parent: El | undefined) => (el.tag === "#text" && parent ? parent : el);

/** Components name text layers by role so their properties read well; elsewhere a short text names itself. */
export function textName(el: TextEl, parent: El | undefined, library: boolean) {
  const host = hostOf(el, parent);

  const role = host.cls.some((c) => c.includes("__"))
    ? nameOf(host)
    : /^h\d$/.test(host.tag)
      ? "Heading"
      : host.tag === "p"
        ? "Paragraph"
        : "Label";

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

/** 32-bit FNV-1a hex hash. */
export function fnv1a(input: string) {
  let hash = 0x811c9dc5;

  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16);
}

/** Safe, bounded filename stem for a captured image URL, hashing inline data/blob URIs and overly long paths. */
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
