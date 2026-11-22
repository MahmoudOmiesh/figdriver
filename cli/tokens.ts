// A Figma file's color and number variables as CSS custom properties, for `d2f inspect --css`.
import type { Collection, Value } from "../src/read";

/** Lowercase, with each run of characters other than a-z, 0-9, - and _ as one dash: "Brand/Primary 500" gives "brand-primary-500". */
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");

/** Variables scoped only to these take bare numbers. Other numbers are pixels. */
const UNITLESS = new Set<VariableScope>(["FONT_WEIGHT", "OPACITY"]);

type Variable = Collection["variables"][number];

/**
 * One rule per mode: each collection's default mode under `:root`, any other under `[data-theme="<mode>"]`. A variable named
 * `a/b` becomes `--a-b`, and an alias becomes `var(--…)` of the variable it points to. An alias to a variable the CSS does not
 * declare, such as a library's or a string, takes that variable's value when the file holds it, and is left out otherwise. Other
 * variable types are left out. `warnings` names the variables left out.
 */
export function cssOf(collections: Collection[]) {
  const rules = new Map<string, Map<string, string>>();
  const warnings: string[] = [];
  const aliases: { selector: string; property: string; label: string; target: string }[] = [];
  const byName = new Map<string, { v: Variable; mode: string }>();
  for (const c of collections) for (const v of c.variables) if (!byName.has(v.name)) byName.set(v.name, { v, mode: c.modes[0] });
  const text = (v: Variable, value: Exclude<Value, object>) =>
    typeof value === "number" ? `${value}${v.scopes?.length && v.scopes.every((s) => UNITLESS.has(s)) ? "" : "px"}` : String(value);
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
        if (typeof value === "object") aliases.push({ selector, property, label: `${c.name}/${v.name}`, target: value.alias });
        rule.set(property, typeof value === "object" ? `var(--${slug(value.alias)})` : text(v, value));
      }
    });
  }
  const declared = new Set([...rules.values()].flatMap((rule) => [...rule.keys()]));
  /** The value an alias chain ends at, in each target's default mode, when every link is a variable of this file. */
  const resolved = (name: string, seen = new Set<string>()): string | undefined => {
    const found = byName.get(name);
    if (!found || seen.has(name)) return;
    const value = found.v.values[found.mode];
    return typeof value === "object" ? resolved(value.alias, seen.add(name)) : text(found.v, value);
  };
  for (const { selector, property, label, target } of aliases) {
    if (declared.has(`--${slug(target)}`)) continue;
    const value = resolved(target);
    if (value === undefined) {
      rules.get(selector)!.delete(property);
      warnings.push(`${label} is left out of ${selector}: it aliases ${target}, which this file does not hold, such as a library's variable.`);
    } else rules.get(selector)!.set(property, value);
  }
  const css = [...rules].filter(([, rule]) => rule.size)
    .map(([selector, rule]) => `${selector} {\n${[...rule].map(([p, v]) => `  ${p}: ${v};`).join("\n")}\n}\n`).join("\n");
  return { css, warnings };
}
