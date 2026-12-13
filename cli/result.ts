import type {
  AuditRules,
  ColorProfile,
  CompactInspect,
  EditorCapabilities,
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
  RawImageFormat,
  RunPage,
  SectionPlanEntry,
  TokenImportSummary,
};

export type FileRef = { name: string; key: string; url: string };

export type PageRef = { name: string; id: string };

type Common = { ok: boolean; warnings: string[]; files: string[] };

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

/**
 * `outcome` is "replace" when the build replaced its name's output on `page`; otherwise the build is on `draft`, `reason` says why,
 * and after "failed" `committed` lists each change that stayed. `ok` is true only for "replace" with its screens exported.
 */
export type RunResult = Common & {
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
export type AuditResult = Common &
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
export type ParityResult = Common &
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

export type EditResult = Common &
  InFile &
  EditedLayer & { command: "edit text" | "edit props" | "edit fill"; dryRun: boolean; applied: boolean };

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

export type ComparisonResult = Common &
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

/** `result` is the file's inventory, the layers named with `--node`/`--page`/`--selection`, or a `CompactInspect` with `--compact`. */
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

export type ErrorResult = { command: string; ok: false; error: string };

export type Result =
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
  | EditResult
  | EvalResult
  | InspectResult
  | FindResult
  | TokensResult
  | PluginResult
  | VersionResult;
