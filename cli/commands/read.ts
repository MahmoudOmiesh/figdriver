import type { FindQuery, InspectInclude, Layer } from "../../src/core/protocol";
import type { FindResult, InspectResult } from "../result";
import { inspect, withFigma, type CommonFlags } from "../session";
import { chosen, Problem } from "../shared";
import { parseNodeId } from "../target";

const INSPECT_OVERFLOW_CHARS = 16_000;

const INCLUDES: InspectInclude[] = ["prototype", "handoff", "variables", "text-runs", "grids", "vectors", "all"];

function includesOf(typed: string) {
  const parts = typed.split(",").map((x) => x.trim());
  const bad = parts.filter((x) => !INCLUDES.some((i) => i === x));

  if (bad.length)
    throw new Problem(
      `--include takes a comma-separated list of ${INCLUDES.join(", ")}, not ${bad.map((x) => `"${x}"`).join(", ")}.`,
    );

  return INCLUDES.filter((i) => parts.includes(i));
}

function summarizeOverflow(layers: Layer[], size: number, pageName?: string, nodeId?: string) {
  const kb = (size / 1024).toFixed(1);
  const top = layers.slice(0, 12).map((l) => `  ${l.id}  ${l.type}  ${l.name}`);
  const more = layers.length > 12 ? [`  … and ${layers.length - 12} more top-level nodes`] : [];

  const narrow = nodeId
    ? `figdriver find --under ${nodeId} --type TEXT,INSTANCE`
    : pageName
      ? `figdriver find --page ${JSON.stringify(pageName)} --type TEXT,INSTANCE`
      : `figdriver find --type TEXT,INSTANCE`;

  return [
    `inspect output is ${kb} KB (over 16 KB limit for terminal display). Top-level layers:`,
    ...top,
    ...more,
    `Narrow targets with \`${narrow}\`, lower \`--depth 1\`, or pass \`--json\` for the full tree.`,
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
    json?: boolean;
  },
): Promise<InspectResult | void> {
  const targets = chosen(!!flags.node?.length, !!flags.selection, flags.page !== undefined);
  const layered = targets > 0;

  if ((flags.depth !== undefined || flags.include !== undefined || flags["expand-instances"]) && !layered)
    throw new Problem(
      "--depth, --include, and --expand-instances describe layers. Pass them with --node, --page, or --selection.",
    );

  if (targets > 1) throw new Problem("Pass at most one of --node, --page, or --selection.");

  const nodeIds = flags.node?.map(parseNodeId) ?? [];
  const depth = Number(flags.depth ?? 3);

  const options = {
    include: flags.include === undefined ? undefined : includesOf(flags.include),
    expandInstances: flags["expand-instances"] || undefined,
  };

  const [file, page, result] = await withFigma(flags, "inspect", async (s, file, current) => {
    if (flags.page !== undefined) {
      const resolved = await inspect(s, "pageLayers", flags.page, depth, options);

      return [file, resolved.page, resolved.layers] as const;
    }

    return [
      file,
      current,
      nodeIds.length || flags.selection
        ? await inspect(s, "layers", nodeIds, !!flags.selection, depth, options)
        : await inspect(s, "inventory"),
    ] as const;
  });

  if (!flags.json) {
    const text = JSON.stringify(result, null, 1);

    if (layered && Array.isArray(result) && text.length > INSPECT_OVERFLOW_CHARS) {
      const roots = flags.page !== undefined && result.length === 1 && result[0].children ? result[0].children : result;

      return console.log(
        summarizeOverflow(roots, text.length, flags.page !== undefined ? page.name : undefined, nodeIds[0]),
      );
    }

    return console.log(text);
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
    throw new Problem("Pass at least one of --name, --type, --text, or --component to find layers by.");

  if (chosen(flags.under !== undefined, flags.page !== undefined, !!flags["all-pages"]) > 1)
    throw new Problem("Pass at most one scope: --page, --all-pages, or --under.");

  const query: FindQuery = {
    page: flags["all-pages"] ? "all" : flags.page,
    node: flags.under === undefined ? undefined : parseNodeId(flags.under),
    name: flags.name,
    type: flags.type,
    text: flags.text,
    component: flags.component,
    limit: flags.limit === undefined ? undefined : Number(flags.limit),
  };

  const [file, page, found] = await withFigma(
    flags,
    "find",
    async (s, file, page) => [file, page, await inspect(s, "find", query)] as const,
  );

  for (const m of found.matches) {
    const where = query.page === "all" ? `${m.page} / ` : "";
    const main = m.main ? `  ⟶ ${m.main}` : "";
    const props = m.properties ? `  ${JSON.stringify(m.properties)}` : "";

    const text =
      m.text === undefined ? "" : `  ${JSON.stringify(m.text.length > 60 ? `${m.text.slice(0, 60)}…` : m.text)}`;

    say(`${m.id}  ${m.type}  ${where}${m.path}${main}${props}${text}`);
  }

  say(
    found.truncated
      ? `${found.matches.length} of ${found.total} matches. Raise --limit or narrow the filters to see the rest.`
      : `${found.total} match${found.total === 1 ? "" : "es"}`,
  );

  return { command: "find", ok: true, file, page, query, ...found, warnings: [], files: [] };
}

export async function runTree(flags: CommonFlags) {
  await withFigma(flags, "tree", async (s) => console.log(JSON.stringify(await inspect(s, "tree"), null, 1)));
}
