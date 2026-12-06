import { hexOf, parseColor, shadowsOf, type RGB } from "./css";
import { textRole, titleCase } from "./naming";
import { walk, type El, type Run, type SvgEl } from "./snapshot";
import type { ImportSpec } from "./spec";

export type TextStyleSpec = {
  /** The family, when a run sets one other than the page's main family, which takes the spec's `font`. */
  family?: string;
  size: number;
  line: number;
  style: string;
  tracking?: number;
  case?: "ORIGINAL" | "UPPER" | "LOWER" | "TITLE" | "SMALL_CAPS" | "SMALL_CAPS_FORCED";
};

export type ColorRef = { token: string } | RGB;

export type ShadowLayer = {
  type: "DROP_SHADOW" | "INNER_SHADOW";
  color: ColorRef;
  alpha: number;
  x: number;
  y: number;
  radius: number;
  spread: number;
};

/** One effect style: every layer of a `box-shadow`, outer and inset, in CSS order. */
export type ElevationSpec = { name: string; shadows: ShadowLayer[] };

export type IconSpec = { svg: string; filled: boolean };

export type Theme = {
  font: string;
  colors: Record<string, string>;
  colorAliases: Record<string, string>;
  /** The `--name` each color variable came from, for its WEB code syntax. */
  cssNames: Record<string, string>;
  /** Color values by mode name, for the variables a mode changes, from the snapshot's `themes`. */
  colorModes: Record<string, Record<string, string>>;
  spacing: Record<string, number>;
  radii: Record<string, number>;
  textStyles: Record<string, TextStyleSpec>;
  elevations: Record<string, ElevationSpec>;
  icons: Record<string, IconSpec>;
  iconColor: ColorRef;
  iconLibrary: string;
  svgs: Record<string, string>;
  images: Record<string, string>;
};

const WEIGHTS = new Map([
  [100, "Thin"],
  [200, "Extra Light"],
  [300, "Light"],
  [400, "Regular"],
  [500, "Medium"],
  [600, "Semi Bold"],
  [700, "Bold"],
  [800, "Extra Bold"],
  [900, "Black"],
]);

export const fontStyle = (r: Run) =>
  r.italic ? `${r.weight === 400 ? "" : `${WEIGHTS.get(r.weight)} `}Italic` : (WEIGHTS.get(r.weight) ?? "Regular");

export const typeKey = (r: Run) =>
  [r.weight, r.size, r.lineHeight, r.letterSpacing, r.upper, r.italic, r.fontFamily ?? ""].join("|");

export const runKey = (r: Run) => `${typeKey(r)}|${r.color}|${r.underline}|${!!r.strike}|${r.href ?? ""}`;

export const svgInner = (svg: string) => svg.replace(/^<svg[^>]*>|<\/svg>$/g, "");

export const iconKey = (el: SvgEl) => svgInner(el.svg).replace(/ (stroke|fill|style|color)="[^"]*"/g, "");

const svgPaint = (svg: string, attr: "stroke" | "fill") => {
  for (const [, value] of svg.matchAll(new RegExp(` ${attr}="([^"]*)"`, "g"))) {
    if (value === "none" || value === "transparent") continue;
    const c = parseColor(value);

    if (c && c.a > 0) return value;
  }
};

export const svgColor = (el: SvgEl) => svgPaint(el.svg, "stroke") ?? svgPaint(el.svg, "fill") ?? "rgb(0, 0, 0)";

export const viewBox = (el: SvgEl) => el.svg.match(/viewBox="([^"]+)"/)?.[1] ?? `0 0 ${el.box[2]} ${el.box[3]}`;

const PAINT = / (?:fill|stroke)="([^"]*)"/g;

/**
 * A small one-color drawing, which becomes a recolorable icon component. Anything else, such as a logo, a chart or an illustration,
 * keeps its own colors as a vector frame.
 */
export function isSimpleIcon(el: SvgEl) {
  if (el.box[2] > 64 || el.box[3] > 64 || /<(defs|linearGradient|radialGradient|text|image|filter)\b/.test(el.svg))
    return false;
  const paints = new Set<string>();

  for (const [, value] of el.svg.matchAll(PAINT)) {
    if (value === "none" || value === "transparent") continue;
    const c = parseColor(value);

    if (!c) return false;

    if (c.a > 0) paints.add(`${hexOf(c)} ${c.a}`);
  }

  return paints.size <= 1;
}

export const filled = (el: SvgEl) => !svgPaint(el.svg, "stroke");
export const strokeWidth = (el: SvgEl) => parseFloat(el.svg.match(/stroke-width="([\d.]+)"/)?.[1] ?? "2");

export type PaintUse = "fill" | "text" | "stroke";

/** The token a `var(--name)` chain ends at, or `name` itself when it holds a value. A loop or a missing token ends the chain. */
function targetIn(tokens: Record<string, string>, name: string, seen = new Set<string>()): string {
  const ref = tokens[name]?.match(/^var\(--([\w-]+)\)$/)?.[1];

  return ref && ref in tokens && !seen.has(ref) ? targetIn(tokens, ref, seen.add(name)) : name;
}

const opaqueHex = (css: string | undefined) => {
  const c = css === undefined ? undefined : parseColor(css);

  return c && c.a === 1 ? hexOf(c) : undefined;
};

export function colorTokens(tokens: Record<string, string>) {
  const targetOf = (name: string) => targetIn(tokens, name);

  const aliased = new Set(
    Object.keys(tokens)
      .filter((n) => targetOf(n) !== n)
      .map((n) => targetOf(n)),
  );

  const varName = (name: string) => (aliased.has(name) ? `palette/${name}` : name);
  const colors: Record<string, string> = {};
  const colorAliases: Record<string, string> = {};
  const cssNames: Record<string, string> = {};

  for (const name of Object.keys(tokens)) {
    const hex = opaqueHex(tokens[targetOf(name)]);

    if (!hex) continue;
    colors[varName(name)] = hex;
    cssNames[varName(name)] = name;

    if (targetOf(name) !== name) colorAliases[name] = varName(targetOf(name));
  }

  const tokensByHex = new Map<string, string[]>();

  for (const [name, hex] of Object.entries(colors)) tokensByHex.set(hex, [...(tokensByHex.get(hex) ?? []), name]);

  const declaredFor = (hex: string, declared?: string) =>
    declared && colors[varName(declared)] === hex ? varName(declared) : undefined;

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

  const guessedAmong = (hex: string, declared?: string) => {
    const names = tokensByHex.get(hex) ?? [];

    return names.length > 1 && !declaredFor(hex, declared) ? names : [];
  };

  return { colors, colorAliases, cssNames, tokenFor, guessedAmong };
}

/**
 * Each mode's color values, for the variables it changes. A mode that changes an alias's target the same way leaves the alias alone,
 * since the alias follows its target into the mode.
 */
export function colorModesOf(
  tokens: Record<string, string>,
  themes: Record<string, Record<string, string>>,
  { colors, colorAliases, cssNames }: Pick<ReturnType<typeof colorTokens>, "colors" | "colorAliases" | "cssNames">,
) {
  const modes: Record<string, Record<string, string>> = {};

  for (const [mode, overrides] of Object.entries(themes)) {
    const merged = { ...tokens, ...overrides };
    const hexIn = (name: string) => opaqueHex(merged[targetIn(merged, name)]);
    const values: Record<string, string> = {};

    for (const [v, css] of Object.entries(cssNames)) {
      const hex = hexIn(css);
      const target = colorAliases[v];

      if (!hex || hex === colors[v] || (target && hexIn(cssNames[target]) === hex)) continue;
      values[v] = hex;
    }

    if (Object.keys(values).length) modes[mode] = values;
  }

  return modes;
}

/** The family most of the page's text is set in, by characters. The spec's `font` takes its place. */
function mainFamily(root: El) {
  const chars = new Map<string, number>();
  walk(root, (el) => {
    if (el.kind === "text")
      for (const r of el.runs)
        if (r.fontFamily) chars.set(r.fontFamily, (chars.get(r.fontFamily) ?? 0) + r.text.length);
  });

  return [...chars].sort((a, b) => b[1] - a[1])[0]?.[0];
}

const ROLE_ORDER = ["Heading", "Body", "Eyebrow", "Label", "Button", "Link", "Text"];

/**
 * `styleOf` names a run's weight and slant in a family's own style names. `available` says whether Figma has a family; a run in one it
 * lacks is set in `font`, and the family is listed in `missingFamilies`.
 */
export function foundationsOf(
  spec: ImportSpec,
  root: El,
  font: string,
  styleOf: (r: Run, family: string) => string,
  available: (family: string) => boolean = () => true,
) {
  const tokens = colorTokens(spec.snapshot.tokens);
  const { colors, colorAliases, cssNames, tokenFor, guessedAmong } = tokens;
  const main = mainFamily(root);
  const missingFamilies = new Set<string>();

  const familyOf = (r: Run) => {
    if (!r.fontFamily || r.fontFamily === main || r.fontFamily === font) return font;

    if (available(r.fontFamily)) return r.fontFamily;
    missingFamilies.add(r.fontFamily);

    return font;
  };

  const typeRuns = new Map<string, { run: Run; roles: Map<string, number> }>();
  const shadows = new Map<string, ElevationSpec>();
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

    const layers = shadows.has(el.style.shadow) ? [] : shadowsOf(el.style.shadow);

    if (layers.length) {
      shadows.set(el.style.shadow, {
        name: "",
        shadows: layers.map(({ color: c, ...layer }) => {
          const token = tokenFor(hexOf(c));

          return { ...layer, color: token === undefined ? { r: c.r, g: c.g, b: c.b } : { token }, alpha: c.a };
        }),
      });
    }

    if (el.kind === "svg" && isSimpleIcon(el) && !icons.has(iconKey(el))) {
      const key = iconKey(el);

      const base =
        Object.entries(spec.icons ?? {}).find(([fragment]) => key.includes(fragment))?.[1] ??
        (titleCase(context.split("__").pop()!) || "Icon");

      let name = base;

      for (let i = 2; iconNames.has(name); i++) name = `${base} ${i}`;
      iconNames.add(name);
      icons.set(key, { name, el });
    }
  });

  const typeEntries = [...typeRuns.values()]
    .map(({ run, roles }) => ({
      run,
      role: [...roles].sort((a, b) => b[1] - a[1] || ROLE_ORDER.indexOf(a[0]) - ROLE_ORDER.indexOf(b[0]))[0][0],
    }))
    .sort(
      (a, b) =>
        ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) ||
        b.run.size - a.run.size ||
        a.run.weight - b.run.weight ||
        a.run.lineHeight - b.run.lineHeight,
    );

  const textStyles: Record<string, TextStyleSpec> = {};
  const textStyleNames = new Map<string, string>();

  for (const { run, role } of typeEntries) {
    const family = familyOf(run);
    const style = styleOf(run, family);
    const base = `${role}/${+run.size.toFixed(2)} ${family === font ? "" : `${family} `}${style}`;
    let name = base;

    for (let i = 2; name in textStyles; i++) name = `${base} ${i}`;
    textStyles[name] = {
      family: family === font ? undefined : family,
      size: run.size,
      line: run.lineHeight,
      style,
      tracking: (run.letterSpacing / run.size) * 100,
      case: run.upper ? "UPPER" : undefined,
    };
    textStyleNames.set(typeKey(run), name);
  }

  const elevations: Record<string, ElevationSpec> = {};
  const widest = (e: ElevationSpec) => Math.max(...e.shadows.map((s) => s.radius));
  [...shadows.entries()]
    .sort((a, b) => widest(a[1]) - widest(b[1]))
    .forEach(([css, e], i) => {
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
    svgs[name] =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${viewBox(el)}" ${paint}>${svgInner(el.svg).replace(/ (stroke|fill)="(?!none)[^"]*"/g, "")}</svg>`;
    const { r, g, b } = parseColor(svgColor(el)) ?? { r: 0, g: 0, b: 0 };
    rawIconColor ??= { r, g, b };
    const token = tokenFor(hexOf({ r, g, b }), "text", el.vars?.[svgColor(el)]);

    if (token) iconColorCounts.set(token, (iconColorCounts.get(token) ?? 0) + 1);
  }

  const iconToken = [...iconColorCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? Object.keys(colors)[0];
  const iconColor = iconToken === undefined ? (rawIconColor ?? { r: 0, g: 0, b: 0 }) : { token: iconToken };

  const theme: Theme = {
    font,
    colors,
    colorAliases,
    cssNames,
    colorModes: colorModesOf(spec.snapshot.tokens, spec.snapshot.themes ?? {}, tokens),
    spacing: spec.spacing ?? {},
    radii: spec.radii ?? {},
    textStyles,
    elevations,
    icons: themeIcons,
    iconColor,
    iconLibrary: spec.name,
    svgs,
    images: spec.images,
  };

  return {
    theme,
    tokenFor,
    guessedAmong,
    textStyleNames,
    missingFamilies: [...missingFamilies],
    iconNames: new Map([...icons].map(([key, { name }]) => [key, name])),
  };
}

export type Foundations = ReturnType<typeof foundationsOf>;
