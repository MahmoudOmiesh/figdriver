// A captured page as an indented tree of tags and classes: what a spec's `match` rules and `icons` keys are written against.
import { iconKey, isSimpleIcon } from "../src/core/foundations";
import { selectorOf, textOf, walk, type El, type Snapshot, type SvgEl } from "../src/core/snapshot";

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

/**
 * Siblings with the same signature print once. The copy is left out of a text's signature, but not its tag and classes, so cards that
 * differ only in copy collapse and a heading never folds into the paragraph after it. Icons are kept in, so every icon prints.
 */
const signature = (el: El): string =>
  el.kind === "frame"
    ? `${selectorOf(el)}(${el.children.map(signature).join(",")})`
    : el.kind === "text"
      ? `text:${selectorOf(el)}`
      : el.kind === "svg"
        ? iconKey(el)
        : selectorOf(el);

/** What a spec's `icons` keys match: a fragment of an icon's normalized markup, its first path where it has one. */
const iconFragment = (el: SvgEl) => clip(iconKey(el).match(/ d="([^"]*)"/)?.[1] ?? iconKey(el), 28);

function detail(el: El) {
  if (el.kind === "text")
    return `"${clip(textOf(el).replace(/\n/g, " "), 48)}"  ${el.runs[0].size}px/${el.runs[0].weight}`;

  if (el.kind === "image") return `image=${el.image}`;

  if (el.kind === "svg")
    return isSimpleIcon(el) ? `icon=${JSON.stringify(iconFragment(el))}` : "vector, imported in its own colors";

  return "";
}

const descendants = (el: El): number =>
  el.kind === "frame" ? el.children.reduce((n, c) => n + 1 + descendants(c), 0) : 0;

export function outline(snapshot: Snapshot, maxDepth = Infinity) {
  const lines: string[] = [];

  const visit = (el: El, depth: number) => {
    const pad = "  ".repeat(depth);
    lines.push(
      `${pad}${el.kind === "text" && el.tag === "#text" ? "" : `${selectorOf(el)}  `}${Math.round(el.box[2])}×${Math.round(el.box[3])}  ${detail(el)}`.trimEnd(),
    );

    if (el.kind !== "frame" || !el.children.length) return;

    if (depth >= maxDepth) {
      lines.push(`${pad}  … ${descendants(el)} more inside`);

      return;
    }

    for (let i = 0; i < el.children.length;) {
      let same = 1;

      while (i + same < el.children.length && signature(el.children[i + same]) === signature(el.children[i])) same++;
      visit(el.children[i], depth + 1);

      if (same > 1) lines.push(`${pad}  × ${same - 1} more like it`);
      i += same;
    }
  };

  visit(snapshot.root, 0);
  const tokens = Object.entries(snapshot.tokens).map(([name, value]) => `  --${name}: ${value}`);
  // Every distinct icon, however deep, so a spec's `icons` can be written without a deeper outline.
  const icons = new Map<string, { fragment: string; count: number }>();
  walk(snapshot.root, (el) => {
    if (el.kind !== "svg" || !isSimpleIcon(el)) return;
    const seen = icons.get(iconKey(el)) ?? { fragment: iconFragment(el), count: 0 };
    seen.count++;
    icons.set(iconKey(el), seen);
  });

  return [
    `${snapshot.url}  ${snapshot.viewport.join("×")}`,
    "",
    ...lines,
    "",
    `tokens (${tokens.length})`,
    ...tokens,
    ...(icons.size
      ? [
          "",
          `icons (${icons.size})`,
          ...[...icons.values()].map(({ fragment, count }) => `  icon=${JSON.stringify(fragment)}  × ${count}`),
        ]
      : []),
  ].join("\n");
}
