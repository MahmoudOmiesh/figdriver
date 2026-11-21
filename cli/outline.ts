// A captured page as an indented tree of tags and classes: what a spec's `match` rules and `icons` keys are written against.
import { iconKey } from "../src/foundations";
import { selectorOf, textOf, type El, type Snapshot } from "../src/snapshot";

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

/** Siblings with the same shape print once. Text is left out of the shape, so cards that differ only in copy collapse. Icons are kept in, so every icon prints. */
const shape = (el: El): string =>
  el.kind === "frame" ? `${selectorOf(el)}(${el.children.map(shape).join(",")})` : el.kind === "text" ? "text" : el.kind === "svg" ? iconKey(el) : selectorOf(el);

function detail(el: El) {
  if (el.kind === "text") return `"${clip(textOf(el).replace(/\n/g, " "), 48)}"  ${el.runs[0].size}px/${el.runs[0].weight}`;
  if (el.kind === "image") return `image=${el.image}`;
  if (el.kind === "svg") return `icon=${JSON.stringify(clip(iconKey(el).match(/ d="([^"]*)"/)?.[1] ?? iconKey(el), 28))}`;
  return "";
}

const descendants = (el: El): number => (el.kind === "frame" ? el.children.reduce((n, c) => n + 1 + descendants(c), 0) : 0);

export function outline(snapshot: Snapshot, maxDepth = Infinity) {
  const lines: string[] = [];
  const visit = (el: El, depth: number) => {
    const pad = "  ".repeat(depth);
    lines.push(`${pad}${el.kind === "text" && el.tag === "#text" ? "" : `${selectorOf(el)}  `}${Math.round(el.box[2])}×${Math.round(el.box[3])}  ${detail(el)}`.trimEnd());
    if (el.kind !== "frame" || !el.children.length) return;
    if (depth >= maxDepth) {
      lines.push(`${pad}  … ${descendants(el)} more inside`);
      return;
    }
    for (let i = 0; i < el.children.length; ) {
      let same = 1;
      while (i + same < el.children.length && shape(el.children[i + same]) === shape(el.children[i])) same++;
      visit(el.children[i], depth + 1);
      if (same > 1) lines.push(`${pad}  × ${same - 1} more like it`);
      i += same;
    }
  };
  visit(snapshot.root, 0);
  const tokens = Object.entries(snapshot.tokens).map(([name, value]) => `  --${name}: ${value}`);
  return [`${snapshot.url}  ${snapshot.viewport.join("×")}`, "", ...lines, "", `tokens (${tokens.length})`, ...tokens].join("\n");
}
