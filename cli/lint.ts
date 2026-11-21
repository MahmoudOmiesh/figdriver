// What in a captured page the importer cannot carry over, found before a run instead of during one.
import { shadowOf } from "../src/css";
import { walk, type El, type Snapshot } from "../src/snapshot";

const selector = (el: El) => el.tag + el.cls.map((c) => `.${c}`).join("");

export function lint(snapshot: Snapshot) {
  const found = new Map<string, Set<string>>();
  const note = (issue: string, el: El) => found.set(issue, (found.get(issue) ?? new Set()).add(selector(el)));
  walk(snapshot.root, (el) => {
    if (el.style.margin.some((m) => m < 0)) note("Negative margin. Auto layout rejects negative padding, so the run can fail. Use padding or absolute positioning in the page", el);
    if (el.style.shadow !== "none" && !shadowOf(el.style.shadow)) note("Shadow with several layers, or an inset one. It is dropped. Use a single outer shadow", el);
  });
  const warnings = [...found].map(([issue, where]) => `${issue}: ${[...where].slice(0, 8).join(", ")}${where.size > 8 ? `, and ${where.size - 8} more` : ""}`);
  if (!Object.keys(snapshot.tokens).length) warnings.push("No :root custom properties. Colors become variables only when the page declares them as tokens, such as --primary");
  return warnings;
}
