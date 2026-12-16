import type { CommandEntry } from "../main";
import type { SchemaFlag, SchemaResult } from "../result";
import { Problem } from "../shared";

export function runSchema(
  path: string[],
  entries: Record<string, CommandEntry>,
  options: Record<string, SchemaFlag>,
  version: string,
): SchemaResult {
  const commands: SchemaResult["commands"] = [];

  for (const [group, entry] of Object.entries(entries)) {
    if (path.length && group !== path[0]) continue;
    const leaves = entry.kind === "leaf" ? { "": entry } : entry.subcommands;

    for (const [sub, leaf] of Object.entries(leaves)) {
      if (path.length === 2 && sub !== path[1]) continue;
      const name = sub ? `${group} ${sub}` : group;
      const item = { name, summary: leaf.summary, usage: `figdriver ${name} ${leaf.args}` };

      if (!path.length) {
        commands.push(item);
        continue;
      }

      const flags: Record<string, SchemaFlag> = {};

      for (const flag of leaf.flags) {
        const { type, short } = options[flag];
        flags[flag] = { type, short, multiple: leaf.repeatable?.some((f) => f === flag) || undefined };
      }

      commands.push({
        ...item,
        details: leaf.details,
        examples: leaf.examples,
        inputExample: leaf.inputExample,
        writes: leaf.writes,
        flags,
      });
    }
  }

  if (!commands.length)
    throw new Problem(`Unknown command "${path.join(" ")}". Run figdriver schema.`, {
      code: "INVALID_ARGUMENT",
      next: "figdriver schema",
    });

  return { command: "schema", version, ok: true, commands, files: [], warnings: [] };
}
