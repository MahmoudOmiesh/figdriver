// What each command prints with --json: exactly one of these objects on stdout. `ok` is true only when the result is complete and
// clean, and the exit status follows it. `files` lists every path the command wrote.
import type { Api } from "../src/inspect";
import type { Outcome } from "../src/rerun";

/** A failure the user can act on. Printed as one message, without a stack. */
export class Problem extends Error {}

export type FileRef = { name: string; key: string; url: string };
export type PageRef = { name: string; id: string };

type Common = { ok: boolean; warnings: string[]; files: string[] };
/**
 * `file` is the Figma file a command acted on, and `page` the page it acted on: for run and eval the page named with --page or else
 * the file's current page, as `pageSource` says. Commands that read every page, such as audit and export, report the current page.
 */
type InFile = { file: FileRef; page: PageRef };

export type Audit = Awaited<ReturnType<Api["audit"]>>;
/** The audit in full. `clean` is true when every problem list is empty. */
export type AuditReport = Audit & { found: boolean; clean: boolean };

/**
 * What a design's import built, from src/import.ts. `dropped` names each block of the source page that no section holds, and `lost`
 * each text or image lost inside a block the build drew. Either fails the run, and keeps the build as a draft. `warnings` repeats
 * those, and names colors bound to a token by value alone.
 */
export type ImportSummary = {
  variables: number; textStyles: number; effectStyles: number; components: number; componentSets: number; instances: number;
  fallbacks: number; fallbackRules: string[]; fallbackReasons: string[]; unknownTextProperties: string[]; dropped: string[]; lost: string[]; warnings: string[];
};
/**
 * The page a run built on. `id` is null when --page named a page the file does not have and the run did not make its build page into
 * it, because the build did not replace anything.
 */
export type RunPage = { name: string; id: string | null };
/**
 * What a design's import resolves to in the tab: the build, its audit, and whether it replaced the previous output. `output` holds
 * the ids of the new build's top-level nodes, on `page` or on `draft`, and is empty when nothing of it stayed.
 */
export type Imported = ImportSummary & {
  design: string; outcome: Outcome; committed: string[]; draft: PageRef | null; message?: string; audit: Audit; page: RunPage; output: string[];
};
/** What `d2f run` records in <dir>/out/design.json, so the commands that read a build compare the one that run made. */
export type BuiltDesign = { name: string; file: string; page: PageRef; owner: string; nodes: string[] };

export type Screen = { name: string; id: string; file: string };
export type SkippedImage = { url: string; reason: string };
export type ParitySection = {
  name: string; id: string;
  /** [width, height] of the section in the source page, of the rebuild's export, and of the area compared: the union of both. */
  source: [number, number]; rebuilt: [number, number]; compared: [number, number];
  /** Share of the compared area that differs, counting area only one image covers. */
  mismatch: number;
  file: string;
};

/** `writing` is the d2f run or eval still writing to the file from this browser tab, and how many seconds it has run. */
export type DoctorResult = Common & InFile & {
  command: "doctor"; version: string; browser: string; editor: string; users: string[] | null; built: string[]; writing: { command: string; seconds: number } | null;
};
export type CaptureResult = Common & {
  command: "capture"; dir: string; source: string; snapshot: string; viewport: [number, number]; tokens: number;
  images: string[]; skippedImages: SkippedImage[]; reference: string | null; starter: string | null;
};
/**
 * `page` is where the run built. `outcome` is "replace" when the build replaced the previous output of its name there. Otherwise that
 * output stays as it was, the build is on `draft`, and `reason` says why and what to do. "failed" is a run that threw part way:
 * `committed` lists each change to the file that stayed, empty when every change was undone, and `reason` says where the new build
 * is, if anywhere. `output` holds the ids of the new build's top-level nodes. `ok` is true only for "replace" with its screens exported.
 */
export type RunResult = Common & {
  command: "run"; file: FileRef; page: RunPage; design: string; pageSource: "flag" | "current"; outcome: Outcome; committed: string[]; draft: PageRef | null;
  reason: string | null; output: string[]; built: ImportSummary; audit: AuditReport; screens: Screen[];
};
export type AuditResult = Common & InFile & { command: "audit"; design: string | null; audit: AuditReport };
export type ExportResult = Common & InFile & { command: "export"; screens: Screen[] };
/** `build` is the build compared: the one the last `d2f run` of the folder made, on its page or its draft page. */
export type ParityResult = Common & InFile & { command: "parity"; design: string; build: BuiltDesign; sections: ParitySection[] };
/** `page` is null when the tab was shot without a node and its plugin API was down, as in a view-only file. */
export type ShotResult = Common & { command: "shot"; file: FileRef; page: PageRef | null; node: string | null };
export type EvalResult = Common & InFile & { command: "eval"; pageSource: "flag" | "current"; result: unknown };
/** `result` is what `d2f inspect` prints without --json: the file's inventory, or the layers named with --node or --selection. */
export type InspectResult = Common & InFile & { command: "inspect"; result: Awaited<ReturnType<Api["inventory"]>> | Awaited<ReturnType<Api["layers"]>> };
export type BuildResult = Common & { command: "build"; dir: string };
export type ExampleResult = Common & { command: "example"; dir: string };
/** What `d2f --version --json` prints. */
export type VersionResult = Common & { command: "version"; version: string };
export type ErrorResult = { command: string; ok: false; error: string };

export type Result = DoctorResult | CaptureResult | RunResult | AuditResult | ExportResult | ParityResult | ShotResult | EvalResult | InspectResult | BuildResult | ExampleResult;

/** A design named but absent from the file is an error, so an empty audit never reads as a clean one. */
export function auditReport(audit: Audit, design: string | null): AuditReport {
  if (design && !audit.owners.length) throw new Problem(`The open file holds no output of the design "${design}", so there is nothing to audit. Build it first: d2f run <dir>`);
  return { ...audit, found: audit.owners.length > 0, clean: Object.values(audit.problems).every((paths) => !paths.length) };
}

export const slug = (name: string) => name.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase();

/**
 * A PNG path per screen, no two alike. Screens whose names slug alike take their node id as a suffix, and a name another screen
 * already took gets a number.
 */
export function screenFiles(dir: string, screens: { name: string; id: string }[]) {
  const bases = screens.map((s) => slug(s.name) || "screen");
  const taken = new Set<string>();
  return screens.map((s, i) => {
    const base = bases.indexOf(bases[i]) !== bases.lastIndexOf(bases[i]) ? `${bases[i]}-${slug(s.id)}` : bases[i];
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
    taken.add(name);
    return `${dir}/${name}.png`;
  });
}
