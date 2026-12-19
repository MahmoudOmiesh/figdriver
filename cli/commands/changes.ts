import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { SNAPSHOT_OPTIONS } from "../../src/core/inspect";
import type { Layer, NodeTarget } from "../../src/core/protocol";
import { compareLayers, indexLayers } from "../changes";
import type { ComparisonResult, SnapshotResult } from "../result";
import { inspect, withFigma, type CommonFlags } from "../session";
import { checkStatus, InvalidArgument, Problem } from "../shared";
import { nodeInFile, nodeRef, readFileTarget } from "../target";
import type { Session } from "../cdp";

type Baseline = { format: "figdriver/1"; file: string; page: string; root: Layer };

type Say = (line: string) => void;

async function capture(s: Session, target: NodeTarget) {
  const { page, layers } = await inspect(s, "layers", target, Number.MAX_SAFE_INTEGER, SNAPSHOT_OPTIONS);

  if (!page || layers.length !== 1) throw new Problem("Expected one snapshot root on a page.");

  return { page, root: layers[0] };
}

export async function runSnapshot(
  path: string | undefined,
  flags: CommonFlags & { node?: string[]; page?: string },
  say: Say,
): Promise<SnapshotResult> {
  if (!path) throw new InvalidArgument("Pass a new snapshot path, such as before.json.");

  if (existsSync(path)) throw new InvalidArgument(`Snapshot path ${path} already exists. Choose a new path.`);

  if (flags.node && (flags.node.length !== 1 || flags.page !== undefined))
    throw new InvalidArgument("Pass one --node or --page, or omit both for the current page.");

  return withFigma(readFileTarget(flags, flags.node ?? []), "snapshot", async (s, file, current) => {
    const id = flags.node && nodeRef(flags.node[0], file.key);

    const { page, root } = await capture(
      s,
      id ? { kind: "nodes", refs: [id] } : { kind: "page", page: flags.page ?? current.id },
    );

    const count = indexLayers(root).size;

    if (!file.key) throw new Problem("Snapshot needs a file key.");
    const baseline: Baseline = { format: "figdriver/1", file: file.key, page: page.id, root };
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(baseline), { flag: "wx", mode: 0o600 });
    say(`Saved ${count} layers under ${root.name} (${root.id}) to ${path}.`);

    return { command: "snapshot", ok: true, file, page, root: root.id, count, files: [path], warnings: [] };
  });
}

function readBaseline(path: string): Baseline {
  let saved: Baseline;

  try {
    saved = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new InvalidArgument(`Cannot read snapshot ${path}. Run figdriver snapshot <path> first.`);
  }

  if (saved?.format !== "figdriver/1" || !saved.file || !saved.page || !saved.root?.id)
    throw new InvalidArgument(`Invalid figdriver snapshot at ${path}.`);

  return saved;
}

export async function runComparison(
  command: "diff" | "verify",
  path: string | undefined,
  flags: CommonFlags & { only?: string[]; limit?: string; "stable-layout"?: boolean },
  say: Say,
): Promise<ComparisonResult> {
  if (!path) throw new InvalidArgument("Pass a snapshot path, such as before.json.");
  const saved = readBaseline(path);
  const only = command === "verify" ? (flags.only ?? []).map((id) => nodeInFile(id, saved.file)) : undefined;
  const limit = Number(flags.limit ?? 50);

  return withFigma(flags, command, async (s, file) => {
    if (file.key !== saved.file)
      throw new Problem(`Snapshot belongs to file ${saved.file}, not ${file.key}.`, {
        code: "FILE_MISMATCH",
        next: "figdriver doctor --json",
      });

    const target: NodeTarget =
      saved.root.type === "PAGE" ? { kind: "page", page: saved.page } : { kind: "nodes", refs: [saved.root.id] };

    const { root, page } = await capture(s, target);

    if (page.id !== saved.page) throw new Problem(`Snapshot root is no longer on page ${saved.page}.`);
    const { changes, layout, unexpected, unchanged } = compareLayers(saved.root, root, only);
    const warnings: string[] = [];

    if (command === "verify") {
      if (unexpected.length) warnings.push(`${unexpected.length} unexpected changes. First layer: ${unexpected[0]}.`);

      if (unchanged.length) warnings.push(`Expected changes under ${unchanged.join(", ")} were missing.`);

      if (flags["stable-layout"] && layout.length)
        warnings.push(`Layout changed on ${layout.length} layers, starting at ${layout[0]}.`);
    }

    const total = changes.length;
    const shown = changes.slice(0, limit);
    say(`${total} changed layers under ${root.name} (${root.id}), ${layout.length} with layout or structural changes.`);

    for (const c of shown) {
      say(`  ${c.kind}  ${c.id}  ${c.name}  ${c.fields.join(", ")}`);

      for (const v of c.values ?? [])
        say(
          `    ${v.field}  ${JSON.stringify(v.before)} → ${JSON.stringify(v.after)}${v.truncated ? " (truncated)" : ""}`,
        );
    }

    if (total > limit) say(`Showing ${limit} of ${total}. Increase --limit to see more.`);

    for (const warning of warnings) say(`! ${warning}`);

    return {
      command,
      ...checkStatus(!warnings.length, "VERIFICATION_FAILED"),
      file,
      page,
      snapshot: path,
      total,
      changes: shown,
      truncated: total > limit,
      layoutCount: layout.length,
      unexpectedCount: unexpected.length,
      layout: layout.slice(0, limit),
      unexpected: unexpected.slice(0, limit),
      unchanged,
      warnings,
      files: [],
    };
  });
}
