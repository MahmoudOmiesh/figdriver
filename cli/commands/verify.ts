import { extname } from "node:path";
import type { AuditRules, ExportFormat, ExportOptions } from "../../src/core/protocol";
import { write } from "../fs";
import { runNodeParity } from "../parity";
import type { AuditResult, ExportResult, ParityResult } from "../result";
import { exportScreens, inspect, reportAudit, withFigma, writeShotDir, type CommonFlags } from "../session";
import { auditReport, chosen, maxMismatchOf, Problem } from "../shared";
import { parseNodeId } from "../target";

const FORMATS: readonly ExportFormat[] = ["png", "svg", "pdf", "jpg"];

const EXTENSIONS = new Map<string, ExportFormat>([
  [".png", "png"],
  [".svg", "svg"],
  [".pdf", "pdf"],
  [".jpg", "jpg"],
  [".jpeg", "jpg"],
]);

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

  const targets = chosen(!!id || !!flags.node?.length, !!flags.selection, flags.page !== undefined, !!flags.screens);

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
          `${file.name} holds no screens built by figdriver. Pass --page <name> to export any page's frames, or build first with \`figdriver import run <dir> --file ${file.key}\`.`,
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
    throw new Problem("Pass both a node id and a reference PNG: figdriver parity <node-id> <reference.png>");

  const id = parseNodeId(nodeId);
  const options: ExportOptions = { bounds: flags.bounds === "render" ? "render" : "layout" };

  return runNodeParity(
    id,
    reference,
    flags.out ?? "out/parity",
    maxMismatchOf(flags),
    () =>
      withFigma(flags, "parity", async (s, file, page) => {
        const [shot] = await inspect(s, "nodes", [id], options, false);

        return [file, page, shot] as const;
      }),
    say,
  );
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
