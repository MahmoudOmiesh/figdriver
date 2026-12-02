import type { TokenImportVariable } from "./protocol";

/** A variable name as a CSS custom property name: lowercase, with every run of other characters than letters, digits, `-` and `_` as `-`. */
export const cssSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

const CSS_NAME = /^(?:var\(\s*(--[\w-]+)\s*\)|(--[\w-]+))$/;

/** The custom property a variable exports as: the one its WEB code syntax names, else its slugged name. */
export function cssProperty(name: string, web?: string) {
  const named = web?.trim().match(CSS_NAME);

  return named ? (named[1] ?? named[2]) : `--${cssSlug(name)}`;
}

/** Mode names match whatever their case and punctuation, so `dark` from `[data-theme="dark"]` finds a `Dark` mode. */
export const modeKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * The existing variable an imported one updates: the one of its name, else, when the import names a CSS property, the one that exports
 * as that property, so a CSS export imports back onto the variables it came from.
 */
export function matchVariable<T extends { name: string; web?: string }>(planned: TokenImportVariable, existing: T[]) {
  const byName = existing.find((v) => v.name === planned.name);

  if (byName || planned.codeSyntaxWeb === undefined) return byName;
  const property = cssProperty(planned.name, planned.codeSyntaxWeb);

  return existing.find((v) => cssProperty(v.name, v.web) === property);
}

/** #rrggbb or #rrggbbaa as Figma's 0–1 channels. */
export const rgbaOf = (hex: string) => ({
  r: parseInt(hex.slice(1, 3), 16) / 255,
  g: parseInt(hex.slice(3, 5), 16) / 255,
  b: parseInt(hex.slice(5, 7), 16) / 255,
  a: hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1,
});
