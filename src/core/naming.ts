// Layer and text-style role names, read from an element's BEM classes and tag. Pure: no Figma calls.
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

/** A layer name: the BEM element, else the block, else the tag's role. */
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

/** Bare text takes its role from the element that holds it. */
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

/** The text-style group a run belongs to, such as "Heading" or "Button". */
export function textRole(el: El, parent: El | undefined, r: Run) {
  const host = hostOf(el, parent);

  if (/^h\d$/.test(host.tag)) return "Heading";

  if (host.tag === "button" || host.cls.some((c) => c === "button" || c.startsWith("button--"))) return "Button";

  if (host.tag === "p" || host.tag === "li") return "Body";

  if (host.tag === "a") return "Link";

  if (r.upper) return r.letterSpacing > 0 ? "Eyebrow" : "Label";

  return "Text";
}
