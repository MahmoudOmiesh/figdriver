// A Figma file's color and number variables as CSS custom properties, for `figwright inspect --css`.
import type { Collection, Value } from "../src/figma/read";

/** Lowercase, with each run of characters other than a-z, 0-9, - and _ as one dash: "Brand/Primary 500" gives "brand-primary-500". */
export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** Variables scoped only to these take bare numbers. Other numbers are pixels. */
const UNITLESS = new Set<VariableScope>(["FONT_WEIGHT", "OPACITY"]);

type Variable = Collection["variables"][number];

/**
 * One rule per mode: the default mode under `:root`, any other under `[data-theme="<mode>"]`. An alias becomes `var(--…)`, or its
 * target's value when the CSS does not declare the target. A variable with no CSS form is left out and named in `warnings`.
 */
export function cssOf(collections: Collection[]) {
  const rules = new Map<string, Map<string, string>>();
  const warnings: string[] = [];
  const aliases: { selector: string; property: string; label: string; target: string }[] = [];
  const byName = new Map<string, { v: Variable; mode: string }>();

  for (const c of collections)
    for (const v of c.variables) if (!byName.has(v.name)) byName.set(v.name, { v, mode: c.modes[0] });

  const text = (v: Variable, value: Exclude<Value, object>) =>
    v.type === "FLOAT"
      ? `${value}${v.scopes?.length && v.scopes.every((s) => UNITLESS.has(s)) ? "" : "px"}`
      : String(value);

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

        if (value instanceof Object)
          aliases.push({ selector, property, label: `${c.name}/${v.name}`, target: value.alias });
        rule.set(property, value instanceof Object ? `var(--${slug(value.alias)})` : text(v, value));
      }
    });
  }

  const declared = new Set([...rules.values()].flatMap((rule) => [...rule.keys()]));

  /** The value an alias chain ends at, in each target's default mode, when every link is a variable of this file. */
  const resolved = (name: string, seen = new Set<string>()): string | undefined => {
    const found = byName.get(name);

    if (!found || seen.has(name)) return;
    const value = found.v.values[found.mode];

    return value instanceof Object ? resolved(value.alias, seen.add(name)) : text(found.v, value);
  };

  for (const { selector, property, label, target } of aliases) {
    if (declared.has(`--${slug(target)}`)) continue;
    const value = resolved(target);

    if (value === undefined) {
      rules.get(selector)!.delete(property);
      warnings.push(
        `${label} is left out of ${selector}: it aliases ${target}, which this file does not hold, such as a library's variable.`,
      );
    } else rules.get(selector)!.set(property, value);
  }

  const css = [...rules]
    .flatMap(([selector, rule]) =>
      rule.size ? [`${selector} {\n${[...rule].map(([p, v]) => `  ${p}: ${v};`).join("\n")}\n}\n`] : [],
    )
    .join("\n");

  return { css, warnings };
}
