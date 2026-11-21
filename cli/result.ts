// What each command prints with --json: exactly one of these objects on stdout. `ok` is true only when the result is complete and
// clean, and the exit status follows it. `files` lists every path the command wrote.
import type { Api } from "../src/inspect";
import type { Outcome } from "../src/rerun";
import { Problem } from "./cdp";

export type FileRef = { name: string; key: string; url: string };
export type PageRef = { name: string; id: string };

type Common = { ok: boolean; warnings: string[]; files: string[] };

export type Audit = Awaited<ReturnType<Api["audit"]>>;
/** The audit in full. `clean` is true when every problem list is empty. */
export type AuditReport = Audit & { found: boolean; clean: boolean };

/** What a design's import built, from src/import.ts. */
export type ImportSummary = {
  variables: number; textStyles: number; effectStyles: number; components: number; componentSets: number; instances: number;
  fallbacks: number; fallbackRules: string[]; fallbackReasons: string[]; unknownTextProperties: string[]; warnings: string[];
};
/** What a design's import resolves to in the tab: the build, its audit, and whether it replaced the previous output. */
export type Imported = ImportSummary & { outcome: Outcome; draft: PageRef | null; message?: string; audit: Audit };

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

export type DoctorResult = Common & { command: "doctor"; browser: string; file: FileRef; page: PageRef; editor: string; users: string[] | null; built: string[] };
export type CaptureResult = Common & {
  command: "capture"; dir: string; source: string; snapshot: string; viewport: [number, number]; tokens: number;
  images: string[]; skippedImages: SkippedImage[]; reference: string | null; starter: string | null;
};
/**
 * `page` is where the run built. `outcome` is "replace" when the build replaced the previous output of its name there. Otherwise that
 * output stays as it was, the build is on `draft`, and `reason` says why and what to do. `ok` is true only for "replace".
 */
export type RunResult = Common & {
  command: "run"; design: string; file: FileRef; page: PageRef; outcome: Outcome; draft: PageRef | null; reason: string | null;
  built: ImportSummary; audit: AuditReport; screens: Screen[];
};
export type AuditResult = Common & { command: "audit"; design: string | null; file: FileRef; audit: AuditReport };
export type ExportResult = Common & { command: "export"; file: FileRef; screens: Screen[] };
export type ParityResult = Common & { command: "parity"; design: string; file: FileRef; sections: ParitySection[] };
export type ShotResult = Common & { command: "shot"; file: FileRef; node: string | null };
export type EvalResult = Common & { command: "eval"; file: FileRef; page: PageRef; result: unknown };
/** `result` is what `d2f inspect` prints without --json: the file's inventory, or the layers named with --node or --selection. */
export type InspectResult = Common & { command: "inspect"; file: FileRef; result: Awaited<ReturnType<Api["inventory"]>> | Awaited<ReturnType<Api["layers"]>> };
export type BuildResult = Common & { command: "build"; design: string };
export type ExampleResult = Common & { command: "example"; dir: string };
export type ErrorResult = { command: string; ok: false; error: string };

export type Result = DoctorResult | CaptureResult | RunResult | AuditResult | ExportResult | ParityResult | ShotResult | EvalResult | InspectResult | BuildResult | ExampleResult;

/** A design named but absent from the file is an error, so an empty audit never reads as a clean one. */
export function auditReport(audit: Audit, design: string | null): AuditReport {
  if (design && !audit.owners.length) throw new Problem(`The open file holds no output of the design "${design}", so there is nothing to audit. Build it first: d2f run <dir>`);
  return { ...audit, found: audit.owners.length > 0, clean: Object.values(audit.problems).every((paths) => !paths.length) };
}

export const slug = (name: string) => name.replace(/[^\w]+/g, "-").replace(/^-|-$/g, "").toLowerCase();

/** A PNG path per screen. Screens whose names slug alike all take their node id as a suffix, so no file overwrites another. */
export function screenFiles(dir: string, screens: { name: string; id: string }[]) {
  const bases = screens.map((s) => slug(s.name) || "screen");
  return screens.map((s, i) => `${dir}/${bases[i]}${bases.indexOf(bases[i]) !== bases.lastIndexOf(bases[i]) ? `-${slug(s.id)}` : ""}.png`);
}
