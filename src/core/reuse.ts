// Pure: whether an occurrence can be drawn as an instance of a main built from another, given what an instance override carries.
import { layoutOf, type Layout, type Parent, type Sizing } from "./layout";
import { selectorOf, type El } from "./snapshot";
import type { Assigned, ComponentRule } from "./spec";

type Rules = { assignments: Map<El, Assigned>; mains: Map<ComponentRule, Map<string, El>> };

type Keyed = Layout[keyof Layout] | Sizing;

/** Whole pixels: layout inference leaves sub-pixel noise, such as a 0.01px padding, that no one can see. */
const key = (v: Keyed | Keyed[]) => JSON.stringify(v, (_, x) => (Number.isFinite(x) ? Math.round(x) : x));

/** How a node sits in its parent: the part of its layout an instance cannot override. A FIXED axis keeps its size. */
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

/**
 * The first difference between `want` and an instance of the main built from `shown` that import.ts cannot override. Overrides carry
 * text, icons, paints, strokes, corners, opacity, effects, clipping and nested swaps; structure, layout, sizing and placement stay the main's.
 */
export function reuseGap(shown: El, want: El, rules: Rules): string | undefined {
  const mainOf = (a: Assigned) => rules.mains.get(a.rule)!.get(a.value)!;

  const compare = (s: El, w: El, sp?: Parent, wp?: Parent): string | undefined => {
    if (s === w) return;
    const at = (what: string) => `${selectorOf(w)} ${what}`;

    if (
      s.kind !== w.kind ||
      s.tag !== w.tag ||
      (s.kind === "frame" && w.kind === "frame" && s.children.length !== w.children.length)
    )
      return at("has other children");

    const sl = layoutOf(s, sp),
      wl = layoutOf(w, wp);

    if ((sp || s.kind !== "frame") && placeKey(s, sl) !== placeKey(w, wl)) return at("has another size or position");

    if (key(sl.container) !== key(wl.container)) return at("has another auto layout");

    if (sp) {
      const sa = rules.assignments.get(s),
        wa = rules.assignments.get(w);

      if (sa?.rule !== wa?.rule) return at("is an instance of another component");

      if (sa && wa && sa.value !== wa.value && !reuseGap(mainOf(sa), s, rules)) return reuseGap(mainOf(wa), w, rules);
    }

    if (s.kind !== "frame" || w.kind !== "frame") return;
    const parentOf = (el: typeof s, l: Layout): Parent => ({ el, container: l.container!, w: l.place.w, h: l.place.h });

    for (const [i, c] of s.children.entries()) {
      const gap = compare(c, w.children[i], parentOf(s, sl), parentOf(w, wl));

      if (gap) return gap;
    }
  };

  return compare(shown, want);
}
