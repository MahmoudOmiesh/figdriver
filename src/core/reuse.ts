import { isSimpleIcon, mergeRuns, runKey } from "./foundations";
import {
  gridTextAlign,
  layerOrder,
  layoutOf,
  singleLine,
  type Layout,
  type Parent,
  type Sizing,
  type Track,
} from "./layout";
import { textName, textRoleName } from "./naming";
import { ownSize, selectorOf, textOf, truncateList, type El, type FrameEl, type SvgEl, type TextEl } from "./snapshot";
import type { Assigned, ComponentRule } from "./spec";

type Rules = { assignments: Map<El, Assigned>; mains: Map<ComponentRule, Map<string, El>> };

type Occurrences = { occurrences: Map<ComponentRule, { el: El; value: string }[]> };

const mainOf = (a: Assigned, rules: Rules) => rules.mains.get(a.rule)!.get(a.value)!;

const parentOf = (el: FrameEl, l: Layout): Parent => ({
  el,
  container: l.container!,
  flow: l.flow,
  w: l.place.w,
  h: l.place.h,
});

type Keyed = Layout[keyof Layout] | Sizing;

const key = (v: Keyed | Keyed[]) => JSON.stringify(v, (_, x) => (Number.isFinite(x) ? Math.round(x) : x));

function placeKey(el: El, l: Layout, parent?: Parent) {
  const cell = l.place.positioning === "AUTO" ? l.place.cell : undefined;
  const align = cell && parent && gridTextAlign(el, parent);
  const place = cell && align ? { ...l.place, w: "FILL" as const, cell: { ...cell, h: align } } : l.place;
  const { w, h } = place;
  const [ew, eh] = ownSize(el);

  return key([place, l.maxWidth, l.minHeight, l.rotation, w === "FIXED" ? ew : w, h === "FIXED" ? eh : h]);
}

export const optionalIn = (rule: ComponentRule | undefined) => (el: El, parent: El) =>
  Object.values(rule?.booleans ?? {}).some((match) => match(el, parent));

export function childPairs(s: FrameEl, w: FrameEl, optional: (el: El, parent: El) => boolean) {
  if (s.children.length === w.children.length) return s.children.map((_, i) => i);
  const out: (number | undefined)[] = [];
  let j = 0;

  for (const c of s.children) {
    const n = w.children[j];

    if (n && n.kind === c.kind && n.tag === c.tag && (!optional(c, s) || optional(n, w))) out.push(j++);
    else if (optional(c, s)) out.push(undefined);
    else return;
  }

  return j === w.children.length ? out : undefined;
}

export function counterpart(shown: El, want: El, path: number[], optional: (el: El, parent: El) => boolean) {
  let s = shown,
    w = want;

  for (const i of path) {
    if (s.kind !== "frame" || w.kind !== "frame") return;
    const j = childPairs(s, w, optional)?.[i];

    if (j === undefined) return;
    s = s.children[i];
    w = w.children[j];
  }

  return w;
}

const LAYOUT_NAMES = new Map([
  ["main", "align"],
  ["cross", "align"],
  ["rowGap", "gap"],
  ["pad", "padding"],
  ["cols", "tracks"],
  ["rows", "tracks"],
]);

const sizesOf = (tracks: Track[]) =>
  tracks.map((t) => (t.type === "FLEX" ? `${t.fr}fr` : t.type === "HUG" ? "hug" : t.px));

const sides = (pad: number[]) => pad.map(Math.round).join(" ");

const comparable = (c: Layout["container"]) =>
  c?.mode === "GRID" ? { ...c, cols: sizesOf(c.cols), rows: sizesOf(c.rows) } : c;

function layoutChanges(s: Layout["container"], w: Layout["container"]) {
  if (s?.mode !== w?.mode) return "mode";
  const sf = new Map(Object.entries(comparable(s) ?? {}).map(([k, v]) => [k, key(v)]));
  const wf = new Map(Object.entries(comparable(w) ?? {}).map(([k, v]) => [k, key(v)]));
  const changed = [...new Set([...sf.keys(), ...wf.keys()])].filter((k) => sf.get(k) !== wf.get(k));

  const names = changed.map((k) =>
    k === "pad" && s && w ? `padding ${sides(w.pad)}, the main has ${sides(s.pad)}` : (LAYOUT_NAMES.get(k) ?? k),
  );

  return [...new Set(names)].join(", ");
}

const listed = (els: El[]) => `${els.length} (${truncateList(els.map(selectorOf), 6)})`;

export function reuseGap(shown: El, want: El, rules: Rules): string | undefined {
  const optional = optionalIn(rules.assignments.get(want)?.rule);

  const compare = (s: El, w: El, sp?: Parent, wp?: Parent): string | undefined => {
    if (s === w) return;
    const at = (what: string) => `${selectorOf(w)} ${what}`;

    if (s.kind !== w.kind || (sp && s.tag !== w.tag))
      return at(`is ${w.kind} <${w.tag}> where the main has ${s.kind} <${s.tag}>`);

    let pairs: (number | undefined)[] = [];

    if (s.kind === "frame" && w.kind === "frame") {
      const found = childPairs(s, w, optional);

      if (!found) return at(`has other children: the main has ${listed(s.children)}, this has ${listed(w.children)}`);
      pairs = found;
    }

    if (s.kind === "svg" && w.kind === "svg" && s.svg !== w.svg && !(isSimpleIcon(s) && isSimpleIcon(w)))
      return at("draws another SVG, and an instance can swap only icons");

    const sl = layoutOf(s, sp),
      wl = layoutOf(w, wp);

    if ((sp || s.kind !== "frame") && placeKey(s, sl, sp) !== placeKey(w, wl, wp))
      return at("has another size or position");

    if (s.kind === "text" && w.kind === "text" && sl.place.w === "HUG" && !singleLine(w) && singleLine(s))
      return at("wraps onto more lines than the main");

    const lone = pairs.includes(undefined) && w.kind === "frame" && w.children.length < 2;
    const flat = (c: Layout["container"]) => (lone && c && c.mode !== "GRID" ? { ...c, gap: 0 } : c);
    const changed = layoutChanges(flat(sl.container), flat(wl.container));

    if (changed) return at(`has another auto layout (${changed})`);

    if (sp) {
      const sa = rules.assignments.get(s),
        wa = rules.assignments.get(w);

      if (sa?.rule !== wa?.rule) return at("is an instance of another component");

      if (sa && wa && sa.value !== wa.value && !reuseGap(mainOf(sa, rules), s, rules))
        return reuseGap(mainOf(wa, rules), w, rules);
    }

    if (s.kind !== "frame" || w.kind !== "frame") return;

    for (const [i, c] of s.children.entries()) {
      const j = pairs[i];
      const gap = j === undefined ? undefined : compare(c, w.children[j], parentOf(s, sl), parentOf(w, wl));

      if (gap) return gap;
    }
  };

  return compare(shown, want);
}

export type NamedLayer = { el: TextEl | SvgEl; name: string; path: number[] };

type NameOfText = (el: TextEl, parent: El | undefined) => string;

const slotName: NameOfText = (el, parent) => textName(el, parent, true);

export function namedLayers(main: El, rules: Rules): NamedLayer[] {
  const rule = rules.assignments.get(main)?.rule;
  const wanted = Object.keys(rule?.text ?? {});

  if (!rule || !wanted.length) return layersNamed(main, rules, slotName);
  const mains = [...rules.mains.get(rule)!.values()];

  const holdsAll = (nameOfText: NameOfText) => {
    const layers = mains.flatMap((m) => layersNamed(m, rules, nameOfText));

    return wanted.every((name) => layers.some((l) => l.el.kind === "text" && l.name === name));
  };

  const fromV1 = !holdsAll(slotName) && holdsAll(textRoleName);

  return layersNamed(main, rules, fromV1 ? textRoleName : slotName);
}

function layersNamed(main: El, rules: Rules, nameOfText: NameOfText): NamedLayer[] {
  const taken = new Set<string>();
  const out: NamedLayer[] = [];

  const visit = (el: El, parent: Parent | undefined, path: number[]) => {
    const nested = el === main ? undefined : rules.assignments.get(el);

    if (nested && !reuseGap(mainOf(nested, rules), el, rules)) return;

    if (el.kind === "text" || (el.kind === "svg" && isSimpleIcon(el))) {
      const base = el.kind === "text" ? nameOfText(el, parent?.el) : "Icon";
      let name = base;

      for (let i = 2; taken.has(name); i++) name = `${base} ${i}`;
      taken.add(name);
      out.push({ el, name, path });
    }

    if (el.kind !== "frame") return;
    const self = parentOf(el, layoutOf(el, parent));
    const free = el.children.map((c) => layoutOf(c, self).place.positioning === "ABSOLUTE");
    const movable = (i: number) => self.container.mode === "GRID" || free[i];

    for (const i of layerOrder(el.children, movable, /flex|grid/.test(el.style.display)))
      visit(el.children[i], self, [...path, i]);
  };

  visit(main, undefined, []);

  return out;
}

export type TextDefault = { el: TextEl; layer: string; property: string; text: string };

const oneStyle = (el: TextEl) => new Set(mergeRuns(el.runs).map((r) => runKey({ ...r, href: undefined }))).size < 2;

export function textDefaults(rule: ComponentRule, rules: Rules & Occurrences): Map<string, TextDefault[]> {
  const mains = [...rules.mains.get(rule)!];
  const optional = optionalIn(rule);

  const uses = mains.flatMap(([value, main]) =>
    namedLayers(main, rules).flatMap(({ el, name, path }) =>
      el.kind === "text" && oneStyle(el) ? [{ value, main, el, name, path, text: textOf(el) }] : [],
    ),
  );

  const byName = new Map<string, typeof uses>();

  for (const u of uses) byName.set(u.name, [...(byName.get(u.name) ?? []), u]);

  const labelsVariant = (same: typeof uses) => {
    if (new Set(same.map((u) => u.text)).size < 2) return false;

    const shown = same.map(({ value, main, path }) =>
      rules.occurrences.get(rule)!.flatMap((o) => {
        const layer = o.value === value ? counterpart(main, o.el, path, optional) : undefined;

        return layer?.kind === "text" ? [textOf(layer)] : [];
      }),
    );

    return shown.every((texts) => new Set(texts).size === 1) && shown.filter((texts) => texts.length > 1).length > 1;
  };

  const own = new Set(
    [...byName].flatMap(([name, same]) => (rule.text?.[name] === undefined && labelsVariant(same) ? [name] : [])),
  );

  const lowered = [...own].map((name) => name.toLowerCase());

  const suffix = (name: string) =>
    lowered.filter((l) => l === name.toLowerCase()).length > 1 ? name : name.toLowerCase();

  const defaultOf = ({ value, el, name, text }: (typeof uses)[number]): TextDefault =>
    own.has(name)
      ? { el, layer: name, property: `${value} ${suffix(name)}`, text }
      : { el, layer: name, property: name, text: rule.text?.[name] ?? byName.get(name)![0].text };

  return new Map(mains.map(([value]) => [value, uses.flatMap((u) => (u.value === value ? [defaultOf(u)] : []))]));
}
