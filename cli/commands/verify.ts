import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import type {
  AuditRules,
  ExportBounds,
  ExportFormat,
  ExportOptions,
  ImageFillExport,
  NodeTarget,
  RawImageFormat,
  ScreenShot,
} from "../../src/core/protocol";
import { truncateList } from "../../src/core/snapshot";
import type { Session } from "../cdp";
import { parityLimits, type ParityFlags, runNodeParity } from "../parity";
import type {
  Audit,
  AuditReport,
  AuditResult,
  ExportedImage,
  ExportResult,
  PageRef,
  ParityResult,
  Screen,
} from "../result";
import { inspect, withFigma, type CommonFlags } from "../session";
import { checkStatus, chosen, InvalidArgument, Problem, slug, swapIn, write } from "../shared";
import { nodeRef, parseNodeId, readFileTarget } from "../target";

export function screenFiles(dir: string, screens: { name: string; id: string }[], ext = "png") {
  const bases = screens.map((s) => slug(s.name) || "screen");
  const taken = new Set<string>();

  return screens.map((s, i) => {
    const raw = bases[i] ?? "screen";
    const base = bases.indexOf(raw) !== bases.lastIndexOf(raw) ? `${raw}-${slug(s.id)}` : raw;
    let name = base;

    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    taken.add(name);

    return `${dir}/${name}.${ext}`;
  });
}

export async function writeShotDir(
  shots: ScreenShot[],
  dir: string,
  replace: boolean,
  say: (line: string) => void,
): Promise<Screen[]> {
  const files = screenFiles(dir, shots, shots[0]?.format);
  mkdirSync(dirname(resolve(dir)), { recursive: true });
  const stage = mkdtempSync(join(dirname(resolve(dir)), ".screens-"));
  const out = join(stage, "out");
  mkdirSync(out, { recursive: true });

  try {
    shots.forEach(({ data }, i) => write(join(out, basename(files[i])), Buffer.from(data, "base64")));
    swapIn(replace ? [[out, dir]] : files.map((f) => [join(out, basename(f)), f]));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }

  for (const f of files) say(`  ${f}`);

  return shots.map(({ name, id }, i) => ({ name, id, file: files[i] }));
}

export async function exportScreens(
  s: Session,
  dir: string,
  design: string | null,
  options: ExportOptions,
  replace: boolean,
  say: (line: string) => void,
): Promise<Screen[]> {
  return writeShotDir(await inspect(s, "screens", design, options), dir, replace, say);
}

export function auditReport(audit: Audit, design: string | null, found = audit.owners.length > 0): AuditReport {
  if (design && !audit.owners.length)
    throw new Problem(
      `The open file holds no output of the design "${design}", so there is nothing to audit. Build it first: figdriver import run <dir>`,
    );

  return {
    ...audit,
    found,
    clean: Object.values(audit.problems).every((paths) => !paths.length),
  };
}

export function reportAudit(a: AuditReport, say: (line: string) => void, page?: PageRef) {
  const where = page && `page "${page.name}" (${page.id})`;

  if (!a.found) return say(where ? `audit: ${where} holds no layers` : "audit: found nothing built by figdriver");
  say(
    `audit: ${a.frames} frames, ${a.texts} texts, ${a.instances} instances, ${where ? `on ${where}` : `built by ${a.owners.join(", ")}`}`,
  );

  for (const [name, paths] of Object.entries(a.problems).filter(([, paths]) => paths.length)) {
    say(`  ✗ ${name} (${paths.length})`);

    for (const p of paths.slice(0, 10)) say(`      ${p}`);

    if (paths.length > 10) say(`      and ${paths.length - 10} more`);
  }

  if (a.clean)
    say(
      where
        ? "  ✓ no problems found"
        : "  ✓ every frame has auto layout, every text a text style, every instance its main, and no token color is painted raw",
    );
  const { offToken, offTokenColors, translucentTokenColors } = a.rawPaints;

  if (offToken)
    say(
      `  · ${offToken} paints use ${offTokenColors.length} colors the theme never named: ${offTokenColors.slice(0, 12).join(" ")}`,
    );

  if (translucentTokenColors) say(`  · ${translucentTokenColors} translucent token colors stay raw, by design`);
}

function boundsOf(typed: string | undefined, fallback: ExportBounds): ExportBounds {
  if (typed === undefined) return fallback;

  if (typed === "render" || typed === "layout") return typed;
  throw new InvalidArgument(`--bounds takes render or layout, not "${typed}".`);
}

export function detectImageFormat(bytes: Uint8Array): RawImageFormat {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return "png";

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";

  if (bytes.length >= 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "gif";

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "webp";

  return "bin";
}

const FORMATS: readonly ExportFormat[] = ["png", "svg", "pdf", "jpg"];

const EXTENSIONS = new Map<string, ExportFormat>([
  [".png", "png"],
  [".svg", "svg"],
  [".pdf", "pdf"],
  [".jpg", "jpg"],
  [".jpeg", "jpg"],
]);

type ExportFlags = { scale?: string; format?: string; bounds?: string; images?: boolean };

export function writeImageFills(outDir: string, exported: ImageFillExport, say: (line: string) => void) {
  const refsByHash = new Map<string, ExportedImage["nodes"]>();
  const filteredNodes: string[] = [];
  const mixedNodes: string[] = [];

  for (const node of exported.nodes) {
    if (node.mixed) mixedNodes.push(`${node.name} (${node.id})`);

    for (const ref of node.images) {
      if (ref.filtersApplied) filteredNodes.push(`${node.name} (${node.id})`);
      const list = refsByHash.get(ref.hash) ?? [];
      list.push({
        id: node.id,
        name: node.name,
        index: ref.index,
        scaleMode: ref.scaleMode,
        filtersApplied: ref.filtersApplied,
      });
      refsByHash.set(ref.hash, list);
    }
  }

  const images: ExportedImage[] = [];
  const files: string[] = [];
  const written = new Set<string>();

  if (exported.assets.length) mkdirSync(outDir, { recursive: true });

  for (const asset of exported.assets) {
    const bytes = Buffer.from(asset.data, "base64");
    const format = detectImageFormat(bytes);
    const sha1 = createHash("sha1").update(bytes).digest("hex");
    const file = join(outDir, `${sha1}.${format}`);

    if (!written.has(file)) {
      write(file, bytes);
      written.add(file);
      files.push(file);
      say(`  ${file}`);
    }

    images.push({
      hash: asset.hash,
      sha1,
      format,
      file,
      width: asset.width,
      height: asset.height,
      nodes: refsByHash.get(asset.hash) ?? [],
    });
  }

  const warnings: string[] = [];

  if (exported.missing.length)
    warnings.push(
      `Could not read ${exported.missing.length} image hash${exported.missing.length === 1 ? "" : "es"} from Figma.`,
    );

  if (filteredNodes.length)
    warnings.push(
      `Raw image bytes omit Figma color adjustments on ${truncateList(filteredNodes, 5)}. Export those nodes without --images for the graded render.`,
    );

  if (mixedNodes.length) warnings.push(`Skipped mixed text-range fills on ${truncateList(mixedNodes, 5)}.`);

  if (!images.length) say("No image fills found.");

  for (const warning of warnings) say(`! ${warning}`);

  return { images, files, warnings };
}

function exportOptions(flags: ExportFlags, file?: string) {
  const typed = flags.format;
  const format = FORMATS.find((f) => f === typed);

  if (typed !== undefined && !format)
    throw new InvalidArgument(`--format takes ${FORMATS.join(", ")}, not "${typed}".`);
  const ext = extname(file ?? "");
  const implied = EXTENSIONS.get(ext.toLowerCase());

  if (format && implied && format !== implied)
    throw new InvalidArgument(`${file} ends in ${ext}, but --format is ${format}. Make them agree.`);
  const chosen = format ?? implied ?? "png";

  if (flags.scale !== undefined && (chosen === "svg" || chosen === "pdf"))
    throw new InvalidArgument(`--scale sizes png and jpg exports. ${chosen} is a vector format, so leave it out.`);

  return {
    format: chosen,
    bounds: boundsOf(flags.bounds, "render"),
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
    throw new InvalidArgument(
      "Name the output file (with a node id) or output folder (with --node, --selection, --page, or --screens).",
    );

  const targets = chosen(!!id || !!flags.node?.length, !!flags.selection, flags.page !== undefined, !!flags.screens);

  if (targets === 0)
    throw new InvalidArgument(
      "Name what to export: pass a node id, --node <id>..., --selection, --page <name|id>, or --screens.",
    );

  if (targets > 1) throw new InvalidArgument("Pass one of a node id, --node, --selection, --page, or --screens.");

  if (flags.node?.length && id)
    throw new InvalidArgument("Pass either a positional node id or repeatable --node flags, not both.");

  const source = readFileTarget(flags, id ? [id] : (flags.node ?? []));
  const hasExportExt = EXTENSIONS.has(extname(out).toLowerCase());

  if (flags.images) {
    if (flags.screens)
      throw new InvalidArgument(
        "--images extracts original image fills from a node, --node, --selection, or --page, not --screens.",
      );

    if (flags.format !== undefined || flags.scale !== undefined || flags.bounds !== undefined)
      throw new InvalidArgument(
        "--images writes the original uploaded image bytes, so leave out --format, --scale, and --bounds.",
      );

    if (hasExportExt)
      throw new InvalidArgument(
        `"${out}" looks like a single file path, but --images writes a folder of extracted images. Pass an output folder instead.`,
      );

    const ids = id ? [nodeRef(id, source.file)] : (flags.node ?? []).map((n) => nodeRef(n, source.file));

    const target: NodeTarget =
      flags.page !== undefined
        ? { kind: "page", page: flags.page }
        : flags.selection
          ? { kind: "selection" }
          : { kind: "nodes", refs: ids };

    const [file, page, exported] = await withFigma(source, "export", async (s, file, current) => {
      const raw = await inspect(s, "imageFills", target);

      return [file, raw.page ?? current, raw] as const;
    });

    const { images, files, warnings } = writeImageFills(out, exported, say);

    return {
      command: "export",
      ok: true,
      file,
      page,
      node: !flags.selection && flags.page === undefined && ids.length === 1 ? exported.roots[0] : null,
      format: "images",
      bounds: "render",
      screens: [],
      images,
      warnings,
      files,
    };
  }

  const singleNodeId = id
    ? nodeRef(id, source.file)
    : flags.node?.length === 1 && hasExportExt
      ? nodeRef(flags.node[0], source.file)
      : null;

  if (singleNodeId) {
    const options = exportOptions(flags, out);

    const [file, page, shot] = await withFigma(source, "export", async (s, file, current) => {
      const { shots } = await inspect(s, "exportNodes", { kind: "nodes", refs: [singleNodeId] }, options);
      const [item] = shots;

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
      node: shot.id,
      format: options.format,
      bounds: options.bounds,
      screens: [{ name: shot.name, id: shot.id, file: out }],
      warnings: [],
      files: [out],
    };
  }

  if (hasExportExt)
    throw new InvalidArgument(
      `"${out}" looks like a single file path, but this export writes a folder. Pass an output folder instead.`,
    );

  const options = exportOptions(flags);
  const ids = (flags.node ?? []).map((n) => nodeRef(n, source.file));

  const [file, page, screens] = await withFigma(source, "export", async (s, file, current) => {
    if (flags.screens) {
      const built = await exportScreens(s, out, null, options, false, say);

      if (!built.length)
        throw new Problem(
          `${file.name} holds no screens built by figdriver. Pass --page <name> to export any page's frames, or build first with \`figdriver import run <dir> --file ${file.key}\`.`,
        );

      return [file, current, built] as const;
    }

    const target: NodeTarget =
      flags.page !== undefined
        ? { kind: "page", page: flags.page }
        : flags.selection
          ? { kind: "selection" }
          : { kind: "nodes", refs: ids };

    const { page: resolved, shots } = await inspect(s, "exportNodes", target, options);

    if (flags.page !== undefined && !shots.length) {
      const targetPage = resolved ?? current;

      throw new Problem(
        `Page "${targetPage.name}" (${targetPage.id}) in ${file.name} holds no top-level or section frames to export.`,
      );
    }

    return [file, resolved ?? current, await writeShotDir(shots, out, false, say)] as const;
  });

  return {
    command: "export",
    ok: true,
    file,
    page,
    node: !flags.selection && !flags.screens && flags.page === undefined && ids.length === 1 ? screens[0].id : null,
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
  flags: CommonFlags & ParityFlags & { out?: string; bounds?: string },
  say: (line: string) => void,
): Promise<ParityResult> {
  if (!nodeId || !reference)
    throw new InvalidArgument("Pass both a node id and a reference PNG: figdriver parity <node-id> <reference.png>");

  const id = parseNodeId(nodeId);
  const source = readFileTarget(flags, [nodeId]);
  const options: ExportOptions = { bounds: boundsOf(flags.bounds, "layout") };

  return runNodeParity(
    id,
    reference,
    flags.out ?? "out/parity",
    parityLimits(flags),
    () =>
      withFigma(source, "parity", async (s, file, page) => {
        const { shots } = await inspect(s, "exportNodes", { kind: "nodes", refs: [id] }, options);
        const [shot] = shots;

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

  return {
    command: "audit",
    ...checkStatus(audit.clean, "AUDIT_FAILED"),
    design: null,
    ruleset,
    file,
    page,
    audit,
    warnings: [],
    files: [],
  };
}
