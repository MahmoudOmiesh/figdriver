// The types a design's index.ts imports, re-exported from src/core/types.ts so they cannot drift from the engine.
import type { ImportSpec as CoreImportSpec } from "./src/core/types.js";

export type { Box, ComponentRule, El, Match, Pseudo, Run, Style, Vars } from "./src/core/types.js";

export type ImportSpec = Omit<CoreImportSpec, "snapshot"> & {
  /** The captured page, `import snapshot from "./snapshot.json"`. Loosely typed, since a JSON import has no tuples or literal kinds. */
  snapshot: { url: string; viewport: number[]; tokens: Record<string, string>; root: object; assets: object };
};

/** Builds the design in the open Figma file. Runs only in a bundle from `figwright import plugin` or `figwright import run`. */
export declare function importDesign(spec: ImportSpec): void;
