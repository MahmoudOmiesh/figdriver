import { sectionPlanOf } from "../../src/core/inspect";
import type { FindQuery, InspectInclude, Layer, NodeTarget } from "../../src/core/protocol";
import type { FindResult, InspectResult } from "../result";
import { inspect, withFigma, type CommonFlags } from "../session";
import { chosen, InvalidArgument } from "../shared";
import { nodeRef, readFileTarget } from "../target";

const INSPECT_OVERFLOW_CHARS = 16_000;
const COMPACT_DEFAULT_DEPTH = 64;

const INCLUDES: InspectInclude[] = ["prototype", "handoff", "variables", "text-runs", "grids", "vectors", "all"];

function includesOf(typed: string) {
  const parts = typed.split(",").map((x) => x.trim());
  const bad = parts.filter((x) => !INCLUDES.some((i) => i === x));

  if (bad.length)
    throw new InvalidArgument(
      `--include takes a comma-separated list of ${INCLUDES.join(", ")}, not ${bad.map((x) => `"${x}"`).join(", ")}.`,
    );

  return INCLUDES.filter((i) => parts.includes(i));
}

function summarizeOverflow(layers: Layer[], size: number, pageName?: string, nodeId?: string) {
  const kb = (size / 1024).toFixed(1);
  const plan = sectionPlanOf(layers);

  const top = plan
    .slice(0, 12)
    .map((s) => `  ${s.id}  ${s.type}  ${s.name}  (${s.nodes} node${s.nodes === 1 ? "" : "s"})`);

  const more = plan.length > 12 ? [`  … and ${plan.length - 12} more top-level nodes`] : [];

  const narrow = nodeId
    ? `figdriver find --under ${nodeId} --type TEXT,INSTANCE`
    : pageName
      ? `figdriver find --page ${JSON.stringify(pageName)} --type TEXT,INSTANCE`
      : `figdriver find --type TEXT,INSTANCE`;

  return [
    `inspect output is ${kb} KB (over 16 KB limit for terminal display). Top-level sections:`,
    ...top,
    ...more,
    `Pass \`--compact\` for deduplicated output with automatic budgeting, narrow with \`${narrow}\`, lower \`--depth 1\`, or pass \`--json\` for the full tree.`,
  ].join("\n");
}

export async function runInspect(
  flags: CommonFlags & {
    node?: string[];
    page?: string;
    selection?: boolean;
    depth?: string;
    include?: string;
    "expand-instances"?: boolean;
    compact?: boolean;
    "budget-kib"?: string;
    offset?: string;
    json?: boolean;
  },
  say: (line: string) => void,
): Promise<InspectResult | void> {
  const targets = chosen(!!flags.node?.length, !!flags.selection, flags.page !== undefined);

  const layered =
    targets > 0 ||
    flags.depth !== undefined ||
    flags.include !== undefined ||
    !!flags["expand-instances"] ||
    !!flags.compact;

  if (flags.offset !== undefined && !flags.compact)
    throw new InvalidArgument("--offset requires --compact. Use the nextOffset from a section plan.");

  if (flags.compact && flags["expand-instances"])
    throw new InvalidArgument("Pass either --compact (also implied by --budget-kib) or --expand-instances, not both.");

  if (targets > 1) throw new InvalidArgument("Pass at most one of --node, --page, or --selection.");

  const nodeIds = flags.node?.map((n) => nodeRef(n)) ?? [];
  const depth = flags.depth === undefined ? (flags.compact ? COMPACT_DEFAULT_DEPTH : 3) : Number(flags.depth);

  const options = {
    include: flags.include === undefined ? undefined : includesOf(flags.include),
    expandInstances: flags["expand-instances"] || undefined,
  };

  const chosenTarget: NodeTarget | null =
    flags.page !== undefined
      ? { kind: "page", page: flags.page }
      : flags.selection
        ? { kind: "selection" }
        : nodeIds.length
          ? { kind: "nodes", refs: nodeIds }
          : null;

  const [file, page, result] = await withFigma(
    readFileTarget(flags, flags.node ?? []),
    "inspect",
    async (s, file, current) => {
      if (!layered) return [file, current, await inspect(s, "inventory")] as const;
      const target: NodeTarget = chosenTarget ?? { kind: "page", page: current.id };

      if (flags.compact) {
        const resolved = await inspect(s, "compactLayers", target, depth, {
          ...options,
          budgetBytes: flags["budget-kib"] === undefined ? undefined : Number(flags["budget-kib"]) * 1024,
          offset: Number(flags.offset ?? 0),
        });

        return [file, resolved.page ?? current, resolved.compact] as const;
      }

      const resolved = await inspect(s, "layers", target, depth, options);

      return [file, resolved.page ?? current, resolved.layers] as const;
    },
  );

  if (!flags.json) {
    if (flags.compact) return say(JSON.stringify(result));
    const text = JSON.stringify(result, null, 1);

    if (layered && Array.isArray(result) && text.length > INSPECT_OVERFLOW_CHARS) {
      return say(summarizeOverflow(result, text.length, flags.page !== undefined ? page.name : undefined, nodeIds[0]));
    }

    return say(text);
  }

  return { command: "inspect", ok: true, file, page, result, warnings: [], files: [] };
}

export async function runFind(
  flags: CommonFlags & {
    under?: string;
    page?: string;
    "all-pages"?: boolean;
    name?: string;
    type?: string;
    text?: string;
    component?: string;
    limit?: string;
  },
  say: (line: string) => void,
): Promise<FindResult> {
  if ([flags.name, flags.type, flags.text, flags.component].every((x) => x === undefined))
    throw new InvalidArgument("Pass at least one of --name, --type, --text, or --component to find layers by.");

  if (chosen(flags.under !== undefined, flags.page !== undefined, !!flags["all-pages"]) > 1)
    throw new InvalidArgument("Pass at most one scope: --page, --all-pages, or --under.");

  const query: FindQuery = {
    page: flags["all-pages"] ? "all" : flags.page,
    node: flags.under === undefined ? undefined : nodeRef(flags.under),
    name: flags.name,
    type: flags.type,
    text: flags.text,
    component: flags.component,
    limit: flags.limit === undefined ? undefined : Number(flags.limit),
  };

  const [file, page, found, warnings] = await withFigma(
    readFileTarget(flags, flags.under ? [flags.under] : []),
    "find",
    async (s, file, page) => {
      const found = await inspect(s, "find", query);
      const none: string[] = [];

      if (found.total || (query.name === undefined) === (query.text === undefined))
        return [file, page, found, none] as const;

      const [field, other, value] =
        query.text === undefined ? (["name", "text", query.name] as const) : (["text", "name", query.text] as const);

      const { total } = await inspect(s, "find", { ...query, [field]: undefined, [other]: value, limit: 1 });

      const scope = [
        flags.under === undefined ? "" : ` --under ${JSON.stringify(flags.under)}`,
        flags.page === undefined ? "" : ` --page ${JSON.stringify(flags.page)}`,
        flags["all-pages"] ? " --all-pages" : "",
        flags.type === undefined ? "" : ` --type ${flags.type}`,
        flags.component === undefined ? "" : ` --component ${JSON.stringify(flags.component)}`,
      ].join("");

      const layers = total === 1 ? "1 layer matches" : `${total} layers match`;

      const warnings = total
        ? [
            `No layer's ${field} contains ${JSON.stringify(value)}, but ${layers} by ${other}. Run: figdriver find${scope} --${other} ${JSON.stringify(value)}`,
          ]
        : none;

      return [file, page, found, warnings] as const;
    },
  );

  for (const m of found.matches) {
    const where = query.page === "all" ? `${m.page} / ` : "";
    const main = m.main ? `  ⟶ ${m.main}` : "";
    const props = m.properties ? `  ${JSON.stringify(m.properties)}` : "";
    const prop = m.prop ? `  prop=${JSON.stringify(m.prop.key)} on ${m.prop.instance}` : "";

    const text =
      m.text === undefined ? "" : `  ${JSON.stringify(m.text.length > 60 ? `${m.text.slice(0, 60)}…` : m.text)}`;

    say(`${m.id}  ${m.type}  ${where}${m.path}${main}${props}${prop}${text}`);
  }

  say(
    found.truncated
      ? `${found.matches.length} of ${found.total} matches. Raise --limit or narrow the filters to see the rest.`
      : `${found.total} match${found.total === 1 ? "" : "es"}`,
  );

  for (const w of warnings) say(w);

  return { command: "find", ok: true, file, page, query, ...found, warnings, files: [] };
}

export async function runTree(flags: CommonFlags, say: (line: string) => void) {
  await withFigma(flags, "tree", async (s) => say(JSON.stringify(await inspect(s, "tree"), null, 1)));
}
