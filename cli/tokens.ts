// A Figma file's color and number variables as CSS custom properties, for `d2f inspect --css`.
import type { Collection, Value } from "../src/read";

/** Lowercase, with each run of characters other than a-z, 0-9, - and _ as one dash: "Brand/Primary 500" gives "brand-primary-500". */
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");

/** Variables scoped only to these take bare numbers. Other numbers are pixels. */
const UNITLESS = new Set<VariableScope>(["FONT_WEIGHT", "OPACITY"]);

/**
 * One rule per mode: each collection's default mode under `:root`, any other under `[data-theme="<mode>"]`. A variable named
 * `a/b` becomes `--a-b`, and an alias becomes `var(--…)` of the variable it points to. Other variable types are left out.
 * `warnings` names the variables whose property another variable already took.
 */
export function cssOf(collections: Collection[]) {
  const rules = new Map<string, Map<string, string>>();
  const warnings: string[] = [];
  for (const c of collections) {
    c.modes.forEach((mode, i) => {
      const selector = i === 0 ? ":root" : `[data-theme="${slug(mode)}"]`;
      const rule = rules.get(selector) ?? rules.set(selector, new Map()).get(selector)!;
      for (const v of c.variables) {
        if (v.type !== "COLOR" && v.type !== "FLOAT") continue;
        const property = `--${slug(v.name)}`;
        if (rule.has(property)) {
          warnings.push(`${c.name}/${v.name} is left out of ${selector}: ${property} already holds another variable.`);
          continue;
        }
        const value: Value = v.values[mode];
        const unit = v.scopes?.length && v.scopes.every((s) => UNITLESS.has(s)) ? "" : "px";
        rule.set(property, typeof value === "object" ? `var(--${slug(value.alias)})` : typeof value === "number" ? `${value}${unit}` : String(value));
      }
    });
  }
  const css = [...rules].filter(([, rule]) => rule.size)
    .map(([selector, rule]) => `${selector} {\n${[...rule].map(([p, v]) => `  ${p}: ${v};`).join("\n")}\n}\n`).join("\n");
  return { css, warnings };
}
