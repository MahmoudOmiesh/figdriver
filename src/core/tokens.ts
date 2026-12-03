import { rgb } from "./css";
import type { TokenImportPlan, TokenImportVariable } from "./protocol";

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

type Existing = { name: string; type: string; web?: string };

/**
 * The planned variables a token import upserts, each with the variable of its collection (`own`) it updates, and a warning for each it
 * leaves out because its match has another type. The live import and `--dry-run` share it, so the preview matches what Figma does.
 */
export function upsertsOf<T extends Existing>(plan: TokenImportPlan, own: T[]) {
  const upserts: { planned: TokenImportVariable; match?: T }[] = [];
  const warnings: string[] = [];

  for (const planned of plan.variables) {
    const match = matchVariable(planned, own);

    if (match && match.type !== planned.type)
      warnings.push(`${planned.name} is left out: ${plan.collection}/${match.name} is a ${match.type} variable.`);
    else upserts.push({ planned, match });
  }

  return { upserts, warnings };
}

/**
 * The variable an alias of `type` binds to: the upserted one of its name, else one the file already holds. Nothing when neither holds
 * one, as when its target was left out for a type clash.
 */
export function aliasTarget<U extends Existing, L extends Existing>(
  alias: string,
  type: string,
  upserted: Map<string, U>,
  local: L[],
) {
  const own = upserted.get(alias);

  return own?.type === type ? own : local.find((v) => v.name === alias && v.type === type);
}

/** The warning for an alias `aliasTarget` finds no variable for. */
export const unboundAlias = (name: string, mode: string, alias: string) =>
  `${name} keeps its ${mode} value: it aliases ${alias}, which neither the tokens file nor this Figma file holds.`;

/** #rrggbb or #rrggbbaa as Figma's 0–1 channels. */
export const rgbaOf = (hex: string) => ({ ...rgb(hex), a: hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1 });
