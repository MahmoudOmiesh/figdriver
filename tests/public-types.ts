// Type-checked by `bun run typecheck`: fails when index.d.ts, the package's public types, drifts from the engine's.
import type * as Public from "../index";
import type * as Snapshot from "../src/core/snapshot";
import type * as Spec from "../src/core/spec";

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export const same: [
  Same<Public.El, Snapshot.El>,
  Same<Public.Match, Spec.Match>,
  Same<Public.ComponentRule, Spec.ComponentRule>,
  Same<Omit<Public.ImportSpec, "snapshot">, Omit<Spec.ImportSpec, "snapshot">>,
  Snapshot.Snapshot extends Public.ImportSpec["snapshot"] ? true : false,
] = [true, true, true, true, true];
