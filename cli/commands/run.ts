import { existsSync, readFileSync } from "node:fs";
import type { InspectApi } from "../../src/core/protocol";
import { buildDesign, bundleEval } from "../bundle";
import { figma } from "../cdp";
import { wrapEval } from "../eval";
import { write } from "../fs";
import type { BuiltDesign, EvalResult, Imported, RunResult } from "../result";
import {
  explain,
  exportScreens,
  fileOf,
  folderOf,
  inspect,
  reportAudit,
  target,
  waitLog,
  type CommonFlags,
} from "../session";
import { auditReport, Problem } from "../shared";
import { fileKeyOf } from "../target";

// Starts the single run queued by the spec so a spec calling importDesign zero or multiple times writes nothing.
const START = `(() => {
  const slot = globalThis.figwrightImport;
  delete globalThis.figwrightImport;
  const calls = slot ? slot.calls.length : 0;
  if (calls !== 1) throw new Error(calls ? "index.ts calls importDesign " + calls + " times, so nothing was built. Call it once, at the top level of index.ts." : "index.ts never called importDesign, so nothing was built. Call it once, at the top level of index.ts.");
  return slot.calls[0]();
})()`;

type RunFlags = CommonFlags & { page?: string; force?: boolean; timeout?: string };

export async function runDesign(
  typed: string | undefined,
  flags: RunFlags,
  say: (line: string) => void,
): Promise<RunResult> {
  const dir = folderOf(typed);
  const timeout = Number(flags.timeout ?? 900);
  const wait = flags.wait === true;
  const tab = await target(flags, "import run", true);
  const { out, files } = await buildDesign(dir);
  const s = await figma(tab, wait, timeout, waitLog);

  try {
    const pageSource = flags.page === undefined ? "current" : "flag";
    let status!: Awaited<ReturnType<InspectApi["status"]>>;
    const warnings: string[] = [];
    const stopConsole = await s.console((line) => console.error(line));

    const imported = await s
      .write<Imported>(
        "import run",
        async () => {
          status = await inspect(s, "status", flags.page ?? null, true, false);

          const where =
            status.missing === null
              ? `page "${status.page.name}"`
              : `page "${status.missing}", which the run makes from its build page`;

          say(
            `Building ${dir} in "${status.file}" (${fileKeyOf(s.target.url)}), ${where} (${pageSource === "flag" ? "--page" : "the file's current page"})`,
          );

          if (status.users && status.users.length > 0)
            warnings.push(
              `${status.users.join(", ")} ${status.users.length === 1 ? "is" : "are"} in this file. Edits made during the run can collide with it.`,
            );

          for (const warning of warnings) say(`! ${warning}`);
          await s.evaluate(
            `globalThis.figwrightImport = ${JSON.stringify({ force: flags.force === true, page: status.missing ?? undefined, calls: [] })}`,
          );
          await s.evaluate(readFileSync(out, "utf8"));
        },
        START,
        timeout,
        wait,
        waitLog,
      )
      .catch((e: Error) => {
        throw e instanceof Problem ? new Problem(explain(e.message)) : e;
      })
      .finally(stopConsole);

    const file = fileOf(s, status.file);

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
  } finally {
    s.close();
  }
}

type EvalFlags = CommonFlags & {
  expression?: string;
  bundle?: boolean;
  "read-only"?: boolean;
  timeout?: string;
  page?: string;
  json?: boolean;
};

export async function runEval(path: string | undefined, flags: EvalFlags): Promise<EvalResult | void> {
  if (flags.expression !== undefined && path !== undefined)
    throw new Problem("Pass either a script file (or - for stdin) or -e, not both.");

  if (path === "-" && flags.bundle)
    throw new Problem("--bundle requires a script file path and cannot be used with - (stdin).");

  if (flags.bundle && !path) throw new Problem("--bundle requires a script file path.");

  const shouldBundle = !!path && path !== "-" && (flags.bundle === true || /\.(?:ts|mts|cts|tsx)$/.test(path));
  let plainSource: string | undefined;

  if (flags.expression !== undefined) {
    plainSource = flags.expression;
  } else if (path === "-") {
    plainSource = readFileSync(0, "utf8");
  } else if (path) {
    if (!existsSync(path)) throw new Problem(`No script file at ${path}.`);

    if (!shouldBundle) plainSource = readFileSync(path, "utf8");
  } else {
    throw new Problem("Pass a script file, - to read stdin, or code with -e.");
  }

  if (!shouldBundle && !plainSource?.trim()) throw new Problem("Pass a script file, - to read stdin, or code with -e.");

  const readOnly = flags["read-only"] === true;
  const wait = flags.wait === true;
  const timeout = Number(flags.timeout ?? 600);
  const tab = await target(flags, "eval", !readOnly);
  const bundled = shouldBundle ? await bundleEval(path!) : undefined;
  const code = bundled?.code ?? wrapEval(plainSource!);
  const s = await figma(tab, wait, timeout, waitLog);
  let stopConsole: (() => void) | undefined;

  try {
    const pageSource = flags.page === undefined ? "current" : "flag";
    let status!: Awaited<ReturnType<InspectApi["status"]>>;

    const prepare = async () => {
      status = await inspect(s, "status", flags.page ?? null, false, false);

      if (!flags.json)
        console.error(
          `eval in "${status.file}" (${fileKeyOf(s.target.url)}), page "${status.page.name}" (${pageSource === "flag" ? "--page" : "the file's current page"})`,
        );
    };

    stopConsole = await s.console((line) => console.error(line));

    const result = await (
      readOnly
        ? (wait && (await s.waitIdle(timeout, waitLog)), await prepare(), s.evaluate(code, timeout))
        : s.write("eval", prepare, code, timeout, wait, waitLog)
    ).catch((e: Error) => {
      // A bundled script's stack names the bundle's lines; point them at the .ts files instead.
      const mapped = bundled && e instanceof Problem ? bundled.mapStack(e.message) : e.message;

      throw mapped === e.message ? e : new Problem(mapped);
    });

    const file = fileOf(s, status.file);

    if (!flags.json) return console.log(JSON.stringify(result, null, 2));

    return { command: "eval", ok: true, file, page: status.page, pageSource, result, warnings: [], files: [] };
  } finally {
    stopConsole?.();
    s.close();
  }
}
