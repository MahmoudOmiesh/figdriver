import { connect, figma } from "../cdp";
import { write } from "../fs";
import type { FindQuery, InspectInclude } from "../../src/core/protocol";
import type { AuditResult, ExportResult, FindResult, InspectResult, ShotResult } from "../result";
import {
  builtDesign,
  exportScreens,
  fileOf,
  folderOf,
  inspect,
  reportAudit,
  target,
  waitLog,
  withFigma,
  writeShotDir,
  type CommonFlags,
} from "../session";
import { auditReport, Problem } from "../shared";
import { parseNodeId } from "../target";
import { cssOf } from "../tokens";

export async function runAudit(
  dir: string | undefined,
  flags: CommonFlags,
  say: (line: string) => void,
): Promise<AuditResult> {
  const design = dir ? builtDesign(folderOf(dir)).name : null;

  const [file, page, raw] = await withFigma(
    flags,
    "audit",
    async (s, file, page) => [file, page, await inspect(s, "audit", design)] as const,
  );

  const audit = auditReport(raw, design);
  reportAudit(audit, say);

  return { command: "audit", ok: audit.clean, design, file, page, audit, warnings: [], files: [] };
}

export async function runExport(
  dir: string,
  flags: CommonFlags & { page?: string; scale?: string },
  say: (line: string) => void,
): Promise<ExportResult> {
  const scale = Number(flags.scale ?? 1);

  const [file, page, screens] = await withFigma(flags, "export", async (s, file, current) => {
    if (flags.page !== undefined) {
      const { page: resolved, shots } = await inspect(s, "pageFrames", flags.page, scale);

      return [file, resolved, shots.length ? await writeShotDir(shots, dir, false, say) : []] as const;
    }

    return [file, current, await exportScreens(s, dir, null, scale, false, say)] as const;
  });

  if (!screens.length)
    throw new Problem(
      flags.page !== undefined
        ? `Page "${page.name}" (${page.id}) in ${file.name} holds no top-level or section frames to export.`
        : `${file.name} holds no screens built by figwright. Pass --page <name> to export any page's frames, or build first with \`figwright run <dir> --file ${file.key}\`.`,
    );

  return { command: "export", ok: true, file, page, screens, warnings: [], files: screens.map((x) => x.file) };
}

export async function runShot(
  out: string | undefined,
  id: string | undefined,
  flags: CommonFlags & { node?: string[]; selection?: boolean; scale?: string },
  say: (line: string) => void,
): Promise<ShotResult> {
  if (!out) throw new Problem("Name the PNG (or output folder with --node or --selection) to write.");

  if (flags.selection && (id || flags.node?.length))
    throw new Problem("Pass --selection alone, without a positional node id or --node flags.");

  if (flags.node?.length && id)
    throw new Problem("Pass either a positional node id or repeatable --node flags, not both.");

  const scale = Number(flags.scale ?? 1);

  if (flags.node?.length || flags.selection) {
    const ids = (flags.node ?? []).map(parseNodeId);

    const [file, page, screens] = await withFigma(
      flags,
      "shot",
      async (s, file, page) =>
        [
          file,
          page,
          await writeShotDir(await inspect(s, "nodes", ids, scale, flags.selection === true), out, false, say),
        ] as const,
    );

    return {
      command: "shot",
      ok: true,
      file,
      page,
      node: !flags.selection && ids.length === 1 ? ids[0] : null,
      screens,
      warnings: [],
      files: screens.map((x) => x.file),
    };
  }

  const nodeId = id ? parseNodeId(id) : null;
  const wait = flags.wait === true;
  const tab = await target(flags, "shot", false);
  const s = nodeId ? await figma(tab, wait, 600, waitLog) : await connect(tab);

  try {
    if (wait) await s.waitIdle(600, waitLog);

    if (!nodeId) await s.front();

    const shot = nodeId ? (await inspect(s, "nodes", [nodeId], scale, false))[0] : undefined;

    if (nodeId && !shot) throw new Problem(`No exportable node with id ${nodeId}`);

    const png = shot ? shot.png : (await s.send<{ data: string }>("Page.captureScreenshot", { format: "png" })).data;

    // Without a node id the plugin API may be unavailable (for example, a view-only file), so fall back to the tab title.
    const status =
      nodeId || (await s.evaluate("typeof figma")) === "object" ? await inspect(s, "status", null, false, false) : null;

    const file = fileOf(s, status?.file ?? s.target.title.replace(/ – Figma$/, ""));
    write(out, Buffer.from(png, "base64"));
    say(out);

    return {
      command: "shot",
      ok: true,
      file,
      page: status?.page ?? null,
      node: nodeId,
      screens: shot ? [{ name: shot.name, id: shot.id, file: out }] : [],
      warnings: [],
      files: [out],
    };
  } finally {
    s.close();
  }
}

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

export async function runInspect(
  flags: CommonFlags & {
    node?: string[];
    page?: string;
    selection?: boolean;
    depth?: string;
    css?: string;
    collection?: string;
    strict?: boolean;
    include?: string;
    "expand-instances"?: boolean;
    json?: boolean;
  },
  say: (line: string) => void,
): Promise<InspectResult | void> {
  const layered = !!flags.node?.length || !!flags.selection || flags.page !== undefined;

  if ((flags.include !== undefined || flags["expand-instances"]) && !layered)
    throw new Problem(
      "--include and --expand-instances describe layers. Pass them with --node, --page, or --selection.",
    );

  if ((flags.collection !== undefined || flags.strict) && !flags.css)
    throw new Problem("--collection and --strict shape the --css export. Pass them with --css <file>.");

  if (flags.css) {
    if (layered) throw new Problem("--css reads the whole file. Leave out --node, --page, and --selection.");
    const css = flags.css;

    const [file, page, result] = await withFigma(
      flags,
      "inspect",
      async (s, file, page) => [file, page, await inspect(s, "inventory")] as const,
    );

    const {
      css: text,
      warnings,
      count,
    } = cssOf(result.collections, { collection: flags.collection, strict: flags.strict });

    write(css, text);
    say(`${css}  ${count} custom properties`);

    for (const warning of warnings) say(`! ${warning}`);

    return { command: "inspect", ok: true, file, page, result, warnings, files: [css] };
  }

  const targetsCount = Number(!!flags.node?.length) + Number(!!flags.selection) + Number(flags.page !== undefined);

  if (targetsCount > 1) throw new Problem("Pass at most one of --node, --page, or --selection.");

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

  if (!flags.json) return console.log(JSON.stringify(result, null, 1));

  return { command: "inspect", ok: true, file, page, result, warnings: [], files: [] };
}

export async function runFind(
  flags: CommonFlags & {
    node?: string[];
    page?: string;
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

  if ((flags.node?.length ?? 0) > 1) throw new Problem("find searches under one --node at a time.");

  if (flags.node?.length && flags.page !== undefined) throw new Problem("Pass either --node or --page, not both.");

  const query: FindQuery = {
    page: flags.page,
    node: flags.node?.length ? parseNodeId(flags.node[0]) : undefined,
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

    const text =
      m.text === undefined ? "" : `  ${JSON.stringify(m.text.length > 60 ? `${m.text.slice(0, 60)}…` : m.text)}`;

    say(`${m.id}  ${m.type}  ${where}${m.path}${main}${text}`);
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
