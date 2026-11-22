// What each command prints with --json: one of these objects on stdout. `ok` is true only for a complete, clean result, and sets the exit status.
import type { Api } from "../src/figma/inspect";
import type { Outcome } from "../src/core/rerun";
import type { OwnedAudit } from "../src/core/protocol";

/** A failure the user can act on. Printed as one message, without a stack. */
export class Problem extends Error {}

export type FileRef = { name: string; key: string; url: string };

export type PageRef = { name: string; id: string };

type Common = { ok: boolean; warnings: string[]; files: string[] };

/**
 * The file and page a command acted on. For run and eval the page is --page's or else the current one, as `pageSource` says; a command
 * that reads every page, such as audit, reports the current page.
 */
type InFile = { file: FileRef; page: PageRef };

export type Audit = OwnedAudit;

/** The audit in full. `clean` is true when every problem list is empty. */
export type AuditReport = Audit & { found: boolean; clean: boolean };

import type { ImportSummary, Imported, RunPage } from "../src/core/protocol";

export type { ImportSummary, Imported, RunPage };

/** What `figwright run` records in <dir>/out/design.json, so the commands that read a build compare the one that run made. */
export type BuiltDesign = { name: string; file: string; page: PageRef; owner: string; nodes: string[] };

export type Screen = { name: string; id: string; file: string };

export type SkippedImage = { url: string; reason: string };

export type ParitySection = {
  name: string;
  id: string;
  /** [width, height] of the section in the source page, of the rebuild's export, and of the area compared: the union of both. */
  source: [number, number];
  rebuilt: [number, number];
  compared: [number, number];
  /** Share of the compared area that differs, counting area only one image covers. */
  mismatch: number;
  file: string;
};

/** `writing` is the figwright run or eval still writing to the file from this browser tab, and how many seconds it has run. */
export type DoctorResult = Common &
  InFile & {
    command: "doctor";
    version: string;
    browser: string;
    editor: string;
    users: string[] | null;
    built: string[];
    writing: { command: string; seconds: number } | null;
  };

export type CaptureResult = Common & {
  command: "capture";
  dir: string;
  source: string;
  snapshot: string;
  viewport: [number, number];
  tokens: number;
  images: string[];
  skippedImages: SkippedImage[];
  reference: string | null;
  starter: string | null;
};

/**
 * `outcome` is "replace" when the build replaced its name's output on `page`; otherwise the build is on `draft`, `reason` says why,
 * and after "failed" `committed` lists each change that stayed. `ok` is true only for "replace" with its screens exported.
 */
export type RunResult = Common & {
  command: "run";
  file: FileRef;
  page: RunPage;
  design: string;
  pageSource: "flag" | "current";
  outcome: Outcome;
  committed: string[];
  draft: PageRef | null;
  reason: string | null;
  output: string[];
  built: ImportSummary;
  audit: AuditReport;
  screens: Screen[];
};

export type AuditResult = Common & InFile & { command: "audit"; design: string | null; audit: AuditReport };

export type ExportResult = Common & InFile & { command: "export"; screens: Screen[] };

/** `build` is the build compared: the one the last `figwright run` of the folder made, on its page or its draft page. */
export type ParityResult = Common &
  InFile & { command: "parity"; design: string; build: BuiltDesign; sections: ParitySection[] };

/** `page` is null when the tab was shot without a node and its plugin API was down, as in a view-only file. */
export type ShotResult = Common & { command: "shot"; file: FileRef; page: PageRef | null; node: string | null };

export type EvalResult = Common & InFile & { command: "eval"; pageSource: "flag" | "current"; result: unknown };

/** `result` is what `figwright inspect` prints without --json: the file's inventory, or the layers named with --node or --selection. */
export type InspectResult = Common &
  InFile & { command: "inspect"; result: Awaited<ReturnType<Api["inventory"]>> | Awaited<ReturnType<Api["layers"]>> };

export type BuildResult = Common & { command: "build"; dir: string };

export type ExampleResult = Common & { command: "example"; dir: string };

/** What `figwright skill --json` prints: the folder the agent skill went to, and its files. */
export type SkillResult = Common & { command: "skill"; dir: string };

/** What `figwright --version --json` prints. */
export type VersionResult = Common & { command: "version"; version: string };

export type ErrorResult = { command: string; ok: false; error: string };

export type Result =
  | DoctorResult
  | CaptureResult
  | RunResult
  | AuditResult
  | ExportResult
  | ParityResult
  | ShotResult
  | EvalResult
  | InspectResult
  | BuildResult
  | ExampleResult
  | SkillResult;

/** A design named but absent from the file is an error, so an empty audit never reads as a clean one. */
export function auditReport(audit: Audit, design: string | null): AuditReport {
  if (design && !audit.owners.length)
    throw new Problem(
      `The open file holds no output of the design "${design}", so there is nothing to audit. Build it first: figwright run <dir>`,
    );

  return {
    ...audit,
    found: audit.owners.length > 0,
    clean: Object.values(audit.problems).every((paths) => !paths.length),
  };
}

export const slug = (name: string) =>
  name
    .replace(/[^\w]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

/** A PNG path per screen, no two alike: screens whose names slug alike add their node id, and a name already taken gets a number. */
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
