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

export type Value = string | number | boolean | { alias: string };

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
  }[];
};

export type PaintSummary =
  | { color: string; variable?: string; visible?: false }
  | { type: string; visible?: false; opacity?: number; stops?: string[]; image?: string | null };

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
  pages: { name: string; id: string; children?: { name: string; id: string; type: string }[] }[];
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
    properties?: Record<string, { type: string; default: string | boolean; options?: string[] }>;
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
  children?: Layer[];
  childCount?: number;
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
};

export type ScreenShot = { name: string; id: string; png: string };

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

/** `run` audits figwright's own output. `authored` audits a person's file: no auto layout demands, and library instances are fine. */
export type AuditRules = "run" | "authored";

export type DesignTree = {
  variables: readonly object[];
  textStyles: object[];
  paintStyles: object[];
  effectStyles: object[];
  flows: string[];
  nodes: object[];
};

export type InspectApi = {
  status(page?: string | null, missing?: boolean): Promise<TabStatus>;
  audit(design: string | null, rules?: AuditRules): Promise<OwnedAudit>;
  screens(design: string | null, scale: number): Promise<ScreenShot[]>;
  pageFrames(page: string | null, scale: number): Promise<PageFrames>;
  nodes(ids: string[], scale: number, selection?: boolean): Promise<ScreenShot[]>;
  sections(ids: string[]): Promise<SectionShot[]>;
  tree(): Promise<DesignTree>;
  inventory(): Promise<Inventory>;
  layers(ids: string[], selection: boolean, depth: number): Promise<Layer[]>;
  pageLayers(page: string, depth: number): Promise<PageLayers>;
};
