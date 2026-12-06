import { existsSync, readFileSync } from "node:fs";
import type { TokenImportSummary } from "../../src/core/protocol";
import { write } from "../fs";
import type { FileRef, PageRef, TokensResult } from "../result";
import { DEFAULT_WAIT_SECONDS, inspect, withFigma, withWrite, type CommonFlags } from "../session";
import { Problem } from "../shared";
import { exportTokens, parseTokensFile, previewImport, type TokenFormat } from "../tokens";

const EXPORT_FORMATS = ["css", "tailwind", "dtcg"] as const satisfies readonly TokenFormat[];
const IMPORT_FORMATS = ["css", "dtcg"] as const satisfies readonly TokenFormat[];

/** `--format`, else DTCG for a .json file and CSS for any other. */
function formatOf<F extends TokenFormat>(formats: readonly F[], path: string, typed: string | undefined) {
  const format = formats.find((f) => f === (typed ?? (/\.json$/i.test(path) ? "dtcg" : "css")));

  if (!format) throw new Problem(`--format takes ${formats.join(", ")}, not "${typed}".`);

  return format;
}

export async function runTokensExport(
  path: string | undefined,
  flags: CommonFlags & { format?: string; collection?: string; strict?: boolean },
  say: (line: string) => void,
): Promise<TokensResult> {
  if (!path) throw new Problem("Name the tokens file to write, such as tokens.css or tokens.json.");
  const format = formatOf(EXPORT_FORMATS, path, flags.format);

  const [file, page, inventory] = await withFigma(
    flags,
    "tokens export",
    async (s, file, page) => [file, page, await inspect(s, "inventory")] as const,
  );

  const { text, warnings, count } = exportTokens(inventory.collections, format, {
    collection: flags.collection,
    strict: flags.strict,
  });

  write(path, text);
  say(`${path}  ${count} variables as ${format}`);

  for (const warning of warnings) say(`! ${warning}`);

  return { command: "tokens export", ok: true, action: "export", format, count, file, page, warnings, files: [path] };
}

export async function runTokensImport(
  path: string | undefined,
  flags: CommonFlags & { format?: string; collection?: string; "dry-run"?: boolean },
  say: (line: string) => void,
): Promise<TokensResult> {
  if (!path) throw new Problem("Name the tokens file to read, such as tokens.css or tokens.json.");
  const format = formatOf(IMPORT_FORMATS, path, flags.format);

  if (!existsSync(path)) throw new Problem(`No tokens file at ${path}.`);

  const { plan, warnings } = parseTokensFile(readFileSync(path, "utf8"), format, flags.collection);

  if (!plan.variables.length)
    throw new Problem(
      `${path} holds no color, dimension, or number tokens to import.${warnings.length ? ` ${warnings.join(" ")}` : ""}`,
    );

  for (const warning of warnings) say(`! ${warning}`);
  const count = plan.variables.length;

  const done = (imported: TokenImportSummary, file: FileRef, page: PageRef, dryRun?: true): TokensResult => {
    say(
      `${dryRun ? "Would import" : "Imported"} into "${imported.collection}": ${imported.created} created, ${imported.updated} updated; modes ${imported.modes.join(", ")}`,
    );

    for (const warning of imported.warnings) say(`! ${warning}`);

    return {
      command: "tokens import",
      ok: true,
      action: "import",
      format,
      dryRun,
      count,
      imported,
      file,
      page,
      warnings: [...warnings, ...imported.warnings],
      files: [],
    };
  };

  if (flags["dry-run"])
    return withFigma(flags, "tokens import", async (s, file, page) =>
      done(previewImport(plan, await inspect(s, "inventory")), file, page, true),
    );

  return withWrite(
    flags,
    "tokens import",
    DEFAULT_WAIT_SECONDS,
    {
      prepare: (_s, status) => {
        if (!status.capabilities.write || !status.capabilities.variables)
          throw new Problem(`The ${status.editor} editor cannot write variables, so nothing was imported.`);
      },
    },
    `figdriver.importTokens(${JSON.stringify(plan)})`,
    (_s, file, page, imported: TokenImportSummary) => done(imported, file, page),
  );
}
