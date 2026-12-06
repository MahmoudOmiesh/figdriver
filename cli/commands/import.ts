import { existsSync, readFileSync } from "node:fs";
import type { AuditRules, TabStatus } from "../../src/core/protocol";
import type { Snapshot } from "../../src/core/snapshot";
import { buildDesign } from "../bundle";
import { runCapture } from "../capture";
import type { Session } from "../cdp";
import { write } from "../fs";
import { outline } from "../outline";
import { runParity } from "../parity";
import type {
  AuditResult,
  BuiltDesign,
  CaptureResult,
  Imported,
  ParityResult,
  PluginResult,
  RunResult,
} from "../result";
import {
  exportScreens,
  inspect,
  pageSourceLabel,
  pageSourceOf,
  reportAudit,
  target,
  usersAre,
  withFigma,
  withWrite,
  type CommonFlags,
} from "../session";
import { auditReport, maxMismatchOf, Problem } from "../shared";
import { fileKeyOf, parseNodeId } from "../target";

const DEFAULT_RUN_TIMEOUT = 900;

// Starts the single run queued by the spec so a spec calling importDesign zero or multiple times writes nothing.
const START = `(() => {
  const slot = globalThis.figdriverImport;
  delete globalThis.figdriverImport;
  const calls = slot ? slot.calls.length : 0;
  if (calls !== 1) throw new Error(calls ? "index.ts calls importDesign " + calls + " times, so nothing was built. Call it once, at the top level of index.ts." : "index.ts never called importDesign, so nothing was built. Call it once, at the top level of index.ts.");
  return slot.calls[0]();
})()`;

function folderOf(dir: string | undefined) {
  if (!dir) throw new Problem("Name the design's folder, such as ./landing");

  return dir;
}

function builtDesign(dir: string): BuiltDesign {
  const manifest = `${dir}/out/design.json`;

  if (!existsSync(manifest))
    throw new Problem(
      `No ${manifest}, which names the design. Run it first: figdriver import run ${dir} --file <Figma URL or key>`,
    );

  return JSON.parse(readFileSync(manifest, "utf8"));
}

// Figma's own error for negative padding does not point back to negative margins in the source CSS.
const explain = (message: string) =>
  /padding\w* .*expected number to be >= ?0/i.test(message)
    ? `${message}\nA negative margin in the source page became negative padding. Replace it with padding or absolute positioning, then capture again.`
    : message;

export function runImportCapture(
  dir: string | undefined,
  source: string | undefined,
  flags: CommonFlags & { viewport?: string; embed?: string },
  say: (line: string) => void,
): Promise<CaptureResult> {
  return runCapture(
    folderOf(dir),
    source,
    flags.viewport ?? "1440x900",
    flags.embed === undefined ? undefined : parseNodeId(flags.embed),
    () => target(flags, "import capture", false),
    say,
  );
}

export function runImportOutline(dir: string | undefined, flags: { depth?: string }) {
  const file = `${folderOf(dir)}/snapshot.json`;

  if (!existsSync(file)) throw new Problem(`No ${file}. Capture the page first: figdriver import capture ${dir} <url>`);
  const snapshot: Snapshot = JSON.parse(readFileSync(file, "utf8"));
  console.log(outline(snapshot, flags.depth ? Number(flags.depth) : undefined));
}

export async function runImportPlugin(typed: string | undefined): Promise<PluginResult> {
  const { dir, files } = await buildDesign(folderOf(typed));

  return { command: "import plugin", ok: true, dir, warnings: [], files };
}

type RunFlags = CommonFlags & { page?: string; force?: boolean; timeout?: string };

export async function runDesign(
  typed: string | undefined,
  flags: RunFlags,
  say: (line: string) => void,
): Promise<RunResult> {
  const dir = folderOf(typed);
  const tab = await target(flags, "import run", true);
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
      `globalThis.figdriverImport = ${JSON.stringify({ force: flags.force === true, page: status.missing ?? undefined, calls: [] })}`,
    );
    await s.evaluate(readFileSync(out, "utf8"));
  };

  return withWrite(
    flags,
    "import run",
    Number(flags.timeout ?? DEFAULT_RUN_TIMEOUT),
    { tab, page: flags.page, creates: true, console: true, prepare },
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
              `The screens could not be exported: ${e.message}. The file holds the build as this result says. Retry with figdriver export ${dir}/out/screens --screens --file ${file.key}`,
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

export async function runImportAudit(
  dir: string | undefined,
  flags: CommonFlags & { ruleset?: string },
  say: (line: string) => void,
): Promise<AuditResult> {
  const ruleset: AuditRules = flags.ruleset === "authored" ? "authored" : "run";
  const build = dir === undefined ? null : builtDesign(folderOf(dir));
  // A run that kept its build on a draft page records the draft's owner: audit that, as `import parity` compares it.
  const owner = build?.owner ?? null;

  const [file, page, raw] = await withFigma(
    flags,
    "import audit",
    async (s, file, page) => [file, page, await inspect(s, "audit", owner, ruleset)] as const,
  );

  const audit = auditReport(raw, owner);
  reportAudit(audit, say);

  return {
    command: "import audit",
    ok: audit.clean,
    design: build?.name ?? null,
    ruleset,
    file,
    page,
    audit,
    warnings: [],
    files: [],
  };
}

export async function runImportParityCommand(
  typed: string | undefined,
  flags: CommonFlags & { "max-mismatch"?: string },
  say: (line: string) => void,
): Promise<ParityResult> {
  const max = maxMismatchOf(flags);
  const dir = folderOf(typed);
  const build = builtDesign(dir);

  return runParity(
    dir,
    build,
    (nodes) =>
      withFigma(flags, "import parity", async (s, file, page) => {
        if (file.key !== build.file) {
          throw new Problem(
            `${dir}/out/design.json records a build in the Figma file ${build.file}, but the open file is ${file.name} (${file.key}). Name that file with --file, or run \`figdriver import run ${dir}\` here first.`,
          );
        }

        return [file, page, await inspect(s, "sections", nodes)] as const;
      }),
    max,
    say,
  );
}
