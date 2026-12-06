export type Outcome = "replace" | "refuse-other-page" | "refuse-edited" | "refuse-in-use" | "keep-and-draft" | "failed";

export type HookKey = "check" | "migrate" | "place" | "links" | "flows" | "hide" | "moved" | "remove" | "removed";

export type Audit = {
  frames: number;
  texts: number;
  instances: number;
  problems: {
    framesWithoutAutoLayout: string[];
    textsWithoutStyle: string[];
    detachedInstances: string[];
    rawPaintsOnTokenColors: string[];
    /** Auto layout frames with a negative gap. */
    negativeSpacing: string[];
    /** Auto layout children that cover a sibling by more than 2px. */
    overlappingSiblings: string[];
    /** Prototype links to layers that no longer exist. */
    brokenLinks: string[];
  };
  rawPaints: { translucentTokenColors: number; offToken: number; offTokenColors: string[] };
};

export type OwnedAudit = Audit & { owners: string[] };

export type ImportSummary = {
  variables: number;
  textStyles: number;
  effectStyles: number;
  components: number;
  componentSets: number;
  instances: number;
  fallbacks: number;
  fallbackRules: string[];
  fallbackReasons: string[];
  unknownTextProperties: string[];
  dropped: string[];
  lost: string[];
  warnings: string[];
};

export type RunPage = { name: string; id: string | null };

export type Imported = ImportSummary & {
  design: string;
  owner: string;
  outcome: Outcome;
  committed: string[];
  draft: { name: string; id: string } | null;
  message?: string;
  audit: OwnedAudit;
  page: RunPage;
  output: string[];
};

/** An alias names its target and, when read from a file, carries its id, so two variables of one name never swap. */
export type Value = string | number | boolean | { alias: string; id?: string };

export type Collection = {
  name: string;
  id: string;
  modes: string[];
  variables: {
    name: string;
    id: string;
    type: "BOOLEAN" | "COLOR" | "EASING" | "FLOAT" | "STRING" | "TIMING";
    values: Record<string, Value>;
    scopes?: string[];
    codeSyntax?: { WEB?: string; ANDROID?: string; iOS?: string };
  }[];
};

export type PaintSummary =
  | { color: string; variable?: string; visible?: false }
  | { type: string; visible?: false; opacity?: number; stops?: string[]; image?: string | null; video?: string | null };

export type EffectSummary = {
  type: string;
  visible?: false;
  color?: string;
  offset?: [number, number];
  radius?: number;
  spread?: number;
};

export type Inventory = {
  file: string;
  pages: {
    name: string;
    id: string;
    children?: { name: string; id: string; type: string }[];
    flows?: { name: string; nodeId: string }[];
  }[];
  collections: Collection[];
  styles: {
    text: {
      name: string;
      id: string;
      family: string;
      style: string;
      size: number;
      lineHeight?: string;
      letterSpacing?: string;
      paragraphSpacing?: number;
      textCase?: string;
      textDecoration?: string;
      variables?: Record<string, string | undefined>;
    }[];
    paint: { name: string; id: string; paints?: string | PaintSummary[] }[];
    effect: { name: string; id: string; effects: EffectSummary[] }[];
  };
  components: {
    name: string;
    id: string;
    page: string;
    description?: string;
    properties?: Record<
      string,
      { type: string; default: string | boolean; options?: string[]; preferredValues?: { type: string; key: string }[] }
    >;
    variants?: { name: string; id: string }[];
  }[];
};

export type Layer = {
  id: string;
  type: string;
  name: string;
  visible?: false;
  size?: [number, number];
  at?: [number, number];
  sizing?: [string, string];
  layout?: {
    mode: string;
    gap?: number | [number, number];
    grid?: [number, number];
    padding?: number[];
    align?: [string, string];
    wrap?: true;
  };
  fills?: string | PaintSummary[];
  strokes?: string | PaintSummary[];
  strokeWeight?: number | string | [number, number, number, number];
  radius?: number | string | [number, number, number, number];
  opacity?: number;
  effects?: string | EffectSummary[];
  variables?: Record<string, string | undefined>;
  references?: Record<string, string>;
  text?: string;
  textStyle?: string | (readonly [number, number, string | null | undefined])[];
  font?: [string, string, number | "MIXED"];
  main?: { name: string; id: string; remote?: true };
  properties?: Record<string, string | boolean>;
  /** With --include prototype. */
  reactions?: {
    trigger: string;
    actions: { type: string; destination?: string; navigation?: string; transition?: string }[];
  }[];
  overflow?: string;
  /** With --include handoff. */
  devStatus?: { type: string; description?: string };
  annotations?: { label?: string; properties?: string[] }[];
  devResources?: { name: string; url: string }[];
  /** With --include variables: each collection's name mapped to the mode the layer sets for it. */
  explicitModes?: Record<string, string>;
  /** With --include text-runs. */
  runs?: {
    start: number;
    end: number;
    font?: [string, string, number];
    style?: string;
    fills?: PaintSummary[];
    decoration?: string;
    link?: string;
  }[];
  /** With --include grids. */
  layoutGrids?: object[];
  constraints?: { horizontal: string; vertical: string };
  clipsContent?: boolean;
  blendMode?: string;
  rotation?: number;
  bounds?: { minW?: number; maxW?: number; minH?: number; maxH?: number };
  dashPattern?: number[];
  strokeAlign?: string;
  /** With --include vectors. */
  vectorPaths?: string[];
  /** FigJam and Slides nodes describe themselves without --include. */
  sticky?: { text: string; authorVisible?: boolean; authorName?: string };
  connector?: { text?: string; start?: string; end?: string };
  /** A FigJam shape with text: `kind` is its shape type, such as ROUNDED_RECTANGLE. */
  diagram?: { kind: string; text: string };
  table?: { rows: number; cols: number; cells?: string[][] };
  slide?: { skipped?: boolean; row?: number; col?: number };
  children?: Layer[];
  childCount?: number;
};

export type InspectInclude = "prototype" | "handoff" | "variables" | "text-runs" | "grids" | "vectors" | "all";

export type InspectOptions = { include?: InspectInclude[]; expandInstances?: boolean };

/** Filters are ANDed. `page` is a page's name or id, or "all"; without `page` or `node` the current page is searched. */
export type FindQuery = {
  page?: string;
  node?: string;
  name?: string;
  type?: string;
  text?: string;
  component?: string;
  limit?: number;
};

/** `path` is the names of the layer's ancestors below its page and its own, joined with " / ". */
export type FindMatch = {
  id: string;
  type: string;
  name: string;
  page: string;
  path: string;
  size?: [number, number];
  text?: string;
  main?: string;
  properties?: Record<string, string | boolean>;
};

export type FindResults = { matches: FindMatch[]; total: number; truncated: boolean };

export type EditorCapabilities = {
  write: boolean;
  variables: boolean;
  components: boolean;
  slides: boolean;
  figjam: boolean;
  devMode: boolean;
  buzz: boolean;
};

/** A color is #rrggbb or #rrggbbaa; an alias names a variable of the plan or, failing that, any local variable of its type. */
export type TokenImportVariable = {
  name: string;
  type: "COLOR" | "FLOAT";
  values: Record<string, string | number | { alias: string }>;
  scopes?: string[];
  codeSyntaxWeb?: string;
};

/** `modes[0]` fills the collection's default mode, whatever its name; other modes match existing ones by name or are added. */
export type TokenImportPlan = { collection: string; modes: string[]; variables: TokenImportVariable[] };

export type TokenImportSummary = {
  collection: string;
  created: number;
  updated: number;
  modes: string[];
  warnings: string[];
};

export type ActiveUserRef = { id: string | null; name: string; sessionId: number };

export type TabStatus = {
  file: string;
  editor: string;
  page: { name: string; id: string };
  missing: string | null;
  me: string | null;
  users: string[] | null;
  /** Empty unless asked for: listing owners loads every page. */
  owners: string[];
  pageCount: number;
  capabilities: EditorCapabilities;
};

export type ExportFormat = "png" | "svg" | "pdf" | "jpg";

/** `render` includes what paints outside a node, such as a drop shadow; `layout` clips the export to the node's own box. */
export type ExportBounds = "render" | "layout";

export type ExportOptions = { scale?: number; format?: ExportFormat; bounds?: ExportBounds };

/** `data` is the exported file, base64-encoded, in `format`. */
export type ScreenShot = { name: string; id: string; data: string; format: ExportFormat };

export type PageFrames = { page: { name: string; id: string }; shots: ScreenShot[] };

export type PageLayers = { page: { name: string; id: string }; layers: Layer[] };

export type SectionShot = {
  name: string;
  id: string;
  box: [number, number, number, number];
  /** The color the section sat on in the page, as hex, so a section with transparent parts compares against it instead of white. */
  bg?: string;
  png: string;
};

/**
 * `run` audits figdriver's own output. `authored` audits a person's file: no auto layout demands, library instances are fine, and every
 * local color variable counts as a token.
 */
export type AuditRules = "run" | "authored";

/** `layers` counts the page's top-level layers audited. */
export type PageAudit = OwnedAudit & { page: { name: string; id: string }; layers: number };

export type DesignTree = {
  variables: readonly object[];
  textStyles: object[];
  paintStyles: object[];
  effectStyles: object[];
  flows: string[];
  nodes: object[];
};

export type InspectApi = {
  status(page?: string | null, missing?: boolean, includeOwners?: boolean): Promise<TabStatus>;
  audit(design: string | null, rules?: AuditRules): Promise<OwnedAudit>;
  auditPage(page: string, rules: AuditRules): Promise<PageAudit>;
  screens(design: string | null, options: ExportOptions): Promise<ScreenShot[]>;
  pageFrames(page: string | null, options: ExportOptions): Promise<PageFrames>;
  nodes(ids: string[], options: ExportOptions, selection?: boolean): Promise<ScreenShot[]>;
  sections(ids: string[]): Promise<SectionShot[]>;
  tree(): Promise<DesignTree>;
  inventory(): Promise<Inventory>;
  layers(ids: string[], selection: boolean, depth: number, options?: InspectOptions): Promise<Layer[]>;
  pageLayers(page: string, depth: number, options?: InspectOptions): Promise<PageLayers>;
  find(query: FindQuery): Promise<FindResults>;
  importTokens(plan: TokenImportPlan): Promise<TokenImportSummary>;
};
