import type { CommandEntry } from "../main";
import type { CheckCode, ErrorCode, SchemaFlag, SchemaResult } from "../result";
import { Problem } from "../shared";

const CODES: Record<ErrorCode | CheckCode, string> = {
  INVALID_ARGUMENT: "Flags or input are invalid and nothing ran. Fix them using next, usually the command's --help.",
  COMMAND_FAILED: "The command failed. Read error. After a write, check applied before retrying.",
  FILE_MISMATCH: "A layer link belongs to another file. Use links and --file from the same file.",
  BROWSER_UNAVAILABLE: 'No debugging browser is running. Run figdriver browser open "<file URL>".',
  FILE_NOT_OPEN: "The file is not open in the debugging browser. Open it with figdriver browser open.",
  DUPLICATE_TABS: "The file is open in several tabs. Run figdriver browser close --duplicates.",
  FILE_REQUIRED: "Writes need --file or FIGDRIVER_FILE.",
  WRITE_BUSY: "Another figdriver write is running in this tab. Retry with --wait.",
  AMBIGUOUS_TARGET: "Several layers match. Choose one of candidates and retry with its id or a longer path.",
  TARGET_NOT_FOUND: "No layer matches. Check candidates, or search with next.",
  LOCKED: "The layer or an ancestor is locked. Nothing changed. Ask the user to unlock it.",
  STALE_VALUE: "The layer no longer has the expected value. Nothing changed. Ask before overwriting it.",
  MIXED_TEXT: "The edit would flatten mixed text styles. Nothing changed. Use --replace within one style.",
  FONT_UNAVAILABLE: "A font on the layer cannot load. Nothing changed.",
  BOUND_VALUE: "The value is bound to a variable or style. Nothing changed. Leave it and report the binding.",
  EDIT_REFUSED: "The edit cannot be made safely as requested. Nothing changed. Read error.",
  WRITE_UNCERTAIN:
    "The write was interrupted and may be partial. Run figdriver doctor --json, inspect the affected layers and retry only missing changes.",
  OUTPUT_FAILED: "The edit was applied but its output failed. Do not repeat the edit.",
  VERIFICATION_FAILED:
    "The check found changes that differ from the request. Any edit stays applied. Read unexpected and report it.",
  PARITY_FAILED: "The image differs by more than the given limits. Open the comparison PNGs in files.",
  AUDIT_FAILED: "The audit found issues. Read audit for each one.",
  IMPORT_INCOMPLETE: "The build was left as a draft or its screens did not export. Read reason and warnings.",
  PREVIEW_FAILED:
    "This spec would make import run leave the build on a draft page. For gaps, narrow the rule or add a variant. For problems, fix the spec's text or sections.",
};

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

  const codes = path.length ? undefined : CODES;

  return { command: "schema", version, ok: true, commands, codes, files: [], warnings: [] };
}
