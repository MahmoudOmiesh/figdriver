import { isSimpleIcon } from "./foundations";
import { layoutOf, type Layout, type Parent, type Sizing } from "./layout";
import { selectorOf, truncateList, type El, type FrameEl } from "./snapshot";
import type { Assigned, ComponentRule } from "./spec";

type Rules = { assignments: Map<El, Assigned>; mains: Map<ComponentRule, Map<string, El>> };

type Keyed = Layout[keyof Layout] | Sizing;

/** Whole pixels: layout inference leaves sub-pixel noise, such as a 0.01px padding, that no one can see. */
const key = (v: Keyed | Keyed[]) => JSON.stringify(v, (_, x) => (Number.isFinite(x) ? Math.round(x) : x));

function placeKey(el: El, l: Layout) {
  const { w, h } = l.place;

  return key([
    l.place,
    l.maxWidth,
    l.minHeight,
    l.rotation,
    w === "FIXED" ? el.box[2] : w,
    h === "FIXED" ? el.box[3] : h,
  ]);
}

/** Whether a rule's BOOLEAN properties can hide `el`, a layer of its main. */
export const optionalIn = (rule: ComponentRule | undefined) => (el: El, parent: El) =>
  Object.values(rule?.booleans ?? {}).some((match) => match(el, parent));

/**
 * Which child of `w` stands for each child of `s`, or undefined for an optional child `w` leaves out, which its instance hides. Gives
 * nothing when the children differ in any other way.
 */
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

/** The layer of `want` at `path` in `shown`, or nothing when an optional layer on the way is left out. */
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

const listed = (els: El[]) => `${els.length} (${truncateList(els.map(selectorOf), 6)})`;

/**
 * The first difference between `want` and an instance of the main built from `shown` that import.ts cannot override. Overrides carry
 * text, icons, paints, strokes, corners, opacity, effects, clipping and nested swaps; structure, layout, sizing and placement stay the main's.
 */
export function reuseGap(shown: El, want: El, rules: Rules): string | undefined {
  const mainOf = (a: Assigned) => rules.mains.get(a.rule)!.get(a.value)!;
  const optional = optionalIn(rules.assignments.get(want)?.rule);

  const compare = (s: El, w: El, sp?: Parent, wp?: Parent): string | undefined => {
    if (s === w) return;
    const at = (what: string) => `${selectorOf(w)} ${what}`;

    if (s.kind !== w.kind || s.tag !== w.tag)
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

    if ((sp || s.kind !== "frame") && placeKey(s, sl) !== placeKey(w, wl)) return at("has another size or position");

    // With an optional child hidden, a lone child leaves no gap to measure, and the gap the main has still holds.
    const lone = pairs.includes(undefined) && w.kind === "frame" && w.children.length < 2;
    const layoutKey = (c: Layout["container"]) => key(lone && c && c.mode !== "GRID" ? { ...c, gap: 0 } : c);

    if (layoutKey(sl.container) !== layoutKey(wl.container)) return at("has another auto layout");

    if (sp) {
      const sa = rules.assignments.get(s),
        wa = rules.assignments.get(w);

      if (sa?.rule !== wa?.rule) return at("is an instance of another component");

      if (sa && wa && sa.value !== wa.value && !reuseGap(mainOf(sa), s, rules)) return reuseGap(mainOf(wa), w, rules);
    }

    if (s.kind !== "frame" || w.kind !== "frame") return;
    const parentOf = (el: typeof s, l: Layout): Parent => ({ el, container: l.container!, w: l.place.w, h: l.place.h });

    for (const [i, c] of s.children.entries()) {
      const j = pairs[i];
      const gap = j === undefined ? undefined : compare(c, w.children[j], parentOf(s, sl), parentOf(w, wl));

      if (gap) return gap;
    }
  };

  return compare(shown, want);
}
