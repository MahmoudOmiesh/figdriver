import { existsSync, readFileSync } from "node:fs";
import type { TabStatus } from "../../src/core/protocol";
import { bundleEval } from "../bundle";
import type { Session } from "../cdp";
import { wrapEval } from "../eval";
import type { EvalResult } from "../result";
import { pageSourceLabel, pageSourceOf, withWrite, type CommonFlags } from "../session";
import { Problem } from "../shared";
import { fileKeyOf } from "../target";

const DEFAULT_EVAL_TIMEOUT = 600;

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
