import { hexOf, parseColor } from "../src/core/css";
import type {
  Collection,
  Inventory,
  TokenImportPlan,
  TokenImportSummary,
  TokenImportVariable,
  Value,
} from "../src/core/protocol";
import { messageOf } from "../src/core/snapshot";
import { cssProperty, cssSlug, matchVariable, modeKey } from "../src/core/tokens";
import type { TokensResult } from "./result";
import { Problem } from "./shared";

export type TokenFormat = TokensResult["format"];

/** `collection` keeps one collection, by name or id; `strict` throws instead of leaving a variable out. */
export type TokenOptions = { collection?: string; strict?: boolean };

type Variable = Collection["variables"][number];

type Entry = { v: Variable; collection: Collection };

type Alias = Extract<Value, object>;

const UNITLESS = new Set(["FONT_WEIGHT", "OPACITY"]);

const unitless = (v: Variable) => !!v.scopes?.length && v.scopes.every((s) => UNITLESS.has(s));

const exportable = (v: Variable) => v.type === "COLOR" || v.type === "FLOAT";

function pick(collections: Collection[], wanted: string | undefined) {
  if (wanted === undefined) return collections;
  const found = collections.filter((c) => c.name === wanted || c.id === wanted);

  if (!found.length)
    throw new Problem(
      `The file has no variable collection named "${wanted}" or with that id. Its collections: ${collections.map((c) => `"${c.name}" (${c.id})`).join(", ") || "none"}.`,
    );

  return found;
}

/**
 * Follows aliases by id through every collection of the file, so two variables of one name never swap, and an alias into a collection
 * left out of the export still ends at a value. An alias without an id matches by name among variables of its own type.
 */
function resolver(collections: Collection[]) {
  const byId = new Map(collections.flatMap((c) => c.variables.map((v) => [v.id, { v, collection: c }] as const)));
  const all = [...byId.values()];

  const valueIn = (e: Entry, mode: string) => e.v.values[mode] ?? e.v.values[e.collection.modes[0]];

  const targetOf = (alias: Alias, from: Entry) => {
    if (alias.id !== undefined) return byId.get(alias.id);
    const named = all.filter((e) => e.v.name === alias.alias && e.v.type === from.v.type);

    return named.find((e) => e.collection === from.collection) ?? named[0];
  };

  /**
   * `e`'s value in `mode` as `ref` names an exported target or `literal` writes a value. An alias within a collection follows the same
   * mode; one into another collection takes that collection's default mode, as Figma does where a layer sets no mode.
   */
  function resolve(
    e: Entry,
    mode: string,
    ref: (target: Entry) => string | undefined,
    literal: (v: Variable, value: string | number | boolean) => string | number,
    seen = new Set<string>(),
  ): string | number | undefined {
    const value = valueIn(e, mode);

    if (!(value instanceof Object)) return value === undefined ? undefined : literal(e.v, value);
    const target = targetOf(value, e);

    if (!target || target.v.type !== e.v.type || seen.has(target.v.id)) return;

    return (
      ref(target) ??
      resolve(
        target,
        target.collection === e.collection ? mode : target.collection.modes[0],
        ref,
        literal,
        seen.add(e.v.id),
      )
    );
  }

  /** Why `e` has no value in `mode`, for its warning. */
  function why(e: Entry, mode: string) {
    const value = valueIn(e, mode);

    if (!(value instanceof Object)) return "it has no value in this mode";
    const target = targetOf(value, e);

    if (!target) return `it aliases ${value.alias}, which this file does not hold, such as a library's variable`;

    return target.v.type === e.v.type
      ? `its alias ${value.alias} never ends at a value this file holds`
      : `it aliases ${value.alias}, a ${target.v.type} variable`;
  }

  return { byId, resolve, why };
}

const SCOPE_NAMESPACES = new Map([
  ["CORNER_RADIUS", "radius"],
  ["GAP", "spacing"],
  ["WIDTH_HEIGHT", "spacing"],
  ["FONT_SIZE", "text"],
  ["FONT_WEIGHT", "font-weight"],
  ["LINE_HEIGHT", "leading"],
  ["LETTER_SPACING", "tracking"],
]);

/** Tailwind v4 makes utilities only from namespaced theme variables, so colors take `--color-` and numbers their one scope's namespace. */
function tailwindProperty(v: Variable, property: string) {
  const spaces = new Set(v.scopes?.map((s) => SCOPE_NAMESPACES.get(s)));
  const [only] = spaces;
  const namespace = v.type === "COLOR" ? "color" : spaces.size === 1 ? only : undefined;

  return !namespace || property.startsWith(`--${namespace}-`) ? property : `--${namespace}-${property.slice(2)}`;
}

const selectorOf = (mode: string | null, root = ":root") => (mode === null ? root : `[data-theme="${mode}"]`);

/** One block per mode: the default modes under `null`, each other mode under its slug. */
function declarations(collections: Collection[], options: TokenOptions, tailwind: boolean) {
  const selected = pick(collections, options.collection);
  const { byId, resolve, why } = resolver(collections);

  const property = (v: Variable) =>
    tailwind ? tailwindProperty(v, cssProperty(v.name, v.codeSyntax?.WEB)) : cssProperty(v.name, v.codeSyntax?.WEB);

  const owners = new Map<string, string>();
  const warnings: string[] = [];
  const keyOf = (c: Collection, i: number) => (i === 0 ? null : cssSlug(c.modes[i]));

  for (const c of selected) {
    for (const v of c.variables) {
      if (!exportable(v)) continue;
      const p = property(v);

      if (!owners.has(p)) owners.set(p, v.id);
      else
        warnings.push(
          `${c.name}/${v.name} is left out of ${c.modes.map((_, i) => selectorOf(keyOf(c, i))).join(", ")}: ${p} already holds another variable.`,
        );
    }
  }

  const exported = (e: Entry) => exportable(e.v) && owners.get(property(e.v)) === e.v.id;

  const literal = (v: Variable, value: string | number | boolean) =>
    v.type === "FLOAT" && !unitless(v) ? `${value}px` : String(value);

  const blocks = new Map<string | null, Map<string, string>>();

  for (const c of selected) {
    c.modes.forEach((mode, i) => {
      const key = keyOf(c, i);
      const block = blocks.get(key) ?? blocks.set(key, new Map()).get(key)!;

      for (const v of c.variables) {
        const e = byId.get(v.id)!;

        if (!exported(e)) continue;
        const value = resolve(e, mode, (t) => (exported(t) ? `var(${property(t.v)})` : undefined), literal);

        if (value === undefined)
          warnings.push(`${c.name}/${v.name} is left out of ${selectorOf(key)}: ${why(e, mode)}.`);
        else block.set(property(v), String(value));
      }
    });
  }

  if (options.strict && warnings.length) throw new Problem(`--strict: ${warnings.join(" ")}`);

  return { blocks, warnings, count: new Set([...blocks.values()].flatMap((b) => [...b.keys()])).size };
}

const ruleOf = (selector: string, block: Map<string, string>) =>
  `${selector} {\n${[...block].map(([p, v]) => `  ${p}: ${v};`).join("\n")}\n}\n`;

function render(blocks: Map<string | null, Map<string, string>>, root: string) {
  return [...blocks].flatMap(([mode, block]) => (block.size ? [ruleOf(selectorOf(mode, root), block)] : [])).join("\n");
}

/**
 * One rule per mode: the default mode under `:root`, any other under `[data-theme="<mode>"]`. A variable exports as the property its
 * WEB code syntax names, else as its slugged name. An alias becomes `var(--…)`, or its target's value when the CSS does not declare the
 * target. A variable with no CSS form is left out and named in `warnings`.
 */
export function cssOf(collections: Collection[], options: TokenOptions = {}) {
  const { blocks, warnings, count } = declarations(collections, options, false);

  return { css: render(blocks, ":root"), warnings, count };
}

type Json = string | number | boolean | null | undefined | Json[] | Group;

type Group = { [key: string]: Json };

const isGroup = (x: Json): x is Group => x instanceof Object && !Array.isArray(x);

const textOf = (x: Json) => (x === String(x) ? x : undefined);

const numberOf = (x: Json) => (x === Number(x) ? x : undefined);

const dtcgType = (v: Variable) => (v.type === "COLOR" ? "color" : unitless(v) ? "number" : "dimension");

/** DTCG names may not hold `.`, `{` or `}`, or start with `$`. */
const segment = (name: string) => name.replace(/[.{}]/g, "_").replace(/^\$/, "_");

/** The group at `path` under `root`, made where missing. */
function groupAt(root: Group, path: string[]) {
  let at = root;

  for (const part of path) {
    const next = at[part];
    at = isGroup(next) ? next : (at[part] = {});
  }

  return at;
}

const pathOf = (e: Entry) => [e.collection.name, ...e.v.name.split("/")].map(segment);

/**
 * W3C design tokens: a group per collection, a token per color or number variable, the default mode as `$value`, and every mode under
 * `$extensions["com.figwright"].modes` beside the variable's id.
 */
function dtcgOf(collections: Collection[], options: TokenOptions) {
  const selected = pick(collections, options.collection);
  const { byId, resolve, why } = resolver(collections);
  const chosen = new Set(selected);
  const warnings: string[] = [];
  const root: Group = {};
  let count = 0;

  const literal = (v: Variable, value: string | number | boolean) =>
    v.type === "COLOR" ? String(value) : dtcgType(v) === "number" ? Number(value) : `${value}px`;

  const ref = (t: Entry) => (chosen.has(t.collection) && exportable(t.v) ? `{${pathOf(t).join(".")}}` : undefined);

  for (const c of selected) {
    const group = { $extensions: { "com.figwright": { id: c.id, modes: c.modes } } } satisfies Group;
    root[segment(c.name)] = group;

    for (const v of c.variables) {
      if (!exportable(v)) continue;
      const e = byId.get(v.id)!;
      const modes: Group = {};

      for (const mode of c.modes) {
        const value = resolve(e, mode, ref, literal);

        if (value === undefined) warnings.push(`${c.name}/${v.name} is left out of mode ${mode}: ${why(e, mode)}.`);
        else modes[mode] = value;
      }

      if (modes[c.modes[0]] === undefined) continue;
      const [, ...path] = pathOf(e);
      const name = path.pop()!;
      const parent = groupAt(group, path);

      if (isGroup(parent[name]) || "$value" in parent) {
        warnings.push(`${c.name}/${v.name} is left out: a DTCG token cannot also be a group.`);
        continue;
      }

      parent[name] = {
        $type: dtcgType(v),
        $value: modes[c.modes[0]],
        $extensions: { "com.figwright": { id: v.id, modes, scopes: v.scopes, web: v.codeSyntax?.WEB } },
      };
      count++;
    }
  }

  if (options.strict && warnings.length) throw new Problem(`--strict: ${warnings.join(" ")}`);

  return { text: `${JSON.stringify(root, null, 2)}\n`, warnings, count };
}

/** The file's color and number variables as CSS custom properties, a Tailwind v4 theme, or W3C design tokens. */
export function exportTokens(collections: Collection[], format: TokenFormat, options: TokenOptions = {}) {
  if (format === "dtcg") return dtcgOf(collections, options);
  const { blocks, warnings, count } = declarations(collections, options, format === "tailwind");

  return { text: render(blocks, format === "tailwind" ? "@theme" : ":root"), warnings, count };
}

type Parsed = string | number | { alias: string };

type Draft = { values: Map<string, Parsed>; type?: TokenImportVariable["type"]; scopes?: string[]; web?: string };

/** #rrggbb with `alpha` appended as a byte when it is below 1. */
function withAlpha(hex: string, alpha: number) {
  const byte = Math.round(alpha * 255);

  return byte < 255 ? hex + byte.toString(16).padStart(2, "0") : hex;
}

/** A CSS color as #rrggbb, or #rrggbbaa when translucent. */
function colorHex(css: string) {
  if (/^#[0-9a-f]{8}$/i.test(css)) return css.toLowerCase();
  const c = parseColor(css.toLowerCase());

  return c && withAlpha(hexOf(c), c.a);
}

/** A length in px: px or unitless as is, rem and em at 16px. */
function pixels(css: string) {
  const m = css.trim().match(/^(-?(?:\d+\.?\d*|\.\d+))(px|r?em)?$/);

  return m ? Number(m[1]) * (m[2]?.endsWith("em") ? 16 : 1) : undefined;
}

/** Types every variable by its values, or an alias's by its target's, and fills a mode it never set from its first value. */
function planOf(collection: string, modes: string[], drafts: Map<string, Draft>, warnings: string[]): TokenImportPlan {
  const typeOf = (name: string, seen = new Set<string>()): TokenImportVariable["type"] | undefined => {
    const d = drafts.get(name);

    if (!d || seen.has(name)) return;

    if (d.type) return d.type;

    for (const value of d.values.values()) {
      if (value instanceof Object) {
        const t = typeOf(value.alias, seen.add(name));

        if (t) return t;
      } else return Number(value) === value ? "FLOAT" : "COLOR";
    }
  };

  const variables: TokenImportVariable[] = [];

  for (const [name, d] of drafts) {
    const type = typeOf(name);

    if (!type) {
      warnings.push(
        `${name} is left out: it only aliases variables the file does not define, so its type is unknown. Give it a $type, or define its target.`,
      );
      continue;
    }

    const values: TokenImportVariable["values"] = {};

    for (const [mode, value] of d.values) {
      if (value instanceof Object || (type === "FLOAT") === (Number(value) === value)) values[mode] = value;
      else warnings.push(`${name} keeps no ${mode} value: ${value} is not a ${type === "FLOAT" ? "number" : "color"}.`);
    }

    const [first] = Object.values(values);

    if (first === undefined) continue;
    values[modes[0]] ??= first;
    variables.push({ name, type, values, scopes: d.scopes, codeSyntaxWeb: d.web });
  }

  return { collection, modes, variables };
}

const BLOCK = /(?::root|@theme(?:\s+inline)?|\[data-theme=(["']?)([^"'\]]+)\1\])\s*\{([^{}]*)\}/g;

const DECLARATION = /(--[\w-]+)\s*:\s*([^;]+)/g;

function parseCssValue(css: string): Parsed | undefined {
  const alias = css.match(/^var\(\s*--([\w-]+)\s*(?:,[^)]*)?\)$/);

  return alias ? { alias: alias[1] } : (pixels(css) ?? colorHex(css));
}

/** Custom properties under `:root` or `@theme` fill the default mode; those under `[data-theme="<mode>"]` fill that mode. */
function parseCss(content: string, collection: string) {
  const modes = ["Default"];
  const drafts = new Map<string, Draft>();
  const warnings: string[] = [];

  for (const [, , theme, body] of content.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(BLOCK)) {
    const mode = theme ?? modes[0];

    if (!modes.includes(mode)) modes.push(mode);

    for (const [, property, raw] of body.matchAll(DECLARATION)) {
      const value = parseCssValue(raw.trim());

      if (value === undefined) {
        warnings.push(
          `${property} is left out of ${mode}: figwright imports colors, lengths, numbers, and var() aliases, not ${raw.trim()}.`,
        );
        continue;
      }

      const name = property.slice(2);
      const d = drafts.get(name) ?? drafts.set(name, { values: new Map(), web: `var(${property})` }).get(name)!;
      d.values.set(mode, value);
    }
  }

  return { plan: planOf(collection, modes, drafts, warnings), warnings };
}

const extensionOf = (x: Json) => {
  const ext = isGroup(x) && isGroup(x.$extensions) ? x.$extensions["com.figwright"] : undefined;

  return isGroup(ext) ? ext : undefined;
};

const textsOf = (x: Json) => (Array.isArray(x) ? x.flatMap((s) => textOf(s) ?? []) : undefined);

/**
 * Color, dimension and number tokens. A file `tokens export --format dtcg` wrote holds a group per collection: `collection` picks one,
 * and its modes come back from `$extensions["com.figwright"]`. Any other file is one collection with one mode.
 */
function parseDtcg(content: string, collection: string | undefined) {
  let root: Json;

  try {
    root = JSON.parse(content);
  } catch (e) {
    throw new Problem(`The tokens file is not JSON: ${messageOf(e)}`);
  }

  if (!isGroup(root)) throw new Problem("The tokens file holds no DTCG group at its top level.");

  const collections = Object.entries(root).flatMap(([name, g]) =>
    isGroup(g) && textsOf(extensionOf(g)?.modes) ? [name] : [],
  );

  if (collection === undefined && collections.length > 1)
    throw new Problem(
      `The tokens file holds several collections. Name one with --collection: ${collections.join(", ")}.`,
    );

  if (collections.length && collection !== undefined && !collections.includes(collection))
    throw new Problem(
      `The tokens file holds no collection "${collection}". Its collections: ${collections.join(", ")}.`,
    );

  const name = collection ?? collections[0] ?? "Tokens";
  const tokens = collections.length ? root[name] : root;
  const found: { path: string[]; token: Group; type?: string }[] = [];

  const walk = (group: Group, path: string[], inherited?: string) => {
    const type = textOf(group.$type) ?? inherited;

    for (const [key, child] of Object.entries(group)) {
      if (key.startsWith("$") || !isGroup(child)) continue;

      if ("$value" in child) found.push({ path: [...path, key], token: child, type: textOf(child.$type) ?? type });
      else walk(child, [...path, key], type);
    }
  };

  if (isGroup(tokens)) walk(tokens, []);
  const declared = textsOf(extensionOf(tokens)?.modes);
  const modes = declared ?? [...new Set(found.flatMap(({ token }) => Object.keys(modesOf(token))))];

  if (!modes.length) modes.push("Default");
  const drafts = new Map<string, Draft>();
  const warnings: string[] = [];

  for (const { path, token, type } of found) {
    const tokenName = path.join("/");
    const kind = type === "color" ? "COLOR" : type === "dimension" || type === "number" ? "FLOAT" : undefined;

    if (type !== undefined && !kind) {
      warnings.push(`${tokenName} is left out: figwright imports color, dimension, and number tokens, not ${type}.`);
      continue;
    }

    const ext = extensionOf(token);
    const values = new Map<string, Parsed>();
    const byMode = modesOf(token);

    for (const mode of modes) {
      const raw = byMode[mode] ?? (mode === modes[0] ? token.$value : undefined);
      const value = raw === undefined ? undefined : dtcgValue(raw, kind, collections);

      if (value !== undefined) values.set(mode, value);
      else if (raw !== undefined)
        warnings.push(`${tokenName} keeps no ${mode} value: figwright cannot read ${JSON.stringify(raw)}.`);
    }

    drafts.set(tokenName, { values, type: kind, scopes: textsOf(ext?.scopes), web: textOf(ext?.web) });
  }

  return { plan: planOf(name, modes, drafts, warnings), warnings };
}

function modesOf(token: Json): Group {
  const modes = extensionOf(token)?.modes;

  return isGroup(modes) ? modes : {};
}

function dtcgValue(
  raw: Json,
  kind: TokenImportVariable["type"] | undefined,
  collections: string[],
): Parsed | undefined {
  const text = textOf(raw);
  const ref = text?.match(/^\{([^{}]+)\}$/)?.[1].split(".");

  if (ref) return { alias: (collections.includes(ref[0]) && ref.length > 1 ? ref.slice(1) : ref).join("/") };

  if (kind === "COLOR") {
    const hex = isGroup(raw) ? textOf(raw.hex) : text;
    const alpha = isGroup(raw) ? numberOf(raw.alpha) : undefined;
    const color = hex === undefined ? undefined : colorHex(hex);

    return color && alpha !== undefined && alpha < 1 ? withAlpha(color.slice(0, 7), alpha) : color;
  }

  if (isGroup(raw)) {
    const value = numberOf(raw.value);
    const unit = textOf(raw.unit) ?? "px";

    return value === undefined ? undefined : pixels(`${value}${unit}`);
  }

  return numberOf(raw) ?? (text === undefined ? undefined : pixels(text));
}

/** Reads a tokens file into the variables `tokens import` upserts into `collection` (by default the file's own, or "Tokens"). */
export function parseTokensFile(content: string, format: "css" | "dtcg", collection?: string) {
  return format === "css" ? parseCss(content, collection ?? "Tokens") : parseDtcg(content, collection);
}

/** What `importTokens` would change in a file with this inventory, for `tokens import --dry-run`. */
export function previewImport(plan: TokenImportPlan, inventory: Inventory): TokenImportSummary {
  const existing = inventory.collections.find((c) => c.name === plan.collection);
  const modes = [...(existing?.modes ?? plan.modes.slice(0, 1))];
  const warnings: string[] = [];

  for (const mode of plan.modes.slice(1)) if (!modes.some((m) => modeKey(m) === modeKey(mode))) modes.push(mode);
  const current = (existing?.variables ?? []).map((v) => ({ ...v, web: v.codeSyntax?.WEB }));
  const local = inventory.collections.flatMap((c) => c.variables);
  let created = 0;
  let updated = 0;

  for (const planned of plan.variables) {
    const match = matchVariable(planned, current);

    if (!match) created++;
    else if (match.type === planned.type) updated++;
    else warnings.push(`${planned.name} is left out: ${plan.collection}/${match.name} is a ${match.type} variable.`);

    for (const [mode, value] of Object.entries(planned.values)) {
      if (
        value instanceof Object &&
        !plan.variables.some((v) => v.name === value.alias) &&
        !local.some((v) => v.name === value.alias && v.type === planned.type)
      )
        warnings.push(`${planned.name} keeps no ${mode} value: it aliases ${value.alias}, which neither file holds.`);
    }
  }

  return { collection: plan.collection, created, updated, modes, warnings };
}
