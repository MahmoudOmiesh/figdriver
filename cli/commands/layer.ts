import { existsSync, mkdirSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { EditAction, EditedLayer, EditReport, NodeTarget } from "../../src/core/protocol";
import { messageOf } from "../../src/core/snapshot";
import type { BatchInput, BatchResult, EditResult } from "../result";
import { withWriteInspect, type CommonFlags } from "../session";
import { checkStatus, chosen, InvalidArgument, Problem } from "../shared";
import { nodeRef, readFileTarget } from "../target";
import { verifyEdits } from "../verify-edit";

type Flags = CommonFlags & {
  node?: string[];
  under?: string;
  selection?: boolean;
  "dry-run"?: boolean;
  verify?: boolean;
  "stable-layout"?: boolean;
  out?: string;
  value?: string;
  replace?: string;
  expect?: string;
  set?: string[];
  color?: string;
};

function actionOf(kind: EditAction["kind"], flags: Flags): EditAction {
  if (kind === "text") {
    if (flags.value === undefined) throw new InvalidArgument("Pass --value with the new text.");

    if (flags.replace === "") throw new InvalidArgument("--replace needs nonempty text.");

    const text = { kind, value: flags.value, replace: flags.replace } as const;

    if (flags.replace !== undefined && flags.expect === undefined && flags.value.includes(flags.replace))
      throw new InvalidArgument(
        "--value contains --replace, so running this again would replace it again. Pass --expect with the label's full current text.",
      );

    if (flags.under === undefined) return { ...text, expect: flags.expect };

    if (flags.expect !== undefined) return { ...text, under: true, expect: flags.expect };

    if (flags.replace === undefined)
      throw new InvalidArgument(
        "With --under, pass --expect with the exact current label, or --replace with a unique substring.",
      );

    return { ...text, under: true, replace: flags.replace };
  }

  if (kind === "fill") {
    if (!flags.color || !/^#[0-9a-f]{6}$/i.test(flags.color))
      throw new InvalidArgument('Pass --color with a quoted six-digit hex color such as "#635bff".');

    return { kind, color: flags.color.toLowerCase() };
  }

  if (!flags.set?.length) throw new InvalidArgument("Pass --set Name=Value at least once.");

  return {
    kind,
    assignments: flags.set.map((pair) => {
      const i = pair.indexOf("=");

      const name = i < 0 ? "" : pair.slice(0, i).trim();

      if (!name) throw new InvalidArgument("Use --set Name=Value for each property.");

      return [name, pair.slice(i + 1)];
    }),
  };
}

function readBatch(path: string | undefined) {
  if (!path) throw new InvalidArgument("Pass a JSON file with edits, or - to read stdin.");
  let batch: BatchInput;

  try {
    batch = JSON.parse(readFileSync(path === "-" ? 0 : path, "utf8"));
  } catch (e) {
    throw new InvalidArgument(`Cannot read batch from ${path === "-" ? "stdin" : path}. ${messageOf(e)}`);
  }

  const extra = Object.keys(batch ?? {}).find((key) => key !== "under" && key !== "edits");

  if (extra !== undefined)
    throw new InvalidArgument(`Batch has unsupported field ${JSON.stringify(extra)}. Use only under and edits.`);

  if (!Array.isArray(batch?.edits) || !batch.edits.length)
    throw new InvalidArgument("Expected a nonempty edits array.");

  if (batch.under !== undefined && (!batch.under || batch.under.constructor !== String))
    throw new InvalidArgument("under must be a nonempty layer id or path.");
  const seen = new Set<string>();

  const actions = batch.edits.map((item, index): EditAction => {
    const field = Object.keys(item ?? {}).find((key) => !["type", "expect", "value", "node"].includes(key));

    if (field !== undefined)
      throw new InvalidArgument(
        `Edit ${index + 1} has unsupported field ${JSON.stringify(field)}. Use only type, expect, value and node.`,
      );

    if (
      item?.type !== "text" ||
      !item.expect ||
      item.expect.constructor !== String ||
      item.value?.constructor !== String ||
      (item.node !== undefined && (!item.node || item.node.constructor !== String))
    )
      throw new InvalidArgument(
        `Edit ${index + 1} needs type "text", a nonempty expect, a string value and, if present, a nonempty node.`,
      );

    if (item.node !== undefined) return { kind: "text", node: item.node, expect: item.expect, value: item.value };

    if (batch.under === undefined)
      throw new InvalidArgument(`Edit ${index + 1} has no node. Add under to the batch or node to the edit.`);

    if (seen.has(item.expect))
      throw new InvalidArgument(`Edit ${index + 1} repeats a label. Use distinct expect values or a node per edit.`);
    seen.add(item.expect);

    return { kind: "text", under: true, expect: item.expect, value: item.value };
  });

  if (batch.edits.some((e) => e.expect !== e.value && seen.has(e.value)))
    throw new InvalidArgument(
      "A replacement must not match a scoped edit's expect value. Use separate edits for chained changes.",
    );

  return { node: batch.under ?? batch.edits[0].node, actions };
}

function request(kind: EditAction["kind"] | "batch", flags: Flags, path?: string) {
  if (kind === "batch") return readBatch(path);

  if (chosen(!!flags.node?.length, !!flags.selection, flags.under !== undefined) !== 1)
    throw new InvalidArgument(
      kind === "text"
        ? "Pass exactly one --node <id>, --selection or --under <id>."
        : "Pass exactly one --node <id> or --selection.",
    );

  return { node: flags.node?.[0] ?? flags.under, actions: [actionOf(kind, flags)] };
}

function writeImages(dir: string, images: EditReport["images"]) {
  if (!images) throw new Error("Missing review images.");
  const files: string[] = [];

  for (const key of ["before", "after"] as const) {
    const path = join(dir, key + ".png");
    writeFileSync(path, Buffer.from(images[key], "base64"), { flag: "wx", mode: 0o600 });
    files.push(path);
  }

  return files;
}

function printEdits(edits: EditedLayer[], dryRun: boolean, say: (line: string) => void) {
  for (const { changes, target, node } of edits) {
    const status = dryRun ? "Preview" : changes.length ? "Updated" : "Unchanged";
    const via = target === node ? "" : ` via bound text ${node}`;
    say(`${status} ${target}${via}`);

    for (const c of changes) say(`  ${c.field}  ${JSON.stringify(c.before)} → ${JSON.stringify(c.after)}`);
  }
}

export async function runEdit(
  kind: EditAction["kind"] | "batch",
  flags: Flags,
  say: (line: string) => void,
  path?: string,
): Promise<EditResult | BatchResult> {
  const dryRun = !!flags["dry-run"];
  const verify = !!flags.verify;
  const dir = flags.out;

  if (dryRun && verify) throw new InvalidArgument("Pass --dry-run or --verify, not both.");

  if (!verify && (dir !== undefined || flags["stable-layout"]))
    throw new InvalidArgument("--out and --stable-layout require --verify.");

  if (dir !== undefined && (!dir || existsSync(dir)))
    throw new InvalidArgument("Pass a new directory to --out. Existing paths are never overwritten.");
  const { node, actions } = request(kind, flags, path);
  const command = `edit ${kind}` as const;
  let reserved = false;
  let applied: boolean | null = false;

  try {
    const links = actions.flatMap((a) => (a.kind === "text" && a.node ? [a.node] : []));

    if (node !== undefined) links.push(node);
    const source = dryRun ? readFileTarget(flags, links) : flags;
    const file = source.file ?? process.env.FIGDRIVER_FILE;

    for (const action of actions) {
      if (action.kind === "text" && action.node !== undefined) action.node = nodeRef(action.node, file);
    }

    const target: NodeTarget =
      node === undefined ? { kind: "selection" } : { kind: "nodes", refs: [nodeRef(node, file)] };

    return await withWriteInspect(
      source,
      command,
      verify ? 300 : 120,
      {
        readOnly: dryRun,
        prepare() {
          if (dir) {
            mkdirSync(dirname(dir), { recursive: true });
            mkdirSync(dir, { mode: 0o700 });
            reserved = true;
          }

          if (!dryRun) applied = null;
        },
      },
      "edit",
      [target, actions, { dryRun, verify, images: !!dir }],
      (_s, file, _page, report): EditResult | BatchResult => {
        if ("error" in report) {
          const { error, ...details } = report;
          applied = report.applied;
          throw new Problem(error, details);
        }

        const { edits, snapshots, images } = report;
        applied = !dryRun && edits.some((e) => e.changes.length > 0);
        const files = dir ? writeImages(dir, images) : [];
        reserved = false;

        for (const file of files) say(file);
        printEdits(edits, dryRun, say);

        if (verify && !snapshots) throw new Error("Missing verification snapshots.");

        const verification = snapshots
          ? verifyEdits(snapshots.before, snapshots.after, actions, edits, flags["stable-layout"])
          : undefined;

        const verified = verification ? verification.unexpectedCount === 0 : undefined;
        const warnings: string[] = [];

        if (verification) {
          say(
            `Checked ${verification.checked} layers on page ${verification.page}. ${verification.total} changed, ${verification.unexpectedCount} differ from the expected result.`,
          );

          for (const c of verification.reflow) say(`  auto layout ${c.kind} ${c.id} ${c.name} ${c.fields.join(", ")}`);

          if (!verified) {
            warnings.push(
              "Verification failed. Inspect the differences before retrying. Changes have not been rolled back.",
            );
            say(warnings[0]);

            for (const c of verification.unexpected) say(`  ${c.kind} ${c.id} ${c.name} ${c.fields.join(", ")}`);
          }
        }

        const outcome: EditResult["outcome"] = dryRun ? "preview" : applied ? "applied" : "unchanged";

        const common = {
          ...checkStatus(verified !== false, "VERIFICATION_FAILED"),
          file,
          page: edits[0].page,
          applied,
          dryRun,
          outcome,
          files,
          warnings,
          verified,
          verification,
          imageNode: images?.node,
        };

        return command === "edit batch" ? { command, ...common, edits } : { command, ...common, ...edits[0] };
      },
    );
  } catch (e) {
    if (e instanceof Problem && e.details.applied !== undefined) throw e;

    if (applied !== false)
      throw new Problem(`${messageOf(e)} Changes may already be applied. Inspect before retrying.`, {
        code: applied === null ? "WRITE_UNCERTAIN" : "OUTPUT_FAILED",
        applied,
        next: "figdriver doctor --json",
      });
    throw new Problem(messageOf(e), { ...(e instanceof Problem ? e.details : undefined), applied: false });
  } finally {
    if (reserved && dir) {
      try {
        rmdirSync(dir);
      } catch {}
    }
  }
}
