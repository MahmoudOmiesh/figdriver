import type {
  AuditRules,
  ColorProfile,
  CompactInspect,
  EditorCapabilities,
  EditFailure,
  EditedLayer,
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
  Preview,
  RawImageFormat,
  RunPage,
  SectionPlanEntry,
  TokenImportSummary,
} from "../src/core/protocol.js";

export type {
  AuditRules,
  ColorProfile,
  CompactInspect,
  EditorCapabilities,
  ExportBounds,
  ExportFormat,
  FindMatch,
  FindQuery,
  Imported,
  ImportSummary,
  Preview,
  RawImageFormat,
  RunPage,
  SectionPlanEntry,
  TokenImportSummary,
};

export type FileRef = { name: string; key: string; url: string };

export type PageRef = { name: string; id: string };

/** A completed check that found problems. The command exits 1 with ok false. */
export type CheckCode =
  | "VERIFICATION_FAILED"
  | "PARITY_FAILED"
  | "AUDIT_FAILED"
  | "IMPORT_INCOMPLETE"
  | "PREVIEW_FAILED";

type Common<Code extends CheckCode = never> = { warnings: string[]; files: string[] } & (
  | { ok: true; code?: never }
  | { ok: false; code: Code }
);

/**
 * The file and page a command acted on. For `import run` and `eval`, the page is `--page`'s or else the current one, as
 * `pageSource` says; a command that reads every page, such as `import audit`, reports the current page.
 */
type InFile = { file: FileRef; page: PageRef };

export type Audit = OwnedAudit;

export type AuditReport = Audit & { found: boolean; clean: boolean };

/** What `figdriver import run` records in <dir>/out/design.json, so `import audit` and `import parity` compare that build. */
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
  /** Densest 32×32 diff window, clipped to the image size. Coordinates are section-relative pixels. Null when identical. */
  hotspot: { x: number; y: number; width: number; height: number; mismatch: number } | null;
  file: string;
};

/** `writing` is the command still writing to the file from this browser tab, and how many seconds it has run. */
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

/** The top-level fields describe the first viewport. `viewports` lists every one, and only when `--viewport` named several. */
export type CaptureResult = Common & {
  command: "import capture";
  dir: string;
  source: string;
  /** The `--root` element captured, as `import outline` names it, or null for the whole page. */
  root: string | null;
  snapshot: string;
  viewport: [number, number];
  tokens: number;
  images: string[];
  videos: string[];
  skippedImages: SkippedImage[];
  reference: string | null;
  starter: string | null;
  viewports?: CapturedViewport[];
};

/** `ok` is false when the spec would make `import run` leave the build on a draft page. Each rule's `gaps` and `problems` say why. */
export type PreviewResult = Common<"PREVIEW_FAILED"> & Preview & { command: "import preview"; dir: string };

/**
 * `outcome` is "replace" when the build replaced its name's output on `page`; otherwise the build is on `draft`, `reason` says why,
 * and after "failed" `committed` lists each change that stayed. `ok` is true only for "replace" with its screens exported.
 */
export type RunResult = Common<"IMPORT_INCOMPLETE"> & {
  command: "import run";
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
 * `design` is the folder's design for `import audit <dir>`, or null for whole-file `import audit` and page `audit`.
 * `ruleset` is the rules applied: `authored` for `audit`, `run` for `import audit`.
 */
export type AuditResult = Common<"AUDIT_FAILED"> &
  InFile & { command: "audit" | "import audit"; design: string | null; ruleset: AuditRules; audit: AuditReport };

export type ExportedImage = {
  hash: string;
  sha1: string;
  format: RawImageFormat;
  file: string;
  width?: number;
  height?: number;
  nodes: { id: string; name: string; index: number; scaleMode?: string; filtersApplied?: true }[];
};

/**
 * `node` is the exported node id when a single node was exported, otherwise null.
 * With `--images`, `format` is `"images"` and `images` lists each extracted source image file.
 */
export type ExportResult = Common &
  InFile & {
    command: "export";
    node: string | null;
    format: ExportFormat | "images";
    bounds: ExportBounds;
    screens: Screen[];
    images?: ExportedImage[];
  };

/**
 * For `import parity <dir>`, `build` is the build compared on its page or draft page. For `parity <node-id> <ref.png>`,
 * `design` and `build` are null and `node` is the compared node id. `ok` is false when a section exceeds `maxMismatch` percent.
 */
export type ParityResult = Common<"PARITY_FAILED"> &
  InFile & {
    command: "parity" | "import parity";
    design: string | null;
    build: BuiltDesign | null;
    node: string | null;
    reference: string;
    mismatchUnit: "fraction";
    thresholdUnit: "percent";
    maxMismatch: number | null;
    maxLocalMismatch: number | null;
    sections: ParitySection[];
  };

/** `changes` compares the original page to the result. `unexpected` compares the expected page to the result.
 * Each list contains up to 50 layers. Counts cover the whole page. */
export type EditVerification = {
  page: string;
  checked: number;
  changes: LayerChange[];
  total: number;
  unexpected: LayerChange[];
  unexpectedCount: number;
  /** Auto layout moved or resized these layers because an edited label changed size. They count as expected. */
  reflow: LayerChange[];
  reflowCount: number;
  truncated: boolean;
};

type EditStatus = Common<"VERIFICATION_FAILED"> &
  InFile & {
    dryRun: boolean;
    /** `unchanged` means every target already had the requested value, so nothing was written. */
    outcome: "applied" | "unchanged" | "preview";
    /** A write occurred, even if the subsequent check failed. */
    applied: boolean;
    /** Present only with --verify. A false result does not roll back the write. */
    verified?: boolean;
    verification?: EditVerification;
    imageNode?: string;
  };

export type EditResult = EditStatus & EditedLayer & { command: "edit text" | "edit props" | "edit fill" };

/** Input for edit batch, from a JSON file or stdin. An edit with node changes that layer. Any other edit's expect
 * must match one label under `under`. Layers are ids, links or paths. */
export type BatchInput = { under?: string; edits: { type: "text"; expect: string; value: string; node?: string }[] };

export type BatchResult = EditStatus & { command: "edit batch"; edits: EditedLayer[] };

type PreviewValue = string | [number, number] | null;

export type LayerChange = {
  id: string;
  name: string;
  type: string;
  kind: "added" | "removed" | "changed";
  fields: string[];
  /** Short previews of changed text and geometry. The comparison uses full values. */
  values?: { field: "text" | "at" | "size"; before: PreviewValue; after: PreviewValue; truncated?: boolean }[];
};

export type SnapshotResult = Common & InFile & { command: "snapshot"; root: string; count: number };

export type ComparisonResult = Common<"VERIFICATION_FAILED"> &
  InFile & {
    command: "diff" | "verify";
    snapshot: string;
    total: number;
    changes: LayerChange[];
    truncated: boolean;
    layoutCount: number;
    unexpectedCount: number;
    layout: string[];
    unexpected: string[];
    unchanged: string[];
  };

export type EvalResult = Common & InFile & { command: "eval"; pageSource: "flag" | "current"; result: unknown };

/** `result` is the file's inventory, the layers named with `--node`/`--page`/`--selection`, or a `CompactInspect` with `--compact` or `--budget-kib`. The budget applies to the serialized result before the envelope. */
export type InspectResult = Common & InFile & { command: "inspect"; result: Inventory | Layer[] | CompactInspect };

/** `total` counts every match; `matches` holds the first `--limit` of them, and `truncated` says whether that left any out. */
export type FindResult = Common &
  InFile & { command: "find"; query: FindQuery; matches: FindMatch[]; total: number; truncated: boolean };

/**
 * `count` is the variables exported, or the variables the file read. `imported` says what an import changed, or with `dryRun` what it
 * would change.
 */
export type TokensResult = Common &
  InFile & {
    command: "tokens export" | "tokens import";
    action: "export" | "import";
    format: "css" | "tailwind" | "dtcg";
    dryRun?: boolean;
    count: number;
    imported?: TokenImportSummary;
  };

export type PluginResult = Common & { command: "import plugin"; dir: string };

export type TabInfo = { id: string; title: string; url: string; fileKey: string | null };

export type BrowserOpenResult = Common & {
  command: "browser open";
  action: "started" | "opened" | "focused" | "running";
  browser: string | null;
  url: string | null;
  fileKey: string | null;
  reused: boolean;
  tabs: TabInfo[];
};

export type BrowserTabsResult = Common & { command: "browser tabs"; tabs: TabInfo[]; duplicates: string[] };

export type BrowserCloseResult = Common & { command: "browser close"; closed: TabInfo[] };

export type BrowserStopResult = Common & { command: "browser stop"; action: "stopped" | "not-running" };

/** `page` is null when the tab's plugin API was down, as in a view-only file. */
export type BrowserScreenshotResult = Common & {
  command: "browser screenshot";
  file: FileRef;
  page: PageRef | null;
};

export type VersionResult = Common & { command: "version"; version: string };

export type ErrorCode =
  | "INVALID_ARGUMENT"
  | "COMMAND_FAILED"
  | "FILE_MISMATCH"
  | "BROWSER_UNAVAILABLE"
  | "FILE_NOT_OPEN"
  | "DUPLICATE_TABS"
  | "FILE_REQUIRED"
  | "WRITE_BUSY"
  | EditFailure["code"];

export type ErrorResult = {
  command: string;
  ok: false;
  error: string;
  code: ErrorCode;
  next?: string;
  /** For edits, null means the write may have started. Inspect before retrying. */
  applied?: boolean | null;
  candidates?: EditFailure["candidates"];
  completed?: EditedLayer[];
};

export type SchemaFlag = { type: "string" | "boolean"; multiple?: boolean; short?: string };

export type SchemaResult = Common & {
  command: "schema";
  version: string;
  /** Every error and check code with what to do next. Listed by `figdriver schema` without a command. */
  codes?: Record<ErrorCode | CheckCode, string>;
  commands: {
    name: string;
    summary: string;
    usage: string;
    details?: string;
    writes?: string;
    examples?: readonly string[];
    inputExample?: BatchInput;
    flags?: Record<string, SchemaFlag>;
  }[];
};

export type Result =
  | SchemaResult
  | BrowserOpenResult
  | BrowserTabsResult
  | BrowserCloseResult
  | BrowserStopResult
  | BrowserScreenshotResult
  | DoctorResult
  | CaptureResult
  | RunResult
  | AuditResult
  | ExportResult
  | ParityResult
  | SnapshotResult
  | ComparisonResult
  | BatchResult
  | EditResult
  | EvalResult
  | InspectResult
  | FindResult
  | TokensResult
  | PreviewResult
  | PluginResult
  | VersionResult;
