import { connect, figma } from "../cdp";
import { write } from "../fs";
import type { AuditResult, ExportResult, InspectResult, ShotResult } from "../result";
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
    const status = nodeId || (await s.evaluate("typeof figma")) === "object" ? await inspect(s, "status") : null;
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

export async function runInspect(
  flags: CommonFlags & {
    node?: string[];
    page?: string;
    selection?: boolean;
    depth?: string;
    css?: string;
    json?: boolean;
  },
  say: (line: string) => void,
): Promise<InspectResult | void> {
  if (flags.css) {
    if (flags.node?.length || flags.selection || flags.page !== undefined)
      throw new Problem("--css reads the whole file. Leave out --node, --page, and --selection.");
    const css = flags.css;

    const [file, page, result] = await withFigma(
      flags,
      "inspect",
      async (s, file, page) => [file, page, await inspect(s, "inventory")] as const,
    );

    const { css: text, warnings } = cssOf(result.collections);
    write(css, text);
    say(`${css}  ${text.split("\n").filter((l) => l.startsWith("  --")).length} custom properties`);

    for (const warning of warnings) say(`! ${warning}`);

    return { command: "inspect", ok: true, file, page, result, warnings, files: [css] };
  }

  const targetsCount = Number(!!flags.node?.length) + Number(!!flags.selection) + Number(flags.page !== undefined);

  if (targetsCount > 1) throw new Problem("Pass at most one of --node, --page, or --selection.");

  const nodeIds = flags.node?.map(parseNodeId) ?? [];
  const depth = Number(flags.depth ?? 3);

  const [file, page, result] = await withFigma(flags, "inspect", async (s, file, current) => {
    if (flags.page !== undefined) {
      const resolved = await inspect(s, "pageLayers", flags.page, depth);

      return [file, resolved.page, resolved.layers] as const;
    }

    return [
      file,
      current,
      nodeIds.length || flags.selection
        ? await inspect(s, "layers", nodeIds, !!flags.selection, depth)
        : await inspect(s, "inventory"),
    ] as const;
  });

  if (!flags.json) return console.log(JSON.stringify(result, null, 1));

  return { command: "inspect", ok: true, file, page, result, warnings: [], files: [] };
}

export async function runTree(flags: CommonFlags) {
  await withFigma(flags, "tree", async (s) => console.log(JSON.stringify(await inspect(s, "tree"), null, 1)));
}
