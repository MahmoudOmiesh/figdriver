// What in a captured page the importer cannot carry over, found before a run instead of during one.
import { parseColor, shadowOf } from "../src/core/css";
import { selectorOf, walk, type El, type Snapshot } from "../src/core/snapshot";

export function lint(snapshot: Snapshot) {
  const found = new Map<string, Set<string>>();
  const note = (issue: string, el: El) => found.set(issue, (found.get(issue) ?? new Set()).add(selectorOf(el)));
  walk(snapshot.root, (el) => {
    if (el.style.margin.some((m) => m < 0))
      note(
        "Negative margin. Auto layout rejects negative padding, so the run can fail. Use padding or absolute positioning in the page",
        el,
      );

    for (const color of [el.style.bg, el.style.borderColor, ...(el.kind === "text" ? el.runs.map((r) => r.color) : [])])
      if (color && !parseColor(color))
        note(
          `Color ${color.split("(")[0]}(). The importer cannot read it, so it is dropped. Use rgb, hex, hsl, oklch or oklab`,
          el,
        );

    if (el.style.shadow !== "none" && !shadowOf(el.style.shadow))
      note("Shadow with several layers, or an inset one. It is dropped. Use a single outer shadow", el);
  });

  const warnings = [...found].map(
    ([issue, where]) =>
      `${issue}: ${[...where].slice(0, 8).join(", ")}${where.size > 8 ? `, and ${where.size - 8} more` : ""}`,
  );

  if (!Object.keys(snapshot.tokens).length)
    warnings.push(
      "No :root custom properties. Colors become variables only when the page declares them as tokens, such as --primary",
    );

  return warnings;
}
