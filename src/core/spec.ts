import { SYNTHETIC_TAGS } from "./layout";
import { selectorOf, textOf, walk, type El, type Snapshot } from "./snapshot";

export type Match = (el: El, parent?: El) => boolean;

export type ComponentRule = {
  name: string;
  match: Match;
  variant?: { property: string; value: (el: El) => string };
  description?: string;
  text?: Record<string, string>;
};

export type ImportSpec = {
  name: string;
  snapshot: Snapshot;
  images: Record<string, string>;
  sections: { name: string; match: Match }[];
  components: ComponentRule[];
  icons?: Record<string, string>;
  font?: string;
  screens?: boolean;
  replace?: boolean;
  spacing?: Record<string, number>;
  radii?: Record<string, number>;
  grid?: { count: number; gutter: number; margin: number };
  links?: Record<string, string>;
};

export type Assigned = { rule: ComponentRule; value: string };

const mainsOf = (occ: (Assigned & { el: El })[]) => {
  const mains = new Map<string, El>();

  for (const { el, value } of occ) if (!mains.has(value)) mains.set(value, el);

  return mains;
};

export function assignRules(spec: ImportSpec, root: El) {
  if (!spec.name.trim())
    throw new Error(
      "The spec's name is blank. The name owns what a run builds, so give it one, such as the product's name.",
    );
  const sectionRules: ComponentRule[] = spec.sections.map((s) => ({ name: `Section/${s.name}`, match: s.match }));
  const rules = [...spec.components, ...sectionRules];
  // A rerun moves what a person built from the old output to the new part of the same name, so two parts must never share one.
  const names = rules.map((r) => r.name);
  const twice = names.filter((name, i) => names.indexOf(name) !== i);

  if (twice.length)
    throw new Error(
      `Two rules are named ${[...new Set(twice)].map((n) => `"${n}"`).join(", ")}. Give each component and section a name of its own.`,
    );
  const assignments = new Map<El, Assigned>();
  const occurrences = new Map<ComponentRule, (Assigned & { el: El })[]>();
  walk(root, (el, parent) => {
    const rule = rules.find((r) => r.match(el, parent));

    if (!rule) return;
    const a = { rule, value: rule.variant?.value(el) ?? "" };
    assignments.set(el, a);
    occurrences.set(rule, [...(occurrences.get(rule) ?? []), { ...a, el }]);
  });

  const warnings = rules.flatMap((r) =>
    occurrences.has(r)
      ? []
      : [`Rule "${r.name}" matches no element, or only elements an earlier rule claims. It was skipped.`],
  );

  if (!sectionRules.some((r) => occurrences.has(r)))
    throw new Error(
      `No section rule matches an element of the page. Sections: ${sectionRules.map((r) => r.name).join(", ") || "none"}.`,
    );
  const repeated = spec.screens ? sectionRules.filter((r) => (occurrences.get(r)?.length ?? 0) > 1) : [];

  if (repeated.length) {
    throw new Error(
      `With screens, each section becomes a screen named after it, and ${repeated.map((r) => `"${r.name.slice("Section/".length)}" matches ${occurrences.get(r)!.length} elements`).join(", ")}. Give each screen a section rule of its own.`,
    );
  }

  // A main is built before the instances inside it, so a rule whose main holds itself, directly or through another rule, never finishes.
  const inside = new Map<ComponentRule, Map<ComponentRule, string>>();

  for (const [rule, occ] of occurrences) {
    const held = new Map<ComponentRule, string>();

    for (const el of mainsOf(occ).values()) {
      walk(el, (d) => {
        const a = assignments.get(d);

        if (d !== el && a && !held.has(a.rule)) held.set(a.rule, `${selectorOf(el)} contains ${selectorOf(d)}`);
      });
    }

    inside.set(rule, held);
  }

  const loopFree = new Set<ComponentRule>();

  const loopFrom = (rule: ComponentRule, path: ComponentRule[]): ComponentRule[] | undefined => {
    if (path.includes(rule)) return [...path.slice(path.indexOf(rule)), rule];

    if (loopFree.has(rule)) return;

    for (const next of inside.get(rule)!.keys()) {
      const loop = loopFrom(next, [...path, rule]);

      if (loop) return loop;
    }

    loopFree.add(rule);
  };

  for (const rule of occurrences.keys()) {
    const loop = loopFrom(rule, []);

    if (!loop) continue;
    const steps = loop.slice(1).map((r, i) => `"${loop[i].name}" holds "${r.name}" (${inside.get(loop[i])!.get(r)})`);
    throw new Error(
      `Component rules contain each other: ${steps.join(", ")}. A main cannot hold an instance of itself. Narrow one rule's match.`,
    );
  }

  return {
    libraryRules: spec.components.filter((r) => occurrences.has(r)),
    sectionRules: sectionRules.filter((r) => occurrences.has(r)),
    assignments,
    occurrences,
    warnings,
    mains: new Map([...occurrences].map(([rule, occ]) => [rule, mainsOf(occ)])),
  };
}

export function droppedContent(root: El, reached: ReadonlySet<El>) {
  const parentOf = new Map<El, El>();
  walk(root, (el, parent) => parent && parentOf.set(el, parent));

  const ancestors = (el: El) => {
    const out: El[] = [];

    for (let p = parentOf.get(el); p; p = parentOf.get(p)) out.push(p);

    return out;
  };

  const live = new Set([...reached].flatMap((el) => [el, ...ancestors(el)]));
  const synthetic = (el: El) => el.tag in SYNTHETIC_TAGS || el.tag.startsWith("::");
  const lost = new Map<El, { runs: number; images: number; sample?: string }>();
  walk(root, (el) => {
    const [x, y, w, h] = el.box;
    const runs = el.kind === "text" ? el.runs.filter((r) => r.text.trim()).length : 0;
    const images = el.kind === "image" || el.kind === "svg" ? 1 : el.kind === "frame" ? el.bgImages.length : 0;

    if ((!runs && !images) || reached.has(el) || x + w <= 0 || y + h <= 0 || w <= 1 || h <= 1) return;
    let top = el;

    for (let p = parentOf.get(top); p && !live.has(p) && !synthetic(p); p = parentOf.get(top)) top = p;
    const entry = lost.get(top) ?? { runs: 0, images: 0 };
    entry.runs += runs;
    entry.images += images;

    if (el.kind === "text") entry.sample ??= textOf(el).replace(/\s+/g, " ").slice(0, 40);
    lost.set(top, entry);
  });

  const pathOf = (el: El) =>
    [...ancestors(el).reverse(), el].flatMap((a) => (synthetic(a) ? [] : [selectorOf(a)])).join(" > ");

  const sections: string[] = [];
  const elements: string[] = [];

  for (const [top, { runs, images, sample }] of lost) {
    const what =
      [runs && `${runs} text run${runs > 1 ? "s" : ""}`, images && `${images} image${images > 1 ? "s" : ""}`]
        .filter(Boolean)
        .join(" and ") + (sample ? ` ("${sample}")` : "");

    if (live.has(top) || ancestors(top).some((a) => reached.has(a)))
      elements.push(`${pathOf(top)}: ${what} reached no Figma layer.`);
    else
      sections.push(
        `${pathOf(top)} was dropped: no section rule matches it, so its ${what} reached no Figma layer. Add it to the spec's sections.`,
      );
  }

  return { sections, elements };
}
