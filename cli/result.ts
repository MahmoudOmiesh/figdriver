import type {
  AuditRules,
  EditorCapabilities,
  ExportBounds,
  ExportFormat,
  FindMatch,
  FindQuery,
  Imported,
  ImportSummary,
  Inventory,
  Layer,
  Outcome,
  OwnedAudit,
  RunPage,
  TokenImportSummary,
} from "../src/core/protocol.js";

export type {
  AuditRules,
  EditorCapabilities,
  ExportBounds,
  ExportFormat,
  FindMatch,
  FindQuery,
  Imported,
  ImportSummary,
  RunPage,
  TokenImportSummary,
};

export type FileRef = { name: string; key: string; url: string };

export type PageRef = { name: string; id: string };

type Common = { ok: boolean; warnings: string[]; files: string[] };

/**
 * The file and page a command acted on. For run and eval the page is --page's or else the current one, as `pageSource` says; a command
 * that reads every page, such as audit, reports the current page.
 */
type InFile = { file: FileRef; page: PageRef };

export type Audit = OwnedAudit;

export type AuditReport = Audit & { found: boolean; clean: boolean };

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
    me: string | null;
    users: string[] | null;
    built: string[];
    writing: { command: string; seconds: number } | null;
    pageCount: number;
    capabilities: EditorCapabilities;
  };

/** One viewport of a capture: the first is the capture's own folder, each other one `<dir>/<width>x<height>/`. */
export type CapturedViewport = {
  dir: string;
  viewport: [number, number];
  snapshot: string;
  reference: string | null;
  starter: string | null;
};

/** The top-level fields describe the first viewport. `viewports` lists every one, and only when --viewport named several. */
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
  viewports?: CapturedViewport[];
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

/**
 * `design` is the folder's design, or null for the whole file or a --page audit, whose `page` is the page audited. `ruleset` is the
 * rules applied: `run` for figwright's own output, `authored` for a person's layers.
 */
export type AuditResult = Common &
  InFile & { command: "audit"; design: string | null; ruleset: AuditRules; audit: AuditReport };

export type ExportResult = Common &
  InFile & { command: "export"; format: ExportFormat; bounds: ExportBounds; screens: Screen[] };

/**
 * `build` is the build compared: the one the last `figwright run` of the folder made, on its page or its draft page. A --node parity
 * compares that one node with `reference` instead, and its `design` and `build` are null. `ok` is false when a section differs by more
 * than `maxMismatch` percent.
 */
export type ParityResult = Common &
  InFile & {
    command: "parity";
    design: string | null;
    build: BuiltDesign | null;
    node: string | null;
    reference: string;
    maxMismatch: number | null;
    sections: ParitySection[];
  };

/** `page` is null when the tab was shot without a node and its plugin API was down, as in a view-only file. */
export type ShotResult = Common & {
  command: "shot";
  file: FileRef;
  page: PageRef | null;
  node: string | null;
  format: ExportFormat;
  bounds: ExportBounds;
  screens: Screen[];
};

export type EvalResult = Common & InFile & { command: "eval"; pageSource: "flag" | "current"; result: unknown };

/** `result` is what `figwright inspect` prints without --json: the file's inventory, or the layers named with --node, --page, or --selection. */
export type InspectResult = Common & InFile & { command: "inspect"; result: Inventory | Layer[] };

/** `total` counts every match; `matches` holds the first `--limit` of them, and `truncated` says whether that left any out. */
export type FindResult = Common &
  InFile & { command: "find"; query: FindQuery; matches: FindMatch[]; total: number; truncated: boolean };

/**
 * `count` is the variables exported, or the variables the file read. `imported` says what an import changed, or with `dryRun` what it
 * would change.
 */
export type TokensResult = Common &
  InFile & {
    command: "tokens";
    action: "export" | "import";
    format: "css" | "tailwind" | "dtcg";
    dryRun?: boolean;
    count: number;
    imported?: TokenImportSummary;
  };

export type BuildResult = Common & { command: "build"; dir: string };

export type TabInfo = { id: string; title: string; url: string; fileKey: string | null };

export type BrowserResult = Common & {
  command: "browser";
  action: "started" | "opened" | "focused" | "running" | "stopped" | "not-running";
  browser: string | null;
  url: string | null;
  fileKey: string | null;
  tabs: TabInfo[];
};

export type TabsResult = Common & { command: "tabs"; tabs: TabInfo[]; duplicates: string[] };

export type OpenResult = Common & { command: "open"; url: string; fileKey: string | null; reused: boolean };

export type CloseResult = Common & { command: "close"; closed: TabInfo[] };

export type VersionResult = Common & { command: "version"; version: string };

export type ErrorResult = { command: string; ok: false; error: string };

export type Result =
  | BrowserResult
  | DoctorResult
  | TabsResult
  | OpenResult
  | CloseResult
  | CaptureResult
  | RunResult
  | AuditResult
  | ExportResult
  | ParityResult
  | ShotResult
  | EvalResult
  | InspectResult
  | FindResult
  | TokensResult
  | BuildResult
  | VersionResult;
