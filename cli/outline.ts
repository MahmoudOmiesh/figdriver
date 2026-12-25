import { iconKey, isSimpleIcon } from "../src/core/foundations";
import { textName } from "../src/core/naming";
import { shortSelector } from "../src/core/preview";
import { selectorOf, textOf, walk, type El, type Snapshot, type SvgEl } from "../src/core/snapshot";

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s);

const contentOf = (el: El) =>
  el.kind === "frame" ? el.children.map(signature).join() : el.kind === "svg" ? iconKey(el) : "";

const signature = (el: El): string => `${el.kind}:${selectorOf(el)}[${el.slot}](${contentOf(el)})`;

const iconFragment = (el: SvgEl) => clip(iconKey(el).match(/ d="([^"]*)"/)?.[1] ?? iconKey(el), 28);

function detail(el: El, parent?: El) {
  if (el.kind === "text")
    return `"${clip(textOf(el).replace(/\n/g, " "), 48)}"  ${el.runs[0].size}px/${el.runs[0].weight}  text=${JSON.stringify(textName(el, parent, true))}`;

  if (el.kind === "image") return `image=${el.image}`;

  if (el.kind === "svg")
    return isSimpleIcon(el) ? `icon=${JSON.stringify(iconFragment(el))}` : "vector, imported in its own colors";

  return "";
}

const descendants = (el: El): number =>
  el.kind === "frame" ? el.children.reduce((n, c) => n + 1 + descendants(c), 0) : 0;

export function outline(snapshot: Snapshot, maxDepth = Infinity) {
  const lines: string[] = [];

  const visit = (el: El, depth: number, parent?: El) => {
    const pad = "  ".repeat(depth);
    lines.push(
      `${pad}${el.kind === "text" && el.tag === "#text" ? "" : `${shortSelector(el)}  `}${Math.round(el.box[2])}×${Math.round(el.box[3])}  ${detail(el, parent)}`.trimEnd(),
    );

    if (el.kind !== "frame" || !el.children.length) return;

    if (depth >= maxDepth) {
      lines.push(`${pad}  … ${descendants(el)} more inside`);

      return;
    }

    for (let i = 0; i < el.children.length;) {
      let same = 1;

      while (i + same < el.children.length && signature(el.children[i + same]) === signature(el.children[i])) same++;
      visit(el.children[i], depth + 1, el);

      if (same > 1) {
        const samples: string[] = [];

        if (maxDepth === Infinity) {
          for (const child of el.children.slice(i + 1, i + Math.min(same, 4))) {
            const parts: string[] = [];
            walk(child, (node) => {
              if (node.kind === "text") parts.push(textOf(node));
            });

            if (parts.length) samples.push(JSON.stringify(clip(parts.join(" · ").replace(/\s+/g, " "), 72)));
          }
        }

        lines.push([`${pad}  × ${same - 1} more like it`, ...samples].join("  "));
      }

      i += same;
    }
  };

  visit(snapshot.root, 0);
  const tokens = Object.entries(snapshot.tokens).map(([name, value]) => `  --${name}: ${value}`);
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
