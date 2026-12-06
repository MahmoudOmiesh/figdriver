import type { Collection, TokenImportPlan, TokenImportSummary, TokenImportVariable } from "./protocol";

export const cssSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

const CSS_NAME = /^(?:var\(\s*(--[\w-]+)\s*\)|(--[\w-]+))$/;

export function cssProperty(name: string, web?: string) {
  const named = web?.trim().match(CSS_NAME);

  return named ? (named[1] ?? named[2]) : `--${cssSlug(name)}`;
}

export const modeKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");

type ExistingVar = { name: string; type: string; web?: string };

export type ExistingMode = { name: string };

export type ExistingCollection<M extends ExistingMode, V extends ExistingVar> = {
  name: string;
  modes: readonly M[];
  variables: readonly V[];
};

export type ModeStep<M extends ExistingMode> =
  | { planMode: string; action: "use"; existing: M }
  | { planMode: string; action: "rename-default" }
  | { planMode: string; action: "add" };

export type TokenAssignment<V extends ExistingVar> =
  | { kind: "literal"; variable: string; mode: string; value: string | number }
  | { kind: "alias"; variable: string; mode: string; targetName: string; target?: V }
  | { kind: "unbound-alias"; variable: string; mode: string; alias: string; warning: string };

function matchVariable<T extends { name: string; web?: string }>(planned: TokenImportVariable, existing: readonly T[]) {
  const byName = existing.find((v) => v.name === planned.name);

  if (byName || planned.codeSyntaxWeb === undefined) return byName;
  const property = cssProperty(planned.name, planned.codeSyntaxWeb);

  return existing.find((v) => cssProperty(v.name, v.web) === property);
}

function reconcileModes<M extends ExistingMode>(planModes: readonly string[], existingModes?: readonly M[]) {
  if (!existingModes?.length) {
    const steps: ModeStep<M>[] = planModes.map((planMode, index) => ({
      planMode,
      action: index === 0 ? "rename-default" : "add",
    }));

    return { steps, modes: [...planModes] };
  }

  const defaultMode = existingModes[0];
  const defaultClaimed = planModes.some((pm) => modeKey(pm) === modeKey(defaultMode.name));
  const steps: ModeStep<M>[] = [];
  const modes = existingModes.map((m) => m.name);

  for (let i = 0; i < planModes.length; i++) {
    const planMode = planModes[i];
    const matched = existingModes.find((m) => modeKey(m.name) === modeKey(planMode));

    if (matched) {
      steps.push({ planMode, action: "use", existing: matched });
    } else if (i === 0 && !defaultClaimed) {
      steps.push({ planMode, action: "use", existing: defaultMode });
    } else {
      steps.push({ planMode, action: "add" });
      modes.push(planMode);
    }
  }

  return { steps, modes };
}

export function reconcileTokenImport<C extends ExistingCollection<ExistingMode, ExistingVar>>(
  plan: TokenImportPlan,
  collections: readonly C[],
) {
  type M = C["modes"][number];

  type V = C["variables"][number];

  const existing = collections.find((c) => c.name === plan.collection);
  const { steps: modeSteps, modes } = reconcileModes<M>(plan.modes, existing?.modes);
  const own: readonly V[] = existing?.variables ?? [];
  const upserts: { planned: TokenImportVariable; match?: V }[] = [];
  const skipWarnings: string[] = [];
  let updated = 0;

  for (const planned of plan.variables) {
    const match = matchVariable(planned, own);

    if (match && match.type !== planned.type) {
      skipWarnings.push(`${planned.name} is left out: ${plan.collection}/${match.name} is a ${match.type} variable.`);
    } else {
      if (match) updated++;
      upserts.push({ planned, match });
    }
  }

  const upserted = new Map(upserts.map(({ planned }) => [planned.name, planned]));
  const local: V[] = collections.flatMap((c) => c.variables);
  const assignments: TokenAssignment<V>[] = [];
  const aliasWarnings: string[] = [];

  for (const { planned } of upserts) {
    for (const mode of plan.modes) {
      const value = planned.values[mode] ?? planned.values[plan.modes[0]];

      if (value === undefined) continue;

      if (value instanceof Object) {
        const ownTarget = upserted.get(value.alias);

        if (ownTarget && ownTarget.type === planned.type) {
          assignments.push({ kind: "alias", variable: planned.name, mode, targetName: ownTarget.name });
        } else {
          const localTarget = local.find((v) => v.name === value.alias && v.type === planned.type);

          if (localTarget) {
            assignments.push({
              kind: "alias",
              variable: planned.name,
              mode,
              targetName: localTarget.name,
              target: localTarget,
            });
          } else {
            const warning = `${planned.name} keeps its ${mode} value: it aliases ${value.alias}, which neither the tokens file nor this Figma file holds.`;
            aliasWarnings.push(warning);
            assignments.push({ kind: "unbound-alias", variable: planned.name, mode, alias: value.alias, warning });
          }
        }
      } else {
        assignments.push({ kind: "literal", variable: planned.name, mode, value });
      }
    }
  }

  const summary: TokenImportSummary = {
    collection: plan.collection,
    created: upserts.length - updated,
    updated,
    modes,
    warnings: [...skipWarnings, ...aliasWarnings],
  };

  return { existing, modeSteps, upserts, assignments, skipWarnings, summary };
}

export function previewTokenImport(plan: TokenImportPlan, collections: readonly Collection[]): TokenImportSummary {
  const existing = collections.map((c) => ({
    name: c.name,
    modes: c.modes.map((name) => ({ name })),
    variables: c.variables.map((v) => ({ name: v.name, type: v.type, web: v.codeSyntax?.WEB })),
  }));

  return reconcileTokenImport(plan, existing).summary;
}
