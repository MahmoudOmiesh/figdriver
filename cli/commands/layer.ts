import type { EditAction, NodeTarget } from "../../src/core/protocol";
import type { EditResult } from "../result";
import { withWriteInspect, type CommonFlags } from "../session";
import { chosen, Problem } from "../shared";
import { nodeInFile } from "../target";

type Flags = CommonFlags & {
  node?: string[];
  under?: string;
  selection?: boolean;
  "dry-run"?: boolean;
  value?: string;
  replace?: string;
  expect?: string;
  set?: string[];
  color?: string;
};

function actionOf(kind: EditAction["kind"], flags: Flags): EditAction {
  if (kind === "text") {
    if (flags.value === undefined) throw new Problem("Pass --value with the new text.");

    if (flags.replace === "") throw new Problem("--replace needs nonempty text.");

    if (flags.under !== undefined && !flags.expect)
      throw new Problem("With --under, pass --expect with the exact current label.");

    return { kind, value: flags.value, expect: flags.expect, replace: flags.replace, under: flags.under !== undefined };
  }

  if (kind === "fill") {
    if (!flags.color || !/^#[0-9a-f]{6}$/i.test(flags.color))
      throw new Problem('Pass --color with a quoted six-digit hex color such as "#635bff".');

    return { kind, color: flags.color.toLowerCase() };
  }

  if (!flags.set?.length) throw new Problem("Pass --set Name=Value at least once.");

  return {
    kind,
    assignments: flags.set.map((pair) => {
      const i = pair.indexOf("=");

      const name = i < 0 ? "" : pair.slice(0, i).trim();

      if (!name) throw new Problem("Use --set Name=Value for each property.");

      return [name, pair.slice(i + 1)];
    }),
  };
}

export async function runEdit(
  kind: EditAction["kind"],
  flags: Flags,
  say: (line: string) => void,
): Promise<EditResult> {
  if ((flags.node?.length ?? 0) > 1 || chosen(!!flags.node?.length, !!flags.selection, flags.under !== undefined) !== 1)
    throw new Problem(
      kind === "text"
        ? "Pass exactly one --node <id>, --selection or --under <id>."
        : "Pass exactly one --node <id> or --selection.",
    );
  const action = actionOf(kind, flags);
  const node = flags.node?.[0] ?? flags.under;

  const target: NodeTarget =
    node === undefined
      ? { kind: "selection" }
      : { kind: "nodes", ids: [nodeInFile(node, flags.file ?? process.env.FIGDRIVER_FILE)] };

  const dryRun = !!flags["dry-run"];
  const command = `edit ${kind}` as const;

  return withWriteInspect(
    flags,
    command,
    120,
    { readOnly: dryRun },
    "edit",
    [target, action, dryRun],
    (_s, file, _page, edited) => {
      const { changes, target, node } = edited;
      const status = dryRun ? "Preview" : changes.length ? "Updated" : "Unchanged";
      const via = target === node ? "" : ` via bound text ${node}`;
      say(`${status} ${target}${via}`);

      for (const c of changes) say(`  ${c.field}  ${JSON.stringify(c.before)} → ${JSON.stringify(c.after)}`);

      return {
        command,
        ok: true,
        file,
        ...edited,
        dryRun,
        applied: !dryRun && changes.length > 0,
        warnings: [],
        files: [],
      };
    },
  );
}
