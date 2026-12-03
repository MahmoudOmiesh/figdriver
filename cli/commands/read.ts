import { extname } from "node:path";
import type {
  AuditRules,
  ExportFormat,
  ExportOptions,
  FindQuery,
  InspectInclude,
  Layer,
} from "../../src/core/protocol";
import { write } from "../fs";
import { runNodeParity, runParity } from "../parity";
import type { AuditResult, ExportResult, FindResult, InspectResult, ParityResult } from "../result";
import {
  builtDesign,
  exportScreens,
  folderOf,
  inspect,
  reportAudit,
  withFigma,
  writeShotDir,
  type CommonFlags,
} from "../session";
import { auditReport, Problem } from "../shared";
import { parseNodeId } from "../target";

const FORMATS: readonly ExportFormat[] = ["png", "svg", "pdf", "jpg"];

const EXTENSIONS = new Map<string, ExportFormat>([
  [".png", "png"],
  [".svg", "svg"],
  [".pdf", "pdf"],
  [".jpg", "jpg"],
  [".jpeg", "jpg"],
]);

const INSPECT_OVERFLOW_CHARS = 16_000;

type ExportFlags = { scale?: string; format?: string; bounds?: string };

/** `--format`, or else the extension of a single output file, or else `png`. Vector formats take no `--scale`. */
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

export async function runAuditPage(
  flags: CommonFlags & { page?: string; ruleset?: string },
  say: (line: string) => void,
): Promise<AuditResult> {
  const ruleset: AuditRules = flags.ruleset === "run" ? "run" : "authored";

  const [file, raw] = await withFigma(
    flags,
    "audit",
    async (s, file, current) => [file, await inspect(s, "auditPage", flags.page ?? current.id, ruleset)] as const,
  );

  const { page, layers, ...rest } = raw;
  const audit = auditReport(rest, null, layers > 0);
  reportAudit(audit, say, page);

  return { command: "audit", ok: audit.clean, design: null, ruleset, file, page, audit, warnings: [], files: [] };
}

export async function runImportAudit(
  dir: string | undefined,
  flags: CommonFlags & { ruleset?: string },
  say: (line: string) => void,
): Promise<AuditResult> {
  const ruleset: AuditRules = flags.ruleset === "authored" ? "authored" : "run";
  const build = dir === undefined ? null : builtDesign(folderOf(dir));
  // A run that kept its build on a draft page records the draft's owner: audit that, as `import parity` compares it.
  const owner = build?.owner ?? null;

  const [file, page, raw] = await withFigma(
    flags,
    "import audit",
    async (s, file, page) => [file, page, await inspect(s, "audit", owner, ruleset)] as const,
  );

  const audit = auditReport(raw, owner);
  reportAudit(audit, say);

  return {
    command: "import audit",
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
  out: string | undefined,
  id: string | undefined,
  flags: CommonFlags & ExportFlags & { node?: string[]; selection?: boolean; page?: string; screens?: boolean },
  say: (line: string) => void,
): Promise<ExportResult> {
  if (!out)
    throw new Problem(
      "Name the output file (with a node id) or output folder (with --node, --selection, --page, or --screens).",
    );

  const hasNode = !!id || !!flags.node?.length;

  const targets =
    Number(hasNode) + Number(!!flags.selection) + Number(flags.page !== undefined) + Number(!!flags.screens);

  if (targets === 0)
    throw new Problem(
      "Name what to export: pass a node id, --node <id>..., --selection, --page <name|id>, or --screens.",
    );

  if (targets > 1) throw new Problem("Pass one of a node id, --node, --selection, --page, or --screens.");

  if (flags.node?.length && id)
    throw new Problem("Pass either a positional node id or repeatable --node flags, not both.");

  const hasExportExt = EXTENSIONS.has(extname(out).toLowerCase());

  const singleNodeId = id
    ? parseNodeId(id)
    : flags.node?.length === 1 && hasExportExt
      ? parseNodeId(flags.node[0])
      : null;

  if (singleNodeId) {
    const options = exportOptions(flags, out);

    const [file, page, shot] = await withFigma(flags, "export", async (s, file, current) => {
      const [item] = await inspect(s, "nodes", [singleNodeId], options, false);

      if (!item) throw new Problem(`No exportable node with id ${singleNodeId}`);

      return [file, current, item] as const;
    });

    write(out, Buffer.from(shot.data, "base64"));
    say(out);

    return {
      command: "export",
      ok: true,
      file,
      page,
      node: singleNodeId,
      format: options.format,
      bounds: options.bounds,
      screens: [{ name: shot.name, id: shot.id, file: out }],
      warnings: [],
      files: [out],
    };
  }

  if (hasExportExt)
    throw new Problem(
      `"${out}" looks like a single file path, but this export writes a folder. Pass an output folder instead.`,
    );

  const options = exportOptions(flags);
  const ids = (flags.node ?? []).map(parseNodeId);

  const [file, page, screens] = await withFigma(flags, "export", async (s, file, current) => {
    if (flags.screens) {
      const built = await exportScreens(s, out, null, options, false, say);

      if (!built.length)
        throw new Problem(
          `${file.name} holds no screens built by figwright. Pass --page <name> to export any page's frames, or build first with \`figwright import run <dir> --file ${file.key}\`.`,
        );

      return [file, current, built] as const;
    }

    if (flags.page !== undefined) {
      const { page: resolved, shots } = await inspect(s, "pageFrames", flags.page, options);

      if (!shots.length)
        throw new Problem(
          `Page "${resolved.name}" (${resolved.id}) in ${file.name} holds no top-level or section frames to export.`,
        );

      return [file, resolved, await writeShotDir(shots, out, false, say)] as const;
    }

    return [
      file,
      current,
      await writeShotDir(await inspect(s, "nodes", ids, options, flags.selection === true), out, false, say),
    ] as const;
  });

  return {
    command: "export",
    ok: true,
    file,
    page,
    node: !flags.selection && !flags.screens && flags.page === undefined && ids.length === 1 ? ids[0] : null,
    format: options.format,
    bounds: options.bounds,
    screens,
    warnings: [],
    files: screens.map((x) => x.file),
  };
}

export async function runNodeParityCommand(
  nodeId: string | undefined,
  reference: string | undefined,
  flags: CommonFlags & { out?: string; bounds?: string; "max-mismatch"?: string },
  say: (line: string) => void,
): Promise<ParityResult> {
  if (!nodeId || !reference)
    throw new Problem("Pass both a node id and a reference PNG: figwright parity <node-id> <reference.png>");

  const id = parseNodeId(nodeId);
  const max = flags["max-mismatch"] === undefined ? undefined : Number(flags["max-mismatch"]);
  const options: ExportOptions = { bounds: flags.bounds === "render" ? "render" : "layout" };

  return runNodeParity(
    id,
    reference,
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

export async function runImportParityCommand(
  typed: string | undefined,
  flags: CommonFlags & { "max-mismatch"?: string },
  say: (line: string) => void,
): Promise<ParityResult> {
  const max = flags["max-mismatch"] === undefined ? undefined : Number(flags["max-mismatch"]);
  const dir = folderOf(typed);
  const build = builtDesign(dir);

  return runParity(
    dir,
    build,
    (nodes) =>
      withFigma(flags, "import parity", async (s, file, page) => {
        if (file.key !== build.file) {
          throw new Problem(
            `${dir}/out/design.json records a build in the Figma file ${build.file}, but the open file is ${file.name} (${file.key}). Name that file with --file, or run \`figwright import run ${dir}\` here first.`,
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

function summarizeOverflow(layers: Layer[], size: number, pageName?: string, nodeId?: string) {
  const kb = (size / 1024).toFixed(1);
  const top = layers.slice(0, 12).map((l) => `  ${l.id}  ${l.type}  ${l.name}`);
  const more = layers.length > 12 ? [`  … and ${layers.length - 12} more top-level nodes`] : [];

  const narrow = nodeId
    ? `figwright find --under ${nodeId} --type TEXT,INSTANCE`
    : pageName
      ? `figwright find --page ${JSON.stringify(pageName)} --type TEXT,INSTANCE`
      : `figwright find --type TEXT,INSTANCE`;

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
  const layered = !!flags.node?.length || !!flags.selection || flags.page !== undefined;

  if ((flags.depth !== undefined || flags.include !== undefined || flags["expand-instances"]) && !layered)
    throw new Problem(
      "--depth, --include, and --expand-instances describe layers. Pass them with --node, --page, or --selection.",
    );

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

  const scopes = Number(flags.under !== undefined) + Number(flags.page !== undefined) + Number(!!flags["all-pages"]);

  if (scopes > 1) throw new Problem("Pass at most one scope: --page, --all-pages, or --under.");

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
