import { existsSync, readFileSync } from "node:fs";
import { buildDesign, bundleEval } from "../bundle";
import { wrapEval } from "../eval";
import { write } from "../fs";
import type { TabStatus } from "../../src/core/protocol";
import type { Session } from "../cdp";
import type { BuiltDesign, EvalResult, Imported, RunResult } from "../result";
import { explain, exportScreens, folderOf, reportAudit, usersAre, withWrite, type CommonFlags } from "../session";
import { auditReport, Problem } from "../shared";
import { fileKeyOf } from "../target";

const DEFAULT_RUN_TIMEOUT = 900;
const DEFAULT_EVAL_TIMEOUT = 600;

// Starts the single run queued by the spec so a spec calling importDesign zero or multiple times writes nothing.
const START = `(() => {
  const slot = globalThis.figwrightImport;
  delete globalThis.figwrightImport;
  const calls = slot ? slot.calls.length : 0;
  if (calls !== 1) throw new Error(calls ? "index.ts calls importDesign " + calls + " times, so nothing was built. Call it once, at the top level of index.ts." : "index.ts never called importDesign, so nothing was built. Call it once, at the top level of index.ts.");
  return slot.calls[0]();
})()`;

const pageSourceOf = (page: string | undefined) => (page === undefined ? "current" : "flag");

const pageSourceLabel = (page: string | undefined) => (page === undefined ? "the file's current page" : "--page");

type RunFlags = CommonFlags & { page?: string; force?: boolean; timeout?: string };

export async function runDesign(
  typed: string | undefined,
  flags: RunFlags,
  say: (line: string) => void,
): Promise<RunResult> {
  const dir = folderOf(typed);
  const { out, files } = await buildDesign(dir);
  const pageSource = pageSourceOf(flags.page);
  const warnings: string[] = [];

  const prepare = async (s: Session, status: TabStatus) => {
    const where =
      status.missing === null
        ? `page "${status.page.name}"`
        : `page "${status.missing}", which the run makes from its build page`;

    say(`Building ${dir} in "${status.file}" (${fileKeyOf(s.target.url)}), ${where} (${pageSourceLabel(flags.page)})`);

    if (status.users?.length)
      warnings.push(`${usersAre(status.users)} in this file. Edits made during the run can collide with it.`);

    for (const warning of warnings) say(`! ${warning}`);
    await s.evaluate(
      `globalThis.figwrightImport = ${JSON.stringify({ force: flags.force === true, page: status.missing ?? undefined, calls: [] })}`,
    );
    await s.evaluate(readFileSync(out, "utf8"));
  };

  return withWrite(
    flags,
    "import run",
    Number(flags.timeout ?? DEFAULT_RUN_TIMEOUT),
    { page: flags.page, creates: true, console: true, prepare },
    START,
    async (s, file, _page, imported: Imported): Promise<RunResult> => {
      const {
        design: name,
        owner,
        outcome,
        committed,
        draft,
        message,
        audit: checked,
        page,
        output,
        ...built
      } = imported;

      const at = draft ?? (page.id === null ? null : { name: page.name, id: page.id });

      if (output.length && at) {
        const manifest = `${dir}/out/design.json`;
        write(
          manifest,
          `${JSON.stringify({ name, file: file.key, page: at, owner, nodes: output } satisfies BuiltDesign)}\n`,
        );
        files.push(manifest);
      }

      say(JSON.stringify(built));

      if (built.fallbacks) {
        say(
          `  ✗ ${built.fallbacks} fallbacks in ${built.fallbackRules.join(", ")}: these elements match a component rule but are built differently from its main, so they became plain frames. Give them their own variant, or narrow the rule's match.`,
        );
      }

      for (const reason of built.fallbackReasons) say(`    ${reason}`);

      for (const unknown of built.unknownTextProperties) say(`  ✗ text placeholder: ${unknown}`);

      for (const warning of built.warnings) say(`  ! ${warning}`);
      const audit = auditReport(checked, null);
      reportAudit(audit, say);
      say(draft ? `screens of the draft on page "${draft.name}":` : "screens:");

      // The Figma file already holds the result, so report an export failure beside it rather than replacing it.
      const screens = !output.length
        ? []
        : await exportScreens(s, `${dir}/out/screens`, owner, {}, true, say).catch((e: Error) => {
            warnings.push(
              `The screens could not be exported: ${e.message}. The file holds the build as this result says. Retry with figwright export ${dir}/out/screens --screens --file ${file.key}`,
            );

            return null;
          });

      const reason = message === undefined ? null : explain(message);

      if (reason) say(`✗ ${reason}`);

      if (!screens) say(`✗ ${warnings[warnings.length - 1]}`);

      return {
        command: "import run",
        ok: outcome === "replace" && !!screens,
        design: name,
        file,
        page,
        pageSource,
        outcome,
        committed,
        draft,
        reason,
        output,
        built,
        audit,
        screens: screens ?? [],
        warnings: [...warnings, ...built.warnings],
        files: [...files, ...(screens ?? []).map((x) => x.file)],
      };
    },
  ).catch((e: Error) => {
    throw e instanceof Problem ? new Problem(explain(e.message)) : e;
  });
}

type EvalFlags = CommonFlags & {
  expression?: string;
  bundle?: boolean;
  "read-only"?: boolean;
  timeout?: string;
  page?: string;
  json?: boolean;
};

/** A script file to bundle, or plain code to run as it is. */
function sourceOf(path: string | undefined, flags: EvalFlags): { bundle: string } | { code: string } {
  if (flags.expression !== undefined && path !== undefined)
    throw new Problem("Pass either a script file (or - for stdin) or -e, not both.");

  if (path === "-" && flags.bundle)
    throw new Problem("--bundle requires a script file path and cannot be used with - (stdin).");

  if (flags.bundle && !path) throw new Problem("--bundle requires a script file path.");

  if (path && path !== "-") {
    if (!existsSync(path)) throw new Problem(`No script file at ${path}.`);

    if (flags.bundle || /\.(?:ts|mts|cts|tsx)$/.test(path)) return { bundle: path };
  }

  const code = flags.expression ?? (path ? readFileSync(path === "-" ? 0 : path, "utf8") : "");

  if (!code.trim()) throw new Problem("Pass a script file, - to read stdin, or code with -e.");

  return { code };
}

export async function runEval(path: string | undefined, flags: EvalFlags): Promise<EvalResult | void> {
  const source = sourceOf(path, flags);
  const pageSource = pageSourceOf(flags.page);

  // A bundled script's stack names the bundle's lines; `mapStack` points them at the .ts files instead.
  const { code, mapStack = (stack: string) => stack } =
    "bundle" in source ? await bundleEval(source.bundle) : { code: wrapEval(source.code) };

  const prepare = (s: Session, status: TabStatus) => {
    if (!flags.json)
      console.error(
        `eval in "${status.file}" (${fileKeyOf(s.target.url)}), page "${status.page.name}" (${pageSourceLabel(flags.page)})`,
      );
  };

  return withWrite(
    flags,
    "eval",
    Number(flags.timeout ?? DEFAULT_EVAL_TIMEOUT),
    { page: flags.page, readOnly: flags["read-only"] === true, console: true, prepare },
    code,
    (_s, file, page, result: EvalResult["result"]): EvalResult | void => {
      if (!flags.json) return console.log(JSON.stringify(result, null, 2));

      return { command: "eval", ok: true, file, page, pageSource, result, warnings: [], files: [] };
    },
  ).catch((e: Error) => {
    const mapped = e instanceof Problem ? mapStack(e.message) : e.message;

    throw mapped === e.message ? e : new Problem(mapped);
  });
}
