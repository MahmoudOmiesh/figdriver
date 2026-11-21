// What a design's index.ts passes to importDesign(): the designer's calls the importer cannot infer from the page.
import { selectorOf, walk, type El, type Snapshot } from "./snapshot";

/** `parent` is the parent in the normalized tree, so synthetic stacks can sit between an element and its DOM parent. */
export type Match = (el: El, parent?: El) => boolean;

export type ComponentRule = {
  /** The component's name in Figma. A slash groups it, as in "Form/Input". */
  name: string;
  /** Every element this matches becomes an instance. The first one seen, per variant value, becomes the main. */
  match: Match;
  /** One variant property. Elements that give the same value share a variant. */
  variant?: { property: string; value: (el: El) => string };
  description?: string;
  /**
   * Placeholder text for the component's TEXT properties, by property name, such as { Label: "Button" }. An instance whose text
   * equals the default carries no override and follows the main, so a placeholder keeps real labels independent of the main.
   * A property is named after its text layer: the BEM element of its class ("card__title" gives "Title"), or else Heading,
   * Paragraph or Label. A second layer of the same name gets " 2". A run reports placeholders that name no layer.
   */
  text?: Record<string, string>;
};

export type ImportSpec = {
  /** Names the import and owns its output: a rerun replaces what an earlier run of the same name built. */
  name: string;
  snapshot: Snapshot;
  /** Base64 bytes by asset name, from the design's assets.gen.ts. */
  images: Record<string, string>;
  /** The page's top-level parts, in order. Each becomes a component under "Section/", and the rebuilt page stacks their instances. */
  sections: { name: string; match: Match }[];
  /** Reusable parts. When two rules match one element, the first listed wins, and every rule here wins over `sections`. */
  components: ComponentRule[];
  /** Icon names keyed by a fragment of their normalized SVG markup. Icons that match none are named after their context. */
  icons?: Record<string, string>;
  /** Font family for every text node and style. Weights map to the family's own style names. Defaults to Inter. */
  font?: string;
  /** Each section becomes its own top-level frame, side by side, instead of one page that stacks them. */
  screens?: boolean;
  /**
   * Put the rebuilt page in place of the page's Figma Make embed and hide the embed. With no embed on the page, the output
   * lands beside what the page holds. Defaults to true for a capture of a Figma Make embed, and to false for any other page.
   */
  replace?: boolean;
  /** Dimension variables by name. Paddings and gaps bind to the spacing variable of equal value, corners to the radius of equal value. */
  spacing?: Record<string, number>;
  radii?: Record<string, number>;
  /** A column layout grid on each rebuilt page or screen. */
  grid?: { count: number; gutter: number; margin: number };
  /** Prototype links: clicking an element with this class navigates to the screen of this name. Needs `screens`. */
  links?: Record<string, string>;
};

export type Assigned = { rule: ComponentRule; value: string };

const mainsOf = (occ: (Assigned & { el: El })[]) => {
  const mains = new Map<string, El>();
  for (const { el, value } of occ) if (!mains.has(value)) mains.set(value, el);
  return mains;
};

/**
 * Which rule each element of the normalized tree is an instance of. Runs before the import writes to Figma: rules that match
 * nothing are dropped with a warning, and a spec that matches no section, or whose components contain themselves, throws.
 */
export function assignRules(spec: ImportSpec, root: El) {
  const sectionRules: ComponentRule[] = spec.sections.map((s) => ({ name: `Section/${s.name}`, match: s.match }));
  const rules = [...spec.components, ...sectionRules];
  const assignments = new Map<El, Assigned>();
  const occurrences = new Map<ComponentRule, (Assigned & { el: El })[]>();
  walk(root, (el, parent) => {
    const rule = rules.find((r) => r.match(el, parent));
    if (!rule) return;
    const a = { rule, value: rule.variant?.value(el) ?? "" };
    assignments.set(el, a);
    occurrences.set(rule, [...(occurrences.get(rule) ?? []), { ...a, el }]);
  });
  const warnings = rules.filter((r) => !occurrences.has(r)).map((r) => `Rule "${r.name}" matches no element, or only elements an earlier rule claims. It was skipped.`);
  if (!sectionRules.some((r) => occurrences.has(r))) throw new Error(`No section rule matches an element of the page. Sections: ${sectionRules.map((r) => r.name).join(", ") || "none"}.`);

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
    throw new Error(`Component rules contain each other: ${steps.join(", ")}. A main cannot hold an instance of itself. Narrow one rule's match.`);
  }

  return {
    libraryRules: spec.components.filter((r) => occurrences.has(r)),
    sectionRules: sectionRules.filter((r) => occurrences.has(r)),
    assignments, occurrences, warnings,
    /** The element each variant's main is built from: the first occurrence that gives its value. */
    mains: new Map([...occurrences].map(([rule, occ]) => [rule, mainsOf(occ)])),
  };
}
