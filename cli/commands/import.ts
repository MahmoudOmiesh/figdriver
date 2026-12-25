import { existsSync, readFileSync } from "node:fs";
import type { AuditRules, Preview, TabStatus } from "../../src/core/protocol";
import type { Snapshot } from "../../src/core/snapshot";
import { ephemeralTab, isolatedTab, running } from "../browser";
import { buildDesign, bundlePreview } from "../bundle";
import { runCapture } from "../capture";
import type { Session } from "../cdp";
import { outline } from "../outline";
import { parityLimits, type ParityFlags, runParity } from "../parity";
import type {
  AuditResult,
  BuiltDesign,
  CaptureResult,
  Imported,
  ParityResult,
  PluginResult,
  PreviewResult,
  RunResult,
} from "../result";
import { inspect, pageSourceLabel, pageSourceOf, target, withFigma, withWrite, type CommonFlags } from "../session";
import { checkStatus, InvalidArgument, Problem, usersAre, write } from "../shared";
import { fileKeyOf, parseNodeId, readFileTarget } from "../target";
import { auditReport, exportScreens, reportAudit } from "./verify";

const DEFAULT_RUN_TIMEOUT = 900;

const START = `(() => {
  const slot = globalThis.figdriverImport;
  delete globalThis.figdriverImport;
  const calls = slot ? slot.calls.length : 0;
  if (calls !== 1) throw new Error(calls ? "index.ts calls importDesign " + calls + " times, so nothing was built. Call it once, at the top level of index.ts." : "index.ts never called importDesign, so nothing was built. Call it once, at the top level of index.ts.");
  return slot.calls[0]();
})()`;

function folderOf(dir: string | undefined) {
  if (!dir) throw new InvalidArgument("Name the design's folder, such as ./landing");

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

const explain = (message: string) =>
  /padding\w* .*expected number to be >= ?0/i.test(message)
    ? `${message}\nA negative margin in the source page became negative padding. Replace it with padding or absolute positioning, then capture again.`
    : message;

export function runImportCapture(
  dir: string | undefined,
  source: string | undefined,
  flags: CommonFlags & { viewport?: string; embed?: string; root?: string },
  say: (line: string) => void,
): Promise<CaptureResult> {
  return runCapture(
    folderOf(dir),
    source,
    flags.viewport ?? "1440x900",
    flags.embed === undefined ? undefined : parseNodeId(flags.embed),
    flags.root,
    () => target(readFileTarget(flags, flags.embed ? [flags.embed] : []), "import capture", false),
    say,
  );
}

export function runImportOutline(dir: string | undefined, flags: { depth?: string }, say: (line: string) => void) {
  const file = `${folderOf(dir)}/snapshot.json`;

  if (!existsSync(file)) throw new Problem(`No ${file}. Capture the page first: figdriver import capture ${dir} <url>`);
  const snapshot: Snapshot = JSON.parse(readFileSync(file, "utf8"));
  say(outline(snapshot, flags.depth ? Number(flags.depth) : undefined));
}

export async function runImportPreview(typed: string | undefined, say: (line: string) => void): Promise<PreviewResult> {
  const dir = folderOf(typed);
  const code = await bundlePreview(dir);
  const tab = (await running()) ? await isolatedTab() : await ephemeralTab();
  let preview: Preview;

  try {
    await tab.page.evaluate("globalThis.figdriverImport = { calls: [] }");
    await tab.page.evaluate(code);
    preview = await tab.page.evaluate<Preview>(START);
  } finally {
    await tab.close();
  }

  const { design, sections, rules, repeated, problems, warnings } = preview;
  say(`${design}  ${sections.length} sections: ${sections.join(", ")}`);

  for (const { name, count, property, variants, gaps } of rules) {
    say(`${name}  × ${count}`);

    for (const { value, count, text } of variants) {
      const shown = Object.entries(text).map(([key, value]) => `${key}=${JSON.stringify(value)}`);
      say(`  ${[...(property ? [`${property}=${value}  × ${count}`] : []), ...shown].join("  ") || "no text"}`);
    }

    for (const gap of gaps) say(`  ! ${gap.count} cannot be instances: ${gap.selector}: ${gap.reason}`);
  }

  if (repeated.length) say("Repeated, matched by no component rule:");

  for (const { name, selector, count, reason } of repeated)
    say(`  ${name}  × ${count}  ${selector}  ${reason ? `cannot share a component: ${reason}` : "can be a component"}`);

  if (repeated.some((r) => r.reason))
    say("Elements that wrap or shrink at one width may match at another. Capture with a wider --viewport to check.");

  for (const line of [...problems, ...warnings]) say(`! ${line}`);

  return {
    command: "import preview",
    ...checkStatus(!problems.length && !rules.some((r) => r.gaps.length), "PREVIEW_FAILED"),
    dir,
    ...preview,
    files: [`${dir}/assets.gen.ts`],
  };
}

export async function runImportPlugin(typed: string | undefined, say: (line: string) => void): Promise<PluginResult> {
  const { dir, out, files } = await buildDesign(folderOf(typed));
  say(`Bundled ${out}. Load ${dir}/out/plugin/manifest.json in Figma.`);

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
        ...checkStatus(outcome === "replace" && !!screens, "IMPORT_INCOMPLETE"),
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
    throw e instanceof Problem ? new Problem(explain(e.message), e.details) : e;
  });
}

export async function runImportAudit(
  dir: string | undefined,
  flags: CommonFlags & { ruleset?: string },
  say: (line: string) => void,
): Promise<AuditResult> {
  const ruleset: AuditRules = flags.ruleset === "authored" ? "authored" : "run";
  const build = dir === undefined ? null : builtDesign(folderOf(dir));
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
    ...checkStatus(audit.clean, "AUDIT_FAILED"),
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
  flags: CommonFlags & ParityFlags,
  say: (line: string) => void,
): Promise<ParityResult> {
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
            { code: "FILE_MISMATCH", next: "figdriver doctor --json" },
          );
        }

        return [file, page, await inspect(s, "sections", nodes)] as const;
      }),
    parityLimits(flags),
    say,
  );
}
