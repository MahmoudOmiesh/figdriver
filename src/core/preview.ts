import { normalize } from "./layout";
import type { Preview, PreviewRule } from "./protocol";
import { counterpart, namedLayers, optionalIn, reuseGap, textDefaults } from "./reuse";
import { textOf, walk, type El } from "./snapshot";
import { assignRules, droppedContent, type Assigned } from "./spec";
import { suggestComponents } from "./suggest";
import type { ComponentRule, ImportSpec } from "./types";

const SELECTOR_LENGTH = 60;

type Rules = ReturnType<typeof assignRules>;

export function shortSelector({ tag, cls, slot }: Pick<El, "tag" | "cls" | "slot">) {
  let out = tag;
  let kept = 0;

  while (kept < cls.length && (kept === 0 || out.length + cls[kept].length < SELECTOR_LENGTH)) out += `.${cls[kept++]}`;

  return `${out}${kept < cls.length ? "…" : ""}${slot ? `[data-slot=${JSON.stringify(slot)}]` : ""}`;
}

const shortReason = (reason: string) =>
  reason.replace(/\S+/g, (word) =>
    word.length > SELECTOR_LENGTH ? `${word.slice(0, Math.max(word.lastIndexOf(".", SELECTOR_LENGTH), 1))}…` : word,
  );

type Fallback = Assigned & { el: El; reason: string };

function fallbacksOf(root: El, rules: Rules) {
  const found = new Map<El, Fallback>();

  const instance = (el: El, a: Assigned) => {
    const reason = reuseGap(rules.mains.get(a.rule)!.get(a.value)!, el, rules);

    if (!reason || found.has(el)) return;
    found.set(el, { ...a, el, reason });
    inside(el);
  };

  const inside = (el: El) => {
    if (el.kind !== "frame") return;

    for (const c of el.children) {
      const a = rules.assignments.get(c);

      if (a) instance(c, a);
      else inside(c);
    }
  };

  for (const mains of rules.mains.values()) for (const main of mains.values()) inside(main);
  walk(root, (el) => {
    const a = rules.assignments.get(el);

    if (a && rules.sectionRules.includes(a.rule)) instance(el, a);
  });

  return [...found.values()];
}

function previewRule(rule: ComponentRule, rules: Rules, fallbacks: Fallback[]): PreviewRule {
  const occurrences = rules.occurrences.get(rule)!;
  const defaults = textDefaults(rule, rules);
  const gaps = new Map<string, PreviewRule["gaps"][number]>();

  for (const f of fallbacks) {
    if (f.rule !== rule) continue;
    const gap = { variant: f.value, selector: shortSelector(f.el), count: 1, reason: shortReason(f.reason) };
    const id = JSON.stringify(gap);
    const known = gaps.get(id);

    if (known) known.count++;
    else gaps.set(id, gap);
  }

  return {
    name: rule.name,
    count: occurrences.length,
    property: rule.variant?.property ?? null,
    variants: [...defaults].map(([value, texts]) => ({
      value,
      count: occurrences.filter((o) => o.value === value).length,
      text: Object.fromEntries(texts.map((t) => [t.property, t.text])),
    })),
    gaps: [...gaps.values()],
  };
}

function labelWarnings(rule: ComponentRule, rules: Rules) {
  const layers = [...rules.mains.get(rule)!].map(([value, main]) => ({ value, main, named: namedLayers(main, rules) }));
  const defaults = textDefaults(rule, rules);

  return layers.flatMap(({ value, main, named }) =>
    defaults.get(value)!.flatMap(({ el, layer, text }) => {
      if (rule.text?.[layer] !== undefined) return [];
      const { path } = named.find((n) => n.el === el)!;

      const shown = rules.occurrences.get(rule)!.flatMap((o) => {
        const at = o.value === value ? counterpart(main, o.el, path, optionalIn(rule)) : undefined;

        return at?.kind === "text" ? [textOf(at)] : [];
      });

      return new Set(shown).size === 1 && shown[0] !== text
        ? [
            `${rule.name}: the main of ${rule.variant?.property}=${value} shows "${text}" in ${layer}, while its instances show "${shown[0]}". Set the rule's text: { ${JSON.stringify(layer)}: "…" } to a placeholder that fits every variant.`,
          ]
        : [];
    }),
  );
}

function unknownTexts(rule: ComponentRule, rules: Rules) {
  const layers = [...rules.mains.get(rule)!.values()].map((main) => ({ named: namedLayers(main, rules) }));
  const texts = new Set(layers.flatMap(({ named }) => named.flatMap((n) => (n.el.kind === "text" ? [n.name] : []))));

  return Object.keys(rule.text ?? {}).flatMap((name) =>
    texts.has(name) ? [] : [`${rule.name} has no text layer "${name}". Its text layers: ${[...texts].join(", ")}`],
  );
}

export function previewOf(spec: ImportSpec): Preview {
  const root = normalize(spec.snapshot.root);
  const rules = assignRules(spec, root);
  const fallbacks = fallbacksOf(root, rules);
  const covered = new Set<El>();
  const reached = new Set<El>();

  for (const [el, { rule }] of rules.assignments)
    walk(el, (d) => (rules.sectionRules.includes(rule) ? reached : covered).add(d));

  const { suggestions, misses } = suggestComponents(root);

  const repeated = [...suggestions.map((s) => ({ ...s, reason: null })), ...misses].flatMap(({ name, els, reason }) => {
    const free = els.filter((el) => !covered.has(el));

    return free.length > 1
      ? [{ name, selector: shortSelector(free[0]), count: free.length, reason: reason && shortReason(reason) }]
      : [];
  });

  const failing = rules.sectionRules.filter((rule) => fallbacks.some((f) => f.rule === rule));

  return {
    design: spec.name,
    sections: rules.sectionRules.map((r) => r.name.slice("Section/".length)),
    rules: [...rules.libraryRules, ...failing].map((rule) => previewRule(rule, rules, fallbacks)),
    repeated,
    problems: [
      ...rules.libraryRules.flatMap((rule) => unknownTexts(rule, rules)),
      ...droppedContent(root, reached).sections,
    ],
    warnings: [...rules.warnings, ...rules.libraryRules.flatMap((rule) => labelWarnings(rule, rules))],
  };
}

type Recorder = { figdriverImport?: { calls: (() => Preview)[] } };

export function importDesign(spec: ImportSpec) {
  // SAFETY: `figdriver import preview` sets figdriverImport in this shape before it evaluates the bundle.
  (globalThis as Recorder).figdriverImport!.calls.push(() => previewOf(spec));
}
