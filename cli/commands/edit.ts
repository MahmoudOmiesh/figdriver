import * as acorn from "acorn";
import { existsSync, readFileSync } from "node:fs";
import type { TabStatus } from "../../src/core/protocol";
import { bundleEval } from "../bundle";
import type { Session } from "../cdp";
import type { EvalResult } from "../result";
import { pageSourceLabel, pageSourceOf, withWrite, type CommonFlags } from "../session";
import { InvalidArgument, Problem } from "../shared";
import { fileKeyOf } from "../target";

const DEFAULT_EVAL_TIMEOUT = 600;

const PARSE: acorn.Options = {
  ecmaVersion: "latest",
  allowReturnOutsideFunction: true,
  allowAwaitOutsideFunction: true,
};

function bareObjectExpression(code: string): string | undefined {
  try {
    const first = acorn.tokenizer(code, PARSE).getToken();

    if (first.type.label !== "{") return;
    const expr = acorn.parseExpressionAt(code, first.start, PARSE);
    const tail = acorn.parse(code.slice(expr.end), PARSE);

    if (tail.body.every((s) => s.type === "EmptyStatement")) return code.slice(expr.start, expr.end);
  } catch {
    return;
  }
}

export function wrapEval(code: string): string {
  const bareObject = bareObjectExpression(code);

  if (bareObject !== undefined) return `(async () => (\n${bareObject}\n))()`;

  let program: acorn.Program;

  try {
    program = acorn.parse(code, PARSE);
  } catch {
    return `(async () => {\n${code}\n})()`;
  }

  const last = [...program.body].reverse().find((s) => s.type !== "EmptyStatement");

  if (last?.type !== "ExpressionStatement") return `(async () => {\n${code}\n})()`;
  const expr = code.slice(last.expression.start, last.expression.end);

  return `(async () => {\n${code.slice(0, last.start)}return (\n${expr}\n);${code.slice(last.end)}\n})()`;
}

type EvalFlags = CommonFlags & {
  expression?: string;
  bundle?: boolean;
  "read-only"?: boolean;
  timeout?: string;
  page?: string;
  json?: boolean;
};

function sourceOf(path: string | undefined, flags: EvalFlags): { bundle: string } | { code: string } {
  if (flags.expression !== undefined && path !== undefined)
    throw new InvalidArgument("Pass either a script file (or - for stdin) or -e, not both.");

  if (path === "-" && flags.bundle)
    throw new InvalidArgument("--bundle requires a script file path and cannot be used with - (stdin).");

  if (flags.bundle && !path) throw new InvalidArgument("--bundle requires a script file path.");

  if (path && path !== "-") {
    if (!existsSync(path)) throw new InvalidArgument(`No script file at ${path}.`);

    if (flags.bundle || /\.(?:ts|mts|cts|tsx)$/.test(path)) return { bundle: path };
  }

  const code = flags.expression ?? (path ? readFileSync(path === "-" ? 0 : path, "utf8") : "");

  if (!code.trim()) throw new InvalidArgument("Pass a script file, - to read stdin, or code with -e.");

  return { code };
}

export async function runEval(
  path: string | undefined,
  flags: EvalFlags,
  say: (line: string) => void,
): Promise<EvalResult | void> {
  const source = sourceOf(path, flags);
  const pageSource = pageSourceOf(flags.page);

  const { code, mapStack = (stack: string) => stack } =
    "bundle" in source ? await bundleEval(source.bundle) : { code: wrapEval(source.code) };

  let prepared = false;

  const prepare = (s: Session, status: TabStatus) => {
    prepared = true;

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
      if (!flags.json) return say(JSON.stringify(result, null, 2));

      return { command: "eval", ok: true, file, page, pageSource, result, warnings: [], files: [] };
    },
  ).catch((e: Error) => {
    const details = e instanceof Problem ? e.details : undefined;
    const mapped = e instanceof Problem ? mapStack(e.message) : e.message;

    if (prepared && !flags["read-only"])
      throw new Problem(
        `${mapped}\nChanges may already be applied. Run \`figdriver doctor --json\`, wait for writing to clear, then inspect the affected layers before retrying.`,
        { code: "WRITE_UNCERTAIN", applied: null, next: "figdriver doctor --json", ...details },
      );
    throw mapped === e.message ? e : new Problem(mapped, details);
  });
}
