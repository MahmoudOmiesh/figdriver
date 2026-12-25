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
    negativeSpacing: string[];
    overlappingSiblings: string[];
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
  textMismatches: string[];
  dropped: string[];
  lost: string[];
  warnings: string[];
};

export type PreviewVariant = { value: string; count: number; text: Record<string, string> };

export type PreviewRule = {
  name: string;
  count: number;
  property: string | null;
  variants: PreviewVariant[];
  gaps: { variant: string; selector: string; count: number; reason: string }[];
};

export type Preview = {
  design: string;
  sections: string[];
  rules: PreviewRule[];
  repeated: { name: string; selector: string; count: number; reason: string | null }[];
  /** What besides `gaps` would make `import run` leave the build on a draft page. */
  problems: string[];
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

export type ColorProfile = "DISPLAY_P3";

export type PaintSummary =
  | { color: string; variable?: string; visible?: false }
  | {
      type: string;
      visible?: false;
      opacity?: number;
      stops?: string[];
      angle?: number;
      image?: string | null;
      video?: string | null;
      scaleMode?: string;
      crop?: string;
      filtersApplied?: true;
    };

export type EffectSummary = {
  type: string;
  visible?: false;
  color?: string;
  offset?: [number, number];
  radius?: number;
  spread?: number;
  blendMode?: string;
  showBehind?: true;
  blurType?: string;
  startRadius?: number;
  startOffset?: [number, number];
  endOffset?: [number, number];
  drawn?: false;
};

export type ComponentPropertyDef = {
  type: string;
  default: string | boolean;
  options?: string[];
  preferredValues?: { type: string; key: string }[];
};

export type Inventory = {
  file: string;
  colorProfile?: ColorProfile;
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
    documentationLinks?: string[];
    properties?: Record<string, ComponentPropertyDef>;
    variants?: { name: string; id: string }[];
  }[];
};

export type StyleDiff = {
  path: string;
  visible?: false;
  opacity?: number;
  fills?: string | PaintSummary[];
  strokes?: string | PaintSummary[];
};

export type TextOverride = { name: string; text: string };

export type PrototypeAction = {
  type: string;
  destination?: string;
  navigation?: string;
  transition?: string;
  conditionalBlocks?: { hasCondition: boolean; actions: PrototypeAction[] }[];
};

export type Layer = {
  autoRename?: true;
  textAutoResize?: "NONE" | "WIDTH_AND_HEIGHT" | "HEIGHT" | "TRUNCATE";
  parentId?: string;
  locked?: true;
  positioning?: string;
  id: string;
  type: string;
  name: string;
  colorProfile?: ColorProfile;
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
  font?: string | [string, string, number | "MIXED"];
  description?: string;
  descriptionMarkdown?: string;
  documentationLinks?: string[];
  propertyDefinitions?: Record<string, ComponentPropertyDef>;
  variants?: { name: string; id: string }[];
  main?: {
    name: string;
    id: string;
    remote?: true;
    description?: string;
    descriptionMarkdown?: string;
    documentationLinks?: string[];
    propertyDefinitions?: Record<string, ComponentPropertyDef>;
  };
  properties?: Record<string, string | boolean>;
  textOverrides?: TextOverride[];
  styleDiffs?: StyleDiff[];
  deduped?: true;
  reactions?: {
    trigger: string;
    actions: PrototypeAction[];
  }[];
  overflow?: string;
  devStatus?: { type: string; description?: string };
  annotations?: { label?: string; properties?: string[] }[];
  devResources?: { name: string; url: string }[];
  explicitModes?: Record<string, string>;
  runs?: {
    start: number;
    end: number;
    font?: [string, string, number];
    style?: string;
    fills?: PaintSummary[];
    decoration?: string;
    link?: string;
  }[];
  layoutGrids?: object[];
  constraints?: { horizontal: string; vertical: string };
  clipsContent?: boolean;
  blendMode?: string;
  rotation?: number;
  bounds?: { minW?: number; maxW?: number; minH?: number; maxH?: number };
  dashPattern?: number[];
  strokeAlign?: string;
  vectorPaths?: string[];
  sticky?: { text: string; authorVisible?: boolean; authorName?: string };
  connector?: { text?: string; start?: string; end?: string };
  diagram?: { kind: string; text: string };
  table?: { rows: number; cols: number; cells?: string[][] };
  slide?: { skipped?: boolean; row?: number; col?: number };
  children?: Layer[];
  childCount?: number;
};

export type InspectInclude = "prototype" | "handoff" | "variables" | "text-runs" | "grids" | "vectors" | "all";

export type InspectOptions = {
  include?: InspectInclude[];
  expandInstances?: boolean;
  snapshot?: boolean;
  editVerification?: boolean;
};

export type NodeTarget = { kind: "nodes"; refs: string[] } | { kind: "selection" } | { kind: "page"; page: string };

export type CompactStyleValue = PaintSummary[] | EffectSummary[] | [string, string, number | "MIXED"];

export type SectionPlanEntry = {
  id: string;
  name: string;
  type: string;
  size?: [number, number];
  nodes: number;
};

export type CompactInspect = {
  colorProfile?: ColorProfile;
  styles?: Record<string, CompactStyleValue>;
  nodes?: Layer[];
  degraded?: "layout-only" | "section-plan";
  note?: string;
  sections?: SectionPlanEntry[];
  nextOffset?: number;
};

export type RawImageFormat = "png" | "jpg" | "gif" | "webp" | "bin";

export type ImageFillRef = {
  index: number;
  hash: string;
  scaleMode?: string;
  filtersApplied?: true;
};

export type NodeImageFills = {
  id: string;
  name: string;
  images: ImageFillRef[];
  mixed?: true;
};

export type ImageFillAsset = {
  hash: string;
  width?: number;
  height?: number;
  data: string;
};

export type ImageFillExport = {
  page?: { name: string; id: string };
  roots: string[];
  nodes: NodeImageFills[];
  assets: ImageFillAsset[];
  missing: string[];
};

export type FindQuery = {
  page?: string;
  node?: string;
  name?: string;
  type?: string;
  text?: string;
  component?: string;
  limit?: number;
};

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
  prop?: { key: string; instance: string };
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

export type TokenImportVariable = {
  name: string;
  type: "COLOR" | "FLOAT";
  values: Record<string, string | number | { alias: string }>;
  scopes?: string[];
  codeSyntaxWeb?: string;
};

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
  owners: string[];
  pageCount: number;
  capabilities: EditorCapabilities;
};

export type ExportFormat = "png" | "svg" | "pdf" | "jpg";

export type ExportBounds = "render" | "layout";

export type ExportOptions = { scale?: number; format?: ExportFormat; bounds?: ExportBounds };

export type ScreenShot = { name: string; id: string; data: string; format: ExportFormat };

export type PageSummary = { name: string; id: string };

export type ExportedNodes = { page?: PageSummary; shots: ScreenShot[] };

export type TargetedLayers = { page?: PageSummary; layers: Layer[] };

export type CompactOptions = InspectOptions & { offset?: number; budgetBytes?: number };

export type TargetedCompact = { page?: PageSummary; compact: CompactInspect };

export type SectionShot = {
  name: string;
  id: string;
  box: [number, number, number, number];
  bg?: string;
  png: string;
};

export type AuditRules = "run" | "authored";

export type PageAudit = OwnedAudit & { page: PageSummary; layers: number };

type DesignTree = {
  variables: readonly object[];
  textStyles: object[];
  paintStyles: object[];
  effectStyles: object[];
  flows: string[];
  nodes: object[];
};

export type EditAction =
  | ({ kind: "text"; value: string; replace?: string; node?: string } & (
      | { under: true; expect: string }
      | { under: true; expect?: undefined; replace: string }
      | { under?: false; expect?: string }
    ))
  | { kind: "props"; assignments: [string, string][] }
  | { kind: "fill"; color: string };

export type EditChange = { field: string; before: string | boolean; after: string | boolean };

export type EditedLayer = {
  page: PageSummary;
  node: string;
  target: string;
  changes: EditChange[];
};

export type EditFailure = {
  code:
    | "AMBIGUOUS_TARGET"
    | "TARGET_NOT_FOUND"
    | "LOCKED"
    | "STALE_VALUE"
    | "MIXED_TEXT"
    | "FONT_UNAVAILABLE"
    | "BOUND_VALUE"
    | "EDIT_REFUSED"
    | "WRITE_UNCERTAIN"
    | "OUTPUT_FAILED";
  error: string;
  applied: boolean | null;
  next?: string;
  candidates?: Candidate[];
  completed?: EditedLayer[];
};

export type Candidate = { id: string; type?: string; path: string };

export type TabFailure = {
  tabFailure: { error: string; code?: EditFailure["code"]; next?: string; candidates?: Candidate[] };
};

export type EditOptions = { dryRun: boolean; verify: boolean; images: boolean };

export type EditReport = {
  edits: EditedLayer[];
  snapshots?: { before: Layer; after: Layer };
  images?: { before: string; after: string; node: string };
};

export type InspectApi = {
  edit(target: NodeTarget, actions: EditAction[], options: EditOptions): Promise<EditReport | EditFailure>;
  status(page?: string | null, missing?: boolean, includeOwners?: boolean): Promise<TabStatus>;
  audit(design: string | null, rules?: AuditRules): Promise<OwnedAudit>;
  auditPage(page: string, rules: AuditRules): Promise<PageAudit>;
  screens(design: string | null, options: ExportOptions): Promise<ScreenShot[]>;
  exportNodes(target: NodeTarget, options: ExportOptions): Promise<ExportedNodes>;
  imageFills(target: NodeTarget): Promise<ImageFillExport>;
  sections(ids: string[]): Promise<SectionShot[]>;
  tree(): Promise<DesignTree>;
  collections(): Promise<Collection[]>;
  inventory(): Promise<Inventory>;
  layers(target: NodeTarget, depth: number, options?: InspectOptions): Promise<TargetedLayers>;
  compactLayers(target: NodeTarget, depth: number, options?: CompactOptions): Promise<TargetedCompact>;
  find(query: FindQuery): Promise<FindResults>;
  importTokens(plan: TokenImportPlan): Promise<TokenImportSummary>;
};
