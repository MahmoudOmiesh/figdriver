import { extname } from "node:path";
import { connect, figma } from "../cdp";
import { write } from "../fs";
import { runNodeParity, runParity } from "../parity";
import type { AuditRules, ExportFormat, ExportOptions, FindQuery, InspectInclude } from "../../src/core/protocol";
import type { AuditResult, ExportResult, FindResult, InspectResult, ParityResult, ShotResult } from "../result";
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

const FORMATS: readonly ExportFormat[] = ["png", "svg", "pdf", "jpg"];

const EXTENSIONS = new Map<string, ExportFormat>([
  [".png", "png"],
  [".svg", "svg"],
  [".pdf", "pdf"],
  [".jpg", "jpg"],
  [".jpeg", "jpg"],
]);

type ExportFlags = { scale?: string; format?: string; bounds?: string };

/** --format, or else the extension of a single output file, or else png. Vector formats take no --scale. */
function exportOptions(flags: ExportFlags, file?: string) {
  const typed = flags.format;
  const format = FORMATS.find((f) => f === typed);

  if (typed !== undefined && !format) throw new Problem(`--format takes ${FORMATS.join(", ")}, not "${typed}".`);
  const ext = extname(file ?? "");
  const implied = EXTENSIONS.get(ext.toLowerCase());

  if (format && implied && format !== implied)
    throw new Problem(`${file} ends in ${ext}, but --format is ${format}. Make them agree.`);
  const chosen = format ?? implied ?? "png";

  if (flags.scale !== undefined && (chosen === "svg" || chosen === "pdf"))
    throw new Problem(`--scale sizes png and jpg exports. ${chosen} is a vector format, so leave it out.`);

  return {
    format: chosen,
    // main validates --bounds as one of its two values.
    bounds: flags.bounds === "layout" ? "layout" : "render",
    scale: Number(flags.scale ?? 1),
  } satisfies ExportOptions;
}

export async function runAudit(
  dir: string | undefined,
  flags: CommonFlags & { page?: string; ruleset?: string },
  say: (line: string) => void,
): Promise<AuditResult> {
  if (dir !== undefined && flags.page !== undefined)
    throw new Problem("Pass either a design folder or --page, not both.");

  // main validates --ruleset as one of its two values.
  const ruleset: AuditRules =
    (flags.ruleset ?? (flags.page === undefined ? "run" : "authored")) === "authored" ? "authored" : "run";

  if (flags.page !== undefined) {
    const audited = flags.page;

    const [file, raw] = await withFigma(
      flags,
      "audit",
      async (s, file) => [file, await inspect(s, "auditPage", audited, ruleset)] as const,
    );

    const { page, layers, ...rest } = raw;
    const audit = auditReport(rest, null, layers > 0);
    reportAudit(audit, say, page);

    return { command: "audit", ok: audit.clean, design: null, ruleset, file, page, audit, warnings: [], files: [] };
  }

  const build = dir === undefined ? null : builtDesign(folderOf(dir));
  // A run that kept its build on a draft page records the draft's owner: audit that, as parity compares it.
  const owner = build?.owner ?? null;

  const [file, page, raw] = await withFigma(
    flags,
    "audit",
    async (s, file, page) => [file, page, await inspect(s, "audit", owner, ruleset)] as const,
  );

  const audit = auditReport(raw, owner);
  reportAudit(audit, say);

  return {
    command: "audit",
    ok: audit.clean,
    design: build?.name ?? null,
    ruleset,
    file,
    page,
    audit,
    warnings: [],
    files: [],
  };
}

export async function runExport(
  dir: string,
  flags: CommonFlags & ExportFlags & { page?: string },
  say: (line: string) => void,
): Promise<ExportResult> {
  const options = exportOptions(flags);

  const [file, page, screens] = await withFigma(flags, "export", async (s, file, current) => {
    if (flags.page !== undefined) {
      const { page: resolved, shots } = await inspect(s, "pageFrames", flags.page, options);

      return [file, resolved, shots.length ? await writeShotDir(shots, dir, false, say) : []] as const;
    }

    return [file, current, await exportScreens(s, dir, null, options, false, say)] as const;
  });

  if (!screens.length)
    throw new Problem(
      flags.page !== undefined
        ? `Page "${page.name}" (${page.id}) in ${file.name} holds no top-level or section frames to export.`
        : `${file.name} holds no screens built by figwright. Pass --page <name> to export any page's frames, or build first with \`figwright run <dir> --file ${file.key}\`.`,
    );

  return {
    command: "export",
    ok: true,
    file,
    page,
    format: options.format,
    bounds: options.bounds,
    screens,
    warnings: [],
    files: screens.map((x) => x.file),
  };
}

export async function runShot(
  out: string | undefined,
  id: string | undefined,
  flags: CommonFlags & ExportFlags & { node?: string[]; selection?: boolean; page?: string },
  say: (line: string) => void,
): Promise<ShotResult> {
  if (!out) throw new Problem("Name the file (or output folder with --node, --selection, or --page) to write.");

  const targets = Number(!!id || !!flags.node?.length) + Number(!!flags.selection) + Number(flags.page !== undefined);

  if (targets > 1) throw new Problem("Pass one of a node id, --node, --selection, or --page.");

  if (flags.node?.length && id)
    throw new Problem("Pass either a positional node id or repeatable --node flags, not both.");

  if (flags.node?.length || flags.selection || flags.page !== undefined) {
    const options = exportOptions(flags);
    const ids = (flags.node ?? []).map(parseNodeId);

    const [file, page, screens] = await withFigma(flags, "shot", async (s, file, current) => {
      if (flags.page === undefined)
        return [
          file,
          current,
          await writeShotDir(await inspect(s, "nodes", ids, options, flags.selection === true), out, false, say),
        ] as const;

      const { page: resolved, shots } = await inspect(s, "pageFrames", flags.page, options);

      if (!shots.length)
        throw new Problem(`Page "${resolved.name}" (${resolved.id}) holds no top-level or section frames to shoot.`);

      return [file, resolved, await writeShotDir(shots, out, false, say)] as const;
    });

    return {
      command: "shot",
      ok: true,
      file,
      page,
      node: !flags.selection && ids.length === 1 ? ids[0] : null,
      format: options.format,
      bounds: options.bounds,
      screens,
      warnings: [],
      files: screens.map((x) => x.file),
    };
  }

  const nodeId = id ? parseNodeId(id) : null;
  const options = exportOptions(flags, out);

  if (!nodeId && (options.format !== "png" || flags.bounds !== undefined))
    throw new Problem("A shot of the Figma tab is a PNG of the window. --format and --bounds need a node id.");

  const wait = flags.wait === true;
  const tab = await target(flags, "shot", false);
  const s = nodeId ? await figma(tab, wait, 600, waitLog) : await connect(tab);

  try {
    if (wait) await s.waitIdle(600, waitLog);

    if (!nodeId) await s.front();

    const shot = nodeId ? (await inspect(s, "nodes", [nodeId], options, false))[0] : undefined;

    if (nodeId && !shot) throw new Problem(`No exportable node with id ${nodeId}`);

    const data = shot ? shot.data : (await s.send<{ data: string }>("Page.captureScreenshot", { format: "png" })).data;

    // Without a node id the plugin API may be unavailable (for example, a view-only file), so fall back to the tab title.
    const status =
      nodeId || (await s.evaluate("typeof figma")) === "object" ? await inspect(s, "status", null, false, false) : null;

    const file = fileOf(s, status?.file ?? s.target.title.replace(/ – Figma$/, ""));
    write(out, Buffer.from(data, "base64"));
    say(out);

    return {
      command: "shot",
      ok: true,
      file,
      page: status?.page ?? null,
      node: nodeId,
      format: options.format,
      bounds: options.bounds,
      screens: shot ? [{ name: shot.name, id: shot.id, file: out }] : [],
      warnings: [],
      files: [out],
    };
  } finally {
    s.close();
  }
}

type ParityFlags = CommonFlags & {
  node?: string[];
  reference?: string;
  out?: string;
  bounds?: string;
  "max-mismatch"?: string;
};

export async function runParityCommand(
  typed: string | undefined,
  flags: ParityFlags,
  say: (line: string) => void,
): Promise<ParityResult> {
  const max = flags["max-mismatch"] === undefined ? undefined : Number(flags["max-mismatch"]);

  if (flags.node?.length || flags.reference !== undefined) {
    if (typed !== undefined) throw new Problem("Pass either a design folder or --node with --reference, not both.");

    if (flags.node?.length !== 1 || flags.reference === undefined)
      throw new Problem("parity --node compares one node id with the PNG named by --reference. Pass both.");
    const id = parseNodeId(flags.node[0]);
    const options: ExportOptions = { bounds: flags.bounds === "render" ? "render" : "layout" };

    return runNodeParity(
      id,
      flags.reference,
      flags.out ?? "out/parity",
      max,
      () =>
        withFigma(flags, "parity", async (s, file, page) => {
          const [shot] = await inspect(s, "nodes", [id], options, false);

          return [file, page, shot] as const;
        }),
      say,
    );
  }

  if (flags.out !== undefined || flags.bounds !== undefined)
    throw new Problem("--out and --bounds go with --node and --reference. A design's parity writes <dir>/out/parity/.");

  const dir = folderOf(typed);
  const build = builtDesign(dir);

  return runParity(
    dir,
    build,
    (nodes) =>
      withFigma(flags, "parity", async (s, file, page) => {
        if (file.key !== build.file) {
          throw new Problem(
            `${dir}/out/design.json records a build in the Figma file ${build.file}, but the open file is ${file.name} (${file.key}). Name that file with --file, or run the design here first.`,
          );
        }

        return [file, page, await inspect(s, "sections", nodes)] as const;
      }),
    max,
    say,
  );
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
