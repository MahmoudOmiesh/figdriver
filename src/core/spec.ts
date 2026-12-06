import { SYNTHETIC_TAGS } from "./layout";
import { selectorOf, textOf, walk } from "./snapshot";
import type { ComponentRule, El, ImportSpec } from "./types";

export type { ComponentRule, ImportSpec, Match } from "./types";

export type Assigned = { rule: ComponentRule; value: string };

function booleanCoverage(el: El, rule: ComponentRule): number {
  const preds = Object.values(rule.booleans ?? {});

  if (!preds.length) return 0;
  let hits = 0;

  for (const pred of preds) {
    let matched = false;
    walk(el, (d, p) => {
      if (d !== el && !matched && pred(d, p)) matched = true;
    });

    if (matched) hits++;
  }

  return hits;
}

function mainsOf(occ: (Assigned & { el: El })[], rule: ComponentRule) {
  const mains = new Map<string, El>();
  const best = new Map<string, number>();

  for (const { el, value } of occ) {
    const score = booleanCoverage(el, rule);
    const prev = best.get(value);

    if (prev === undefined || score > prev) {
      mains.set(value, el);
      best.set(value, score);
    }
  }

  return mains;
}

export function assignRules(spec: ImportSpec, root: El) {
  if (!spec.name.trim())
    throw new Error(
      "The spec's name is blank. The name owns what a run builds, so give it one, such as the product's name.",
    );
  const sectionRules: ComponentRule[] = spec.sections.map((s) => ({ name: `Section/${s.name}`, match: s.match }));
  const rules = [...spec.components, ...sectionRules];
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
    const list = occurrences.get(rule);

    if (list) list.push({ ...a, el });
    else occurrences.set(rule, [{ ...a, el }]);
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

  const inside = new Map<ComponentRule, Map<ComponentRule, string>>();
  const mains = new Map<ComponentRule, Map<string, El>>();

  for (const [rule, occ] of occurrences) {
    const held = new Map<ComponentRule, string>();
    const ruleMains = mainsOf(occ, rule);
    mains.set(rule, ruleMains);

    for (const el of ruleMains.values()) {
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
    mains,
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
