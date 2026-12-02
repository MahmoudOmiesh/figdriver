import { existsSync, readFileSync } from "node:fs";
import type { TabStatus, TokenImportSummary } from "../../src/core/protocol";
import { figma } from "../cdp";
import { write } from "../fs";
import type { TokensResult } from "../result";
import { fileOf, inspect, target, waitLog, withFigma, type CommonFlags } from "../session";
import { Problem } from "../shared";
import { exportTokens, parseTokensFile, previewImport, type TokenFormat } from "../tokens";

type TokensFlags = CommonFlags & { format?: string; collection?: string; strict?: boolean; "dry-run"?: boolean };

const FORMATS: TokenFormat[] = ["css", "tailwind", "dtcg"];

/** --format, else dtcg for a .json file and css for any other. */
function formatOf(path: string, typed: string | undefined): TokenFormat {
  if (typed === undefined) return /\.json$/i.test(path) ? "dtcg" : "css";
  const format = FORMATS.find((f) => f === typed);

  if (!format) throw new Problem(`--format takes ${FORMATS.join(", ")}, not "${typed}".`);

  return format;
}

function report(summary: TokenImportSummary, dryRun: boolean, say: (line: string) => void) {
  say(
    `${dryRun ? "Would import" : "Imported"} into "${summary.collection}": ${summary.created} created, ${summary.updated} updated; modes ${summary.modes.join(", ")}`,
  );
}

export async function runTokens(
  action: string | undefined,
  path: string | undefined,
  flags: TokensFlags,
  say: (line: string) => void,
): Promise<TokensResult> {
  if (action !== "export" && action !== "import")
    throw new Problem("Name the action: figwright tokens export <out-file>, or figwright tokens import <in-file>.");

  if (!path) throw new Problem(`Name the tokens file to ${action === "export" ? "write" : "read"}.`);
  const format = formatOf(path, flags.format);

  if (action === "export") {
    if (flags["dry-run"]) throw new Problem("--dry-run previews an import. Leave it out of tokens export.");

    const [file, page, inventory] = await withFigma(
      flags,
      "tokens",
      async (s, file, page) => [file, page, await inspect(s, "inventory")] as const,
    );

    const { text, warnings, count } = exportTokens(inventory.collections, format, {
      collection: flags.collection,
      strict: flags.strict,
    });

    write(path, text);
    say(`${path}  ${count} variables as ${format}`);

    for (const warning of warnings) say(`! ${warning}`);

    return { command: "tokens", ok: true, action, format, count, file, page, warnings, files: [path] };
  }

  if (flags.strict) throw new Problem("--strict checks an export. Leave it out of tokens import.");

  if (!existsSync(path)) throw new Problem(`No tokens file at ${path}.`);

  const { plan, warnings } = parseTokensFile(
    readFileSync(path, "utf8"),
    format === "dtcg" ? "dtcg" : "css",
    flags.collection,
  );

  if (!plan.variables.length)
    throw new Problem(
      `${path} holds no color, dimension, or number tokens to import.${warnings.length ? ` ${warnings.join(" ")}` : ""}`,
    );

  for (const warning of warnings) say(`! ${warning}`);
  const count = plan.variables.length;

  if (flags["dry-run"]) {
    const [file, page, imported] = await withFigma(
      flags,
      "tokens",
      async (s, file, page) => [file, page, previewImport(plan, await inspect(s, "inventory"))] as const,
    );

    report(imported, true, say);

    for (const warning of imported.warnings) say(`! ${warning}`);

    return {
      command: "tokens",
      ok: true,
      action,
      format,
      dryRun: true,
      count,
      imported,
      file,
      page,
      warnings: [...warnings, ...imported.warnings],
      files: [],
    };
  }

  const wait = flags.wait === true;
  const s = await figma(await target(flags, "tokens import", true), wait, 600, waitLog);

  try {
    let status!: TabStatus;

    const imported = await s.write<TokenImportSummary>(
      "tokens import",
      async () => {
        status = await inspect(s, "status", null, false, false);

        if (!status.capabilities.write || !status.capabilities.variables)
          throw new Problem(`The ${status.editor} editor cannot write variables, so nothing was imported.`);
      },
      `figwright.importTokens(${JSON.stringify(plan)})`,
      600,
      wait,
      waitLog,
    );

    report(imported, false, say);

    for (const warning of imported.warnings) say(`! ${warning}`);

    return {
      command: "tokens",
      ok: true,
      action,
      format,
      count,
      imported,
      file: fileOf(s, status.file),
      page: status.page,
      warnings: [...warnings, ...imported.warnings],
      files: [],
    };
  } finally {
    s.close();
  }
}
