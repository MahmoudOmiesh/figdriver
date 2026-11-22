// What crosses from the Figma tab to the CLI. Both sides use these types, so a renamed field breaks the type-check, not the --json output.
import type { Outcome } from "./rerun";

export type Audit = {
  frames: number;
  texts: number;
  instances: number;
  problems: {
    framesWithoutAutoLayout: string[];
    textsWithoutStyle: string[];
    detachedInstances: string[];
    rawPaintsOnTokenColors: string[];
  };
  rawPaints: { translucentTokenColors: number; offToken: number; offTokenColors: string[] };
};

/** `owners` names whose output the audit read. */
export type OwnedAudit = Audit & { owners: string[] };

/**
 * `dropped` names each source block no section holds, and `lost` each text or image lost inside a block the build drew. Either keeps
 * the build as a draft.
 */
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

/** `id` is null when --page named a page the file does not have and the build did not replace anything, so no page took its name. */
export type RunPage = { name: string; id: string | null };

/**
 * What a run resolves to in the tab. `output` holds the ids of the new build's top-level nodes, empty when none stayed, and `owner`
 * is the name they carry: the design's own, or its draft's.
 */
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

/**
 * Where a run calls the hook `bun run e2e` sets: "check" before the edit check, each replace step before it runs, "moved" after each
 * move, and "remove" and "removed" around removing the old output.
 */
export type HookKey = "check" | "migrate" | "place" | "links" | "flows" | "hide" | "moved" | "remove" | "removed";
