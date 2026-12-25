import { iconKey, svgColor } from "./foundations";
import { SYNTHETIC_TAGS } from "./layout";
import { isUtility, nameOf, titleCase } from "./naming";
import { reuseGap } from "./reuse";
import { walk, type El } from "./snapshot";
import { assignRules } from "./spec";
import type { ComponentRule, ImportSpec } from "./types";

type Key = { slot: string } | { tag?: string; cls: string[] };

const SIDES = ["top", "right", "bottom", "left"] as const;

type Test =
  | { is: Key }
  | { has: Key }
  | { lacks: Key }
  | { text: string[] }
  | { pad: [side: (typeof SIDES)[number], px: number] }
  | { size: [width: number, height: number] };

type VariantCase = { value: string; when: Test[] };

export type Suggestion = {
  name: string;
  key: Key;
  when: Test[];
  variant?: { property: string; cases: VariantCase[] };
  els: El[];
};

type Miss = { name: string; els: El[]; reason: string };

const CONTROL = /^(a|button|input|select|textarea|summary)$/;
const CELL = /^(td|th)$/;

const PART_TAGS = new Map([
  ["svg", "Icon"],
  ["img", "Image"],
  ["video", "Video"],
  ["a", "Link"],
  ["button", "Button"],
  ["input", "Input"],
  ["select", "Select"],
  ["textarea", "Text Area"],
  ["form", "Form"],
  ["label", "Label"],
  ["tr", "Table Row"],
]);

const MAX_VARIANTS = 6;
const MAX_LABEL_LENGTH = 24;
const BADGE_HEIGHT = 32;

const NAMED = /^(?:group|peer|@container)\/(.+)$/;

const ICON_LIBRARY = /^(lucide|tabler-icon|heroicon|icon|bi|fa|mdi|ri|ph)-/;
const HASH = /^[A-Za-z]{5,6}$|-(?=[a-z]*\d)(?=\d*[a-z])[a-z0-9]{5,}$/;
const HASH_SUFFIX = /__(?=[\w-]*(\d|[A-Z]))[\w-]{5}$/;

const isHash = (cls: string) => HASH.test(cls) && (/\d/.test(cls) || (cls.match(/[A-Z]/g)?.length ?? 0) > 1);

const isName = (cls: string) => NAMED.test(cls) || (!isUtility(cls) && !isHash(cls));

function withoutHash(cls: string) {
  const scope = cls.replace(HASH_SUFFIX, "");
  const at = scope.lastIndexOf("_");
  const hashed = at > 4 && at < 9 && /\d|[a-z][A-Z]/.test(scope.slice(0, at));

  return hashed ? scope.slice(at + 1) : scope;
}

const titleOf = (cls: string) =>
  titleCase(withoutHash(cls.replace(NAMED, "$1").replace(ICON_LIBRARY, "")).replace(/([a-z])([A-Z])/g, "$1 $2"));

const VAGUE = /^(root|wrapper|container|content|inner|outer|box|base|is|has)$/i;

const drawn = (el: El) => el.box[2] > 1 && el.box[3] > 1;
const hides = (el: El) => !drawn(el) && (el.kind !== "frame" || /hidden|clip/.test(el.style.overflow));
const clear = (color: string) => color === "transparent" || /[,/]\s*0\)$/.test(color);

const paints = ({ style: s }: El) =>
  !clear(s.bg) || s.bgImage !== "none" || s.shadow !== "none" || (s.border.some((w) => w > 0) && !clear(s.borderColor));

const sameBox = (a: El, b: El) => a.box.every((v, i) => Math.abs(v - b.box[i]) < 1);

const withoutShared = (title: string, base: string) => {
  const [words, shared] = [title.split(" "), base.split(" ")];
  let i = 0;

  while (i < words.length - 1 && words[i] === shared[i]) i++;

  return words.slice(i).join(" ");
};

function textIn(el: El): string {
  const text =
    el.kind === "text"
      ? el.runs.map((r) => r.text).join("")
      : el.kind === "frame"
        ? el.children.map(textIn).join(" ")
        : "";

  return text.replace(/\s+/g, " ").trim();
}

const some = (el: El, test: (el: El) => boolean): boolean =>
  el.kind === "frame" && el.children.some((c) => test(c) || some(c, test));

const matches = (el: El, key: Key) =>
  "slot" in key
    ? el.slot === key.slot
    : (key.tag === undefined || el.tag === key.tag) && key.cls.every((c) => el.cls.includes(c));

function holds(test: Test, el: El): boolean {
  if ("is" in test) return matches(el, test.is);

  if ("has" in test) return some(el, (d) => matches(d, test.has));

  if ("lacks" in test) return !some(el, (d) => matches(d, test.lacks));

  if ("text" in test) return test.text.includes(textIn(el));

  if ("pad" in test) return Math.round(el.style.pad[SIDES.indexOf(test.pad[0])]) === test.pad[1];

  return Math.round(el.box[2]) === test.size[0] && Math.round(el.box[3]) === test.size[1];
}

const allHold = (tests: Test[], el: El) => tests.every((t) => holds(t, el));

export function ruleOf({ name, key, when, variant }: Omit<Suggestion, "els">): ComponentRule {
  return {
    name,
    match: (el) => matches(el, key) && allHold(when, el),
    ...(variant && {
      variant: {
        property: variant.property,
        value: (el) => variant.cases.find((c) => allHold(c.when, el))?.value ?? "",
      },
    }),
  };
}

const HELPERS = {
  slot: "const slot = (name: string): Match => (el) => el.slot === name;",
  has: "const has = (...cls: string[]): Match => (el) => cls.every((c) => el.cls.includes(c));",
  is: "const is = (tag: string, ...cls: string[]): Match => (el) => el.tag === tag && cls.every((c) => el.cls.includes(c));",
  all: "const all = (...tests: Match[]): Match => (el, parent) => tests.every((test) => test(el, parent));",
  not: "const not = (test: Match): Match => (el, parent) => !test(el, parent);",
  contains:
    'const contains = (test: Match): Match => (el) => el.kind === "frame" && el.children.some((c) => test(c, el) || contains(test)(c, el));',
  textIn:
    'const textIn = (el: El): string => (el.kind === "text" ? el.runs.map((r) => r.text).join("") : el.kind === "frame" ? el.children.map(textIn).join(" ") : "").replace(/\\s+/g, " ").trim();',
  reads: "const reads = (...texts: string[]): Match => (el) => texts.includes(textIn(el));",
  padding:
    'const padding = (side: "top" | "right" | "bottom" | "left", px: number): Match => (el) => Math.round(el.style.pad[side === "top" ? 0 : side === "right" ? 1 : side === "bottom" ? 2 : 3]) === px;',
  size: "const size = (width: number, height: number): Match => (el) => Math.round(el.box[2]) === width && Math.round(el.box[3]) === height;",
  pick: 'const pick = (cases: [value: string, test: Match][], otherwise = "") => (el: El) => cases.find(([, test]) => test(el))?.[0] ?? otherwise;',
};

const list = (items: (string | number)[]) => items.map((i) => JSON.stringify(i)).join(", ");

const keySource = (key: Key) =>
  "slot" in key
    ? `slot(${list([key.slot])})`
    : key.tag === undefined
      ? `has(${list(key.cls)})`
      : `is(${list([key.tag, ...key.cls])})`;

function testSource(test: Test): string {
  if ("is" in test) return keySource(test.is);

  if ("has" in test) return `contains(${keySource(test.has)})`;

  if ("lacks" in test) return `not(contains(${keySource(test.lacks)}))`;

  if ("text" in test) return `reads(${list(test.text)})`;

  return "pad" in test ? `padding(${list(test.pad)})` : `size(${list(test.size)})`;
}

const allSource = (sources: string[]) => (sources.length > 1 ? `all(${sources.join(", ")})` : sources[0]);

const LINE = 110;

export function sourceOf({ name, key, when, variant }: Omit<Suggestion, "els">, indent = "") {
  const wrapped = (open: string, items: string[], close: string, at: string) => {
    const line = `${open}${items.join(", ")}${close}`;

    return at.length + line.length <= LINE
      ? line
      : `${open.trimEnd()}\n${items.map((i) => `${at}  ${i},\n`).join("")}${at}${close.trimStart()}`;
  };

  const inner = `${indent}  `;
  const fields = [`name: ${JSON.stringify(name)}`, `match: ${allSource([keySource(key), ...when.map(testSource)])}`];

  if (variant) {
    const cases = variant.cases.filter((c) => c.when.length);
    const fallback = variant.cases.find((c) => !c.when.length);
    const listed = cases.map((c) => `[${JSON.stringify(c.value)}, ${allSource(c.when.map(testSource))}]`);
    const value = wrapped("pick([", listed, `]${fallback ? `, ${JSON.stringify(fallback.value)}` : ""})`, `${inner}  `);
    fields.push(
      wrapped("variant: { ", [`property: ${JSON.stringify(variant.property)}`, `value: ${value}`], " }", inner),
    );
  }

  return wrapped("{ ", fields, " }", indent);
}

export function helpersIn(source: string) {
  const used = new Set<string>();

  const add = (text: string) => {
    for (const [name, code] of Object.entries(HELPERS)) {
      if (used.has(name) || !new RegExp(`\\b${name}\\(`).test(text)) continue;
      used.add(name);
      add(code.slice(code.indexOf("=")));
    }
  };

  add(source);

  return Object.entries(HELPERS).flatMap(([name, code]) => (used.has(name) ? [code] : []));
}

const groupBy = <T, K>(items: readonly T[], keyOf: (item: T) => K) => {
  const groups = new Map<K, T[]>();

  for (const item of items) {
    const group = groups.get(keyOf(item));

    if (group) group.push(item);
    else groups.set(keyOf(item), [item]);
  }

  return groups;
};

const without = <T>(items: readonly T[], taken: readonly T[]) => {
  const out = new Set(taken);

  return items.filter((i) => !out.has(i));
};

const isDistinct = (values: readonly string[]) => new Set(values).size === values.length;

type Keys = Map<string, Key>;

const partKeys = (el: El): Key[] => [
  ...(el.slot ? [{ slot: el.slot }] : []),
  ...(el.kind === "svg" ? [{ tag: el.tag, cls: [] }] : []),
  ...el.cls.flatMap((c) => (isName(c) ? [{ cls: [c] }] : [])),
  ...(el.kind !== "svg" && PART_TAGS.has(el.tag) ? [{ tag: el.tag, cls: [] }] : []),
];

const inAll = (sets: Keys[]) => [...sets[0]].filter(([id]) => sets.every((s) => s.has(id)));

const inNone = (keys: [string, Key][], sets: Keys[]) => keys.filter(([id]) => !sets.some((s) => s.has(id)));

type Found = Omit<Suggestion, "name"> & { names: string[] };

function indexOf(root: El) {
  const els: El[] = [];
  const height = new Map<El, number>();
  const tree = new Map<El, number>();
  const parts = new Map<El, Keys>();
  const leaves = new Map<El, El[]>();
  const known = new Map<string, number>();

  const visit = (el: El) => {
    els.push(el);
    const children = el.kind === "frame" ? el.children : [];
    children.forEach(visit);
    height.set(el, 1 + Math.max(0, ...children.map((c) => height.get(c)!)));
    leaves.set(el, hides(el) ? [] : el.kind === "frame" ? children.flatMap((c) => leaves.get(c)!) : [el]);
    const text = `${el.kind}:${el.tag}(${children.map((c) => tree.get(c)).join()})`;
    const id = known.get(text) ?? known.size;
    known.set(text, id);
    tree.set(el, id);
    const own = children.flatMap(partKeys).map((k): [string, Key] => [JSON.stringify(k), k]);
    parts.set(el, new Map([...own, ...children.flatMap((c) => [...parts.get(c)!])]));
  };

  visit(root);
  const bySlot = groupBy(els, (el) => el.slot);
  const byClass = new Map<string, El[]>();

  for (const el of els) for (const c of new Set(el.cls)) byClass.set(c, [...(byClass.get(c) ?? []), el]);

  const matching = (key: Key) =>
    "slot" in key
      ? (bySlot.get(key.slot) ?? [])
      : (key.cls.length ? (byClass.get(key.cls[0]) ?? []) : els).filter((el) => matches(el, key));

  return {
    els,
    matching,
    holds: (test: Test, el: El) =>
      "has" in test
        ? parts.get(el)!.has(JSON.stringify(test.has))
        : "lacks" in test
          ? !parts.get(el)!.has(JSON.stringify(test.lacks))
          : holds(test, el),
    at: new Map(els.map((el, i) => [el, i])),
    height: (el: El) => height.get(el)!,
    treeOf: (el: El) => tree.get(el)!,
    parts: (el: El) => parts.get(el)!,
    leaves: (el: El) => leaves.get(el)!,
  };
}

type Index = ReturnType<typeof indexOf>;

function canBeComponent(el: El, index: Index) {
  if (el.kind !== "frame" || el.tag in SYNTHETIC_TAGS || el.tag.startsWith("::") || !drawn(el)) return false;

  if (CELL.test(el.tag) || el.style.display === "table-cell") return false;

  if (CONTROL.test(el.tag)) return true;
  const leaves = index.leaves(el).length;

  return paints(el) ? leaves > 0 : leaves > 1 && !(el.children.length === 1 && sameBox(el, el.children[0]));
}

function classKey(el: El, index: Index): Key | undefined {
  const groups = el.cls.flatMap((c) => {
    if (!isName(c)) return [];
    const els = index.matching({ cls: [c] });
    const nested = els.some((e) => index.parts(e).has(JSON.stringify({ cls: [c] })));
    const kinds = new Set(els.map(index.treeOf)).size;

    return nested || els.some((e) => e.kind !== "frame") || kinds > Math.max(4, els.length / 2)
      ? []
      : [{ cls: [c], count: els.length }];
  });

  const [best] = groups.sort((a, b) => b.count - a.count);

  return best && best.count > 1 ? { cls: best.cls } : undefined;
}

function exactKey(el: El, index: Index): Key | undefined {
  const { tag } = el;

  if (!el.cls.length) return /^(div|span)$/.test(tag) ? undefined : { tag, cls: [] };
  const count = index.matching({ tag, cls: el.cls }).length;

  if (count < 2) return;
  const cls: string[] = [];

  for (;;) {
    const options = el.cls
      .map((c) => ({ c, left: index.matching({ tag, cls: [...cls, c] }).length }))
      .sort((a, b) => a.left - b.left || Number(isName(b.c)) - Number(isName(a.c)));

    cls.push(options[0].c);

    if (options[0].left === count) return { tag, cls };
  }
}

function telling(els: El[], rest: El[], index: Index): Test[] | undefined {
  if (!rest.length) return [];
  const [first] = els;
  const text = textIn(first);
  const cls = [...first.cls].sort((a, b) => Number(isName(b)) - Number(isName(a)));
  const own = cls.map((c): Test => ({ is: { cls: [c] } }));
  const named = own.slice(0, cls.filter((c) => isName(c)).length);

  const shared = inAll(els.map(index.parts));

  const tests: Test[] = [
    ...named,
    ...shared.map(([, k]): Test => ({ has: k })),
    { is: { tag: first.tag, cls: [] } },
    ...inNone([...new Map(rest.flatMap((el) => [...index.parts(el)]))], els.map(index.parts)).map(([, k]): Test => ({
      lacks: k,
    })),
    ...(text ? [{ text: [text] }] : []),
    ...SIDES.map((side, i): Test => ({ pad: [side, Math.round(first.style.pad[i])] })),
    { size: [Math.round(first.box[2]), Math.round(first.box[3])] },
    ...own.slice(named.length),
  ];

  const useful = tests.flatMap((test) => {
    if (!els.every((el) => index.holds(test, el))) return [];
    const kept = new Set(rest.filter((el) => index.holds(test, el)));

    return kept.size < rest.length ? [{ test, kept }] : [];
  });

  const single = useful.find(({ kept }) => !kept.size);

  if (single) return [single.test];

  for (const [i, a] of useful.entries())
    for (const b of useful.slice(i + 1)) if (![...a.kept].some((el) => b.kept.has(el))) return [a.test, b.test];
}

const constant = (els: El[], of: (el: El) => string) => {
  const value = of(els[0]);

  return els.every((el) => of(el) === value) ? value : undefined;
};

const partTitle = (key: Key) =>
  "slot" in key ? titleCase(key.slot) : key.cls.length ? titleOf(key.cls[0]) : (PART_TAGS.get(key.tag!) ?? "");

const isLabel = (text: string) => text.length <= MAX_LABEL_LENGTH && /^\p{L}[\p{L}\s-]*$/u.test(text);

const labelOf = (els: El[]) => {
  const text = constant(els, textIn);

  return text !== undefined && isLabel(text) ? text : undefined;
};

type Variant = NonNullable<Suggestion["variant"]>;

type Axis = {
  property: string;
  fallback?: boolean;
  alike?: boolean;
  of: (els: El[], others: El[]) => VariantCase | undefined;
};

const axesOf = (base: string, index: Index): Axis[] => [
  {
    property: "Style",
    fallback: true,
    of: (els, others) => {
      const cls = els[0].cls.find(
        (c) =>
          isName(c) &&
          !NAMED.test(c) &&
          els.every((el) => el.cls.includes(c)) &&
          !others.some((el) => el.cls.includes(c)),
      );

      return cls === undefined
        ? undefined
        : { value: withoutShared(titleOf(cls), base), when: [{ is: { cls: [cls] } }] };
    },
  },
  {
    property: "Content",
    fallback: true,
    of: (els, others) => {
      const [found] = inNone(inAll(els.map(index.parts)), others.map(index.parts));

      return found && { value: withoutShared(partTitle(found[1]), base), when: [{ has: found[1] }] };
    },
  },
  {
    property: "Element",
    of: (els) => {
      const tag = constant(els, (el) => el.tag);

      return tag === undefined
        ? undefined
        : { value: PART_TAGS.get(tag) ?? titleCase(tag), when: [{ is: { tag, cls: [] } }] };
    },
  },
  {
    property: "Label",
    of: (els) => {
      const text = labelOf(els);

      return text === undefined ? undefined : { value: text, when: [{ text: [text] }] };
    },
  },
  ...SIDES.map((side, i): Axis => ({
    property: `Padding ${side}`,
    alike: true,
    of: (els) => {
      const px = constant(els, (el) => String(Math.round(el.style.pad[i])));

      return px === undefined ? undefined : { value: px, when: [{ pad: [side, Number(px)] }] };
    },
  })),
  {
    property: "Size",
    alike: true,
    of: ([first, ...els]) => {
      const size: Test = { size: [Math.round(first.box[2]), Math.round(first.box[3])] };

      return els.every((el) => holds(size, el)) ? { value: size.size.join(" × "), when: [size] } : undefined;
    },
  },
];

function variantOf(parts: El[][], axes: Axis[], index: Index): Variant | undefined {
  if (parts.length > MAX_VARIANTS) return;
  const sameTree = new Set(parts.map(([el]) => index.treeOf(el))).size === 1;

  for (const { property, fallback, alike, of } of axes) {
    if (alike && !sameTree) continue;
    const cases = parts.map((els) => of(els, without(parts.flat(), els)));
    const missing = cases.filter((c) => !c).length;

    if (missing > (fallback ? 1 : 0)) continue;
    const named = cases.map((c) => c ?? { value: "Default", when: [] });

    if (isDistinct(named.map((c) => c.value)))
      return { property, cases: [...named.filter((c) => c.when.length), ...named.filter((c) => !c.when.length)] };
  }
}

function lookOf(el: El) {
  const look: string[] = [];
  walk(el, (d) => {
    const s = d.style;
    look.push([s.bg, s.bgImage, s.border.some((w) => w > 0) ? s.borderColor : "", s.shadow, s.opacity].join());

    if (d.kind === "text") look.push(d.runs.map((r) => `${r.color} ${r.weight}`).join());

    if (d.kind === "svg") look.push(iconKey(d), svgColor(d));
  });

  return look.join("|");
}

type Rules = ReturnType<typeof assignRules>;

function rulesFor(root: El, found: Found[]) {
  const components = found.map((s, i) => ruleOf({ ...s, name: String(i) }));

  const spec: ImportSpec = {
    name: "Suggestions",
    snapshot: { url: "", viewport: [0, 0], tokens: {}, root, assets: {} },
    images: {},
    sections: [{ name: "Page", match: (_, parent) => !parent }],
    components,
  };

  const rules = assignRules(spec, root);

  const gapsOf = (i: number) =>
    (rules.occurrences.get(components[i]) ?? []).filter(({ el, rule, value }) =>
      reuseGap(rules.mains.get(rule)!.get(value)!, el, rules),
    ).length;

  return { rules, gaps: components.map((_, i) => gapsOf(i)) };
}

function reusable(els: El[], rules: Rules) {
  const classes: El[][] = [];

  for (const el of els) {
    const same = classes.find(([main]) => !reuseGap(main, el, rules));

    if (same) same.push(el);
    else classes.push([el]);
  }

  return classes;
}

function statusesIn(classes: El[][], index: Index) {
  const labelled = classes.flat().filter((el) => {
    const text = textIn(el);

    return !CONTROL.test(el.tag) && isLabel(text) && index.leaves(el).some((d) => d.kind === "text") && paints(el);
  });

  for (const alike of groupBy(labelled, (el) => [index.treeOf(el), ...el.style.pad].join()).values()) {
    const states = [...groupBy(alike, textIn).values()].filter(
      (els) => els.length > 1 && constant(els, lookOf) && classes.some((c) => els.every((el) => c.includes(el))),
    );

    if (states.length > 1 && states.length <= MAX_VARIANTS && isDistinct(states.map(([el]) => lookOf(el))))
      return states;
  }
}

function stylesIn(els: El[], classes: El[][], base: string): { parts: El[][]; variant: Variant } | undefined {
  const modifiers = [...new Set(els.flatMap((el) => el.cls))].filter(
    (c) => isName(c) && !NAMED.test(c) && !els.every((el) => el.cls.includes(c)),
  );

  const groups = groupBy(els, (el) => modifiers.filter((c) => el.cls.includes(c)).join(" "));
  const parts = [...groups.values()];

  if (parts.length < 2 || parts.length > MAX_VARIANTS || parts.length === els.length) return;

  if (!parts.every((p) => classes.some((c) => p.every((el) => c.includes(el))))) return;

  if (!isDistinct(parts.map(([el]) => lookOf(el)))) return;

  const cases = [...groups.keys()]
    .map((id) => id.split(" ").filter(Boolean))
    .sort((a, b) => b.length - a.length)
    .map((cls) => ({
      value: cls.map((c) => withoutShared(titleOf(c), base)).join(" ") || "Default",
      when: cls.map((c): Test => ({ is: { cls: [c] } })),
    }));

  return isDistinct(cases.map((c) => c.value)) ? { parts, variant: { property: "Style", cases } } : undefined;
}

function namesFrom(base: string, tests: Test[], els: El[], index: Index) {
  const lacking = tests.flatMap((t) => ("lacks" in t ? [withoutShared(partTitle(t.lacks), base)] : []));
  const spoken = isIconOnly(els[0], index) && constant(els, (el) => el.label ?? "");
  const label = labelOf(els);

  return [
    ...(spoken && isLabel(spoken) ? [spoken] : []),
    nameFrom(base, tests),
    ...lacking.map((part) => `${base} without ${part}`),
    ...(els.every((el) => isIconOnly(el, index)) ? [`${base} Icon`] : []),
    ...(label ? [`${base} ${label}`] : []),
  ];
}

function nameFrom(base: string, [test]: Test[]) {
  if (!test) return base;

  if ("is" in test && !("slot" in test.is)) {
    const { tag, cls } = test.is;
    const title = tag ? PART_TAGS.get(tag) : isName(cls[0]) ? withoutShared(titleOf(cls[0]), base) : undefined;

    return !title || base.endsWith(title) ? base : `${base} ${title}`;
  }

  return "has" in test ? `${base} with ${withoutShared(partTitle(test.has), base)}` : base;
}

const isIconOnly = (el: El, index: Index) =>
  index.leaves(el).length > 0 && index.leaves(el).every((d) => d.kind === "svg");

function baseName(key: Key, el: El, index: Index) {
  if ("slot" in key) return titleCase(key.slot);
  const named = el.cls.find((c) => NAMED.test(c)) ?? key.cls.find((c) => isName(c));
  const title = named && titleOf(named);

  if (title && !VAGUE.test(title)) return title;
  const role = PART_TAGS.get(el.tag) ?? nameOf({ ...el, cls: [] });

  if (role !== "Frame") return role;

  if (!paints(el)) return "Group";

  return el.box[3] <= BADGE_HEIGHT ? "Badge" : index.leaves(el).length > 2 ? "Card" : "Box";
}

function suggestFor(key: Key, els: El[], rules: Rules, index: Index) {
  const everyMatch = index.matching(key);
  const named = baseName(key, els[0], index);
  const base = named === "Button" && els.every((el) => isIconOnly(el, index)) ? "Icon Button" : named;
  const axes = axesOf(base, index);
  const classes = reusable(els, rules);
  const found: Found[] = [];

  const add = (parts: El[][], variant?: Variant, name?: string, when?: Test[]) => {
    const members = parts.flat().sort((a, b) => index.at.get(a)! - index.at.get(b)!);
    const tests = when ?? telling(members, without(everyMatch, members), index);

    if (tests)
      found.push({
        names: name ? [name] : namesFrom(base, tests, members, index),
        key,
        when: tests,
        variant,
        els: members,
      });

    return !!tests;
  };

  const solve = (parts: El[][]) => {
    if (parts.length < 2) return parts.length === 1 && add(parts);
    const variant = variantOf(parts, axes, index);

    return !!variant && add(parts, variant);
  };

  const misses = () => {
    const taken = found.flatMap((s) => s.els);

    return [...groupBy(without(els, taken), index.treeOf).values()].flatMap((alike): Miss[] => {
      const [main, ...others] = alike;

      for (const el of others) {
        const reason = reuseGap(main, el, rules);

        if (reason) return [{ name: base, els: alike, reason }];
      }

      return [];
    });
  };

  const styles = stylesIn(els, classes, base);

  if (styles && add(styles.parts, styles.variant)) return { found, misses: misses() };
  const states = statusesIn(classes, index);
  const rest = states ? classes.map((c) => without(c, states.flat())) : classes;

  if (states) {
    const cases = states.map(([el]) => ({ value: textIn(el), when: [{ text: [textIn(el)] }] }));
    const reads: Test = { text: cases.map((c) => c.value) };
    const own = everyMatch.filter((el) => holds(reads, el)).length === states.flat().length;
    add(states, { property: "Status", cases }, `${base} Status`, own ? [reads] : undefined);
  }

  const parts = rest.filter((c) => c.length > 1);

  if (parts.length && !solve(parts)) {
    const split = (of: (part: El[]) => string | boolean) => {
      const sides = [...groupBy(parts, of).values()];

      return sides.length > 1 ? sides : undefined;
    };

    const sides = split((p) => p[0].tag) ?? split((p) => labelOf(p) !== undefined) ?? [parts];

    for (const side of sides) if (side === parts || !solve(side)) for (const p of side) add([p]);
  }

  return { found, misses: misses() };
}

export function suggestComponents(root: El) {
  const index = indexOf(root);
  const sections = new Set(root.kind === "frame" ? [root, ...root.children] : [root]);
  const exact = new Map<string, Key | undefined>();

  const keyFor = (el: El) => {
    if (el.slot) return { slot: el.slot };
    const id = [el.tag, ...el.cls].join(" ");

    if (!exact.has(id)) exact.set(id, classKey(el, index) ?? exactKey(el, index));

    return exact.get(id);
  };

  const candidates = index.els.filter((el) => !sections.has(el) && canBeComponent(el, index));
  const keyed = candidates.map((el) => ({ el, key: keyFor(el) }));

  const heightOf = (els: El[]) => {
    const repeated = [...groupBy(els, index.treeOf).values()].filter((alike) => alike.length > 1).flat();

    return Math.max(...(repeated.length ? repeated : els).map(index.height));
  };

  const groups = [...groupBy(keyed, ({ key }) => key && JSON.stringify(key)).values()]
    .flatMap((group) => {
      const [{ key }] = group;
      const els = group.map(({ el }) => el);

      return key && els.length > 1 ? [{ key, els, height: heightOf(els) }] : [];
    })
    .sort((a, b) => a.height - b.height);

  let suggestions: Found[] = [];
  let checked = rulesFor(root, suggestions);
  const misses: Miss[] = [];

  const accept = (wanted: Found[]) => {
    try {
      const next = rulesFor(root, wanted);

      if (next.gaps.some((n) => n)) return false;
      suggestions = wanted;
      checked = next;

      return true;
    } catch {
      return false;
    }
  };

  for (const { key, els } of groups) {
    const { found, misses: missed } = suggestFor(key, els, checked.rules, index);
    misses.push(...missed);

    if (!accept([...suggestions, ...found])) for (const s of found) accept([...suggestions, s]);
  }

  for (const s of [...suggestions].reverse()) {
    if (s.els.some((el) => CONTROL.test(el.tag) || paints(el))) continue;
    const inside = new Set<El>();

    for (const other of suggestions)
      if (other !== s) for (const el of other.els) walk(el, (d) => d !== el && inside.add(d));

    if (s.els.every((el) => inside.has(el))) accept(without(suggestions, [s]));
  }

  const taken = new Set(["Icons"]);

  const free = (names: string[]) => {
    const [name, ...others] = names.map((n) => n.replace(/\//g, " "));
    const open = [name, ...others].find((n) => !taken.has(n));

    if (open) return open;
    let n = 2;

    while (taken.has(`${name} ${n}`)) n++;

    return `${name} ${n}`;
  };

  const named = [...suggestions]
    .sort((a, b) => index.at.get(a.els[0])! - index.at.get(b.els[0])!)
    .map(({ names, ...s }): Suggestion => {
      const name = free(names);
      taken.add(name);

      return { name, ...s };
    });

  return { suggestions: named, misses };
}
