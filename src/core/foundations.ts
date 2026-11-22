// Derives a Theme from a captured page: color variables from its tokens, text styles from its runs,
// elevations from its shadows, and an icon set from its SVGs. Pure: no Figma calls.
import { hexOf, parseColor, shadowOf } from "./css";
import type { ElevationSpec, IconSpec, TextStyleSpec, Theme } from "./kit";
import { textRole, titleCase } from "./naming";
import { walk, type El, type Run, type SvgEl } from "./snapshot";
import type { ImportSpec } from "./spec";

const WEIGHTS: Record<number, string> = { 100: "Thin", 200: "Extra Light", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semi Bold", 700: "Bold", 800: "Extra Bold", 900: "Black" };

/** The conventional style name for a run's weight and slant, such as "Semi Bold Italic". */
export const fontStyle = (r: Run) => (r.italic ? `${r.weight === 400 ? "" : `${WEIGHTS[r.weight]} `}Italic` : WEIGHTS[r.weight] ?? "Regular");
/** Runs with the same key share a text style. */
export const typeKey = (r: Run) => [r.weight, r.size, r.lineHeight, r.letterSpacing, r.upper, r.italic].join("|");
/** Runs with the same key look the same, so they merge into one range. */
export const runKey = (r: Run) => `${typeKey(r)}|${r.color}|${r.underline}`;

export const svgInner = (svg: string) => svg.replace(/^<svg[^>]*>|<\/svg>$/g, "");
/** Markup with size and color stripped, so one icon drawn at two sizes or colors dedupes. */
export const iconKey = (el: SvgEl) => svgInner(el.svg).replace(/ (stroke|fill|style|color)="[^"]*"/g, "");
export const svgColor = (el: SvgEl) => el.svg.match(/stroke="(rgba?\([^)]+\)|#\w+)"/)?.[1] ?? el.svg.match(/fill="(rgba?\([^)]+\)|#\w+)"/)?.[1] ?? "rgb(0, 0, 0)";
export const viewBox = (el: SvgEl) => el.svg.match(/viewBox="([^"]+)"/)?.[1] ?? `0 0 ${el.box[2]} ${el.box[3]}`;
/** Shapes painted by fill alone, such as a logo, rather than a stroked line icon. */
export const filled = (el: SvgEl) => !/stroke="(rgb|#)/.test(el.svg);
export const strokeWidth = (el: SvgEl) => parseFloat(el.svg.match(/stroke-width="([\d.]+)"/)?.[1] ?? "2");

export type PaintUse = "fill" | "text" | "stroke";

/**
 * Color variables from `:root` tokens. A token declared as var(--other) becomes an alias variable, and the tokens
 * aliases point at are filed under palette/. Tokens with transparency get no variable.
 */
export function colorTokens(tokens: Record<string, string>) {
  /** Follows var() references to the token that holds a color. A reference to an undeclared token, or a loop, ends the chain. */
  const targetOf = (name: string, seen = new Set<string>()): string => {
    const ref = tokens[name]?.match(/^var\(--([\w-]+)\)$/)?.[1];
    return ref && ref in tokens && !seen.has(ref) ? targetOf(ref, seen.add(name)) : name;
  };
  const aliased = new Set(Object.keys(tokens).filter((n) => targetOf(n) !== n).map((n) => targetOf(n)));
  const varName = (name: string) => (aliased.has(name) ? `palette/${name}` : name);
  const colors: Record<string, string> = {};
  const colorAliases: Record<string, string> = {};
  for (const name of Object.keys(tokens)) {
    const c = parseColor(tokens[targetOf(name)]);
    if (!c || c.a !== 1) continue;
    colors[varName(name)] = hexOf(c);
    if (targetOf(name) !== name) colorAliases[name] = varName(targetOf(name));
  }
  const tokensByHex = new Map<string, string[]>();
  for (const [name, hex] of Object.entries(colors)) tokensByHex.set(hex, [...(tokensByHex.get(hex) ?? []), name]);
  /** The variable of `declared`, the token the page set the paint with, when it holds `hex`. */
  const declaredFor = (hex: string, declared?: string) => (declared && colors[varName(declared)] === hex ? varName(declared) : undefined);
  /**
   * The token the page set the paint with, when the capture recorded it. Otherwise picks among tokens that share a color by where the
   * paint goes: text prefers a "foreground" token, strokes a "border" or "ring" token, and fills avoid both. Semantic aliases win
   * over the palette entries they point at.
   */
  const tokenFor = (hex: string, use: PaintUse = "fill", declared?: string) => {
    const names = tokensByHex.get(hex);
    if (!names) return;
    const known = declaredFor(hex, declared);
    if (known) return known;
    const hint = { text: /foreground/, stroke: /border|ring/, fill: /^$/ }[use];
    const fits = names.filter((n) => hint.test(n));
    const pool = fits.length ? fits : use === "fill" ? names.filter((n) => !/foreground|border|ring/.test(n)) : names;
    const candidates = pool.length ? pool : names;
    return candidates.find((n) => n in colorAliases) ?? candidates[0];
  };
  /** Every token of `hex` when `tokenFor` had to guess among several, because `declared` names none of them. */
  const guessedAmong = (hex: string, declared?: string) => {
    const names = tokensByHex.get(hex) ?? [];
    return names.length > 1 && !declaredFor(hex, declared) ? names : [];
  };
  return { colors, colorAliases, tokenFor, guessedAmong };
}

const ROLE_ORDER = ["Heading", "Body", "Eyebrow", "Label", "Button", "Link", "Text"];

/**
 * The theme a page implies, with the lookups the importer needs to apply it. `root` is the normalized tree, and
 * `styleOf` gives a run's style name in `font`.
 */
export function foundationsOf(spec: ImportSpec, root: El, font: string, styleOf: (r: Run) => string) {
  const { colors, colorAliases, tokenFor, guessedAmong } = colorTokens(spec.snapshot.tokens);

  const typeRuns = new Map<string, { run: Run; roles: Map<string, number> }>();
  const shadows = new Map<string, ElevationSpec>();
  /** By icon key. */
  const icons = new Map<string, { name: string; el: SvgEl }>();
  const iconNames = new Set<string>();
  walk(root, (el, parent, context) => {
    if (el.kind === "text") {
      for (const r of el.runs) {
        const entry = typeRuns.get(typeKey(r)) ?? { run: r, roles: new Map() };
        const role = textRole(el, parent, r);
        entry.roles.set(role, (entry.roles.get(role) ?? 0) + 1);
        typeRuns.set(typeKey(r), entry);
      }
    }
    const shadow = shadowOf(el.style.shadow);
    if (shadow && !shadows.has(el.style.shadow)) {
      const { color: c, y, radius } = shadow;
      shadows.set(el.style.shadow, { name: "", color: tokenFor(hexOf(c)) ?? { r: c.r, g: c.g, b: c.b }, alpha: c.a, y, radius });
    }
    if (el.kind === "svg" && !icons.has(iconKey(el))) {
      const key = iconKey(el);
      const base = Object.entries(spec.icons ?? {}).find(([fragment]) => key.includes(fragment))?.[1] ?? (titleCase(context.split("__").pop()!) || "Icon");
      let name = base;
      for (let i = 2; iconNames.has(name); i++) name = `${base} ${i}`;
      iconNames.add(name);
      icons.set(key, { name, el });
    }
  });

  // A style takes the role most of its runs play, and is named "Role/size style".
  const typeEntries = [...typeRuns.values()]
    .map(({ run, roles }) => ({ run, role: [...roles].sort((a, b) => b[1] - a[1] || ROLE_ORDER.indexOf(a[0]) - ROLE_ORDER.indexOf(b[0]))[0][0] }))
    .sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || b.run.size - a.run.size || a.run.weight - b.run.weight || a.run.lineHeight - b.run.lineHeight);
  const textStyles: Record<string, TextStyleSpec> = {};
  /** Text style name by type key. */
  const textStyleNames = new Map<string, string>();
  for (const { run, role } of typeEntries) {
    const base = `${role}/${+run.size.toFixed(2)} ${styleOf(run)}`;
    let name = base;
    for (let i = 2; name in textStyles; i++) name = `${base} ${i}`;
    textStyles[name] = { size: run.size, line: run.lineHeight, style: styleOf(run), tracking: (run.letterSpacing / run.size) * 100, case: run.upper ? "UPPER" : undefined };
    textStyleNames.set(typeKey(run), name);
  }

  // Keyed by the CSS shadow, numbered from the tightest blur.
  const elevations: Record<string, ElevationSpec> = {};
  [...shadows.entries()].sort((a, b) => a[1].radius - b[1].radius).forEach(([css, e], i) => {
    e.name = `Elevation/${i + 1}`;
    elevations[css] = e;
  });

  const iconColorCounts = new Map<string, number>();
  const themeIcons: Record<string, IconSpec> = {};
  const svgs: Record<string, string> = {};
  let rawIconColor: RGB | undefined;
  for (const { name, el } of icons.values()) {
    const solid = filled(el);
    themeIcons[name] = { svg: name, filled: solid };
    // A filled shape keeps its own aspect ratio; a line icon is drawn on the usual 24px square.
    const [w, h] = solid ? [el.box[2], el.box[3]] : [24, 24];
    const paint = solid ? `fill="#000000" stroke="none"` : `fill="none" stroke="#000000"`;
    svgs[name] = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${viewBox(el)}" ${paint}>${svgInner(el.svg).replace(/ (stroke|fill)="(?!none)[^"]*"/g, "")}</svg>`;
    const { r, g, b } = parseColor(svgColor(el)) ?? { r: 0, g: 0, b: 0 };
    rawIconColor ??= { r, g, b };
    const token = tokenFor(hexOf({ r, g, b }), "text", el.vars?.[svgColor(el)]);
    if (token) iconColorCounts.set(token, (iconColorCounts.get(token) ?? 0) + 1);
  }
  // A page with no color tokens draws its icons in the first icon's own color.
  const iconColor = [...iconColorCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? Object.keys(colors)[0] ?? rawIconColor ?? { r: 0, g: 0, b: 0 };

  const theme: Theme = {
    font, colors, colorAliases, spacing: spec.spacing ?? {}, radii: spec.radii ?? {}, textStyles, elevations,
    icons: themeIcons, iconColor, iconLibrary: spec.name, svgs, images: spec.images,
  };
  return { theme, tokenFor, guessedAmong, textStyleNames, iconNames: new Map([...icons].map(([key, { name }]) => [key, name])) };
}
