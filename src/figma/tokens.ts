import { rgbaOf } from "../core/css";
import type { TokenImportPlan, TokenImportSummary } from "../core/protocol";
import { messageOf } from "../core/snapshot";
import { reconcileTokenImport } from "../core/tokens";

export async function importTokens(plan: TokenImportPlan): Promise<TokenImportSummary> {
  const local = await figma.variables.getLocalVariablesAsync();
  const byCollection = new Map<string, { v: Variable; name: string; type: VariableResolvedDataType; web?: string }[]>();

  for (const v of local) {
    const list = byCollection.get(v.variableCollectionId) ?? [];
    list.push({ v, name: v.name, type: v.resolvedType, web: v.codeSyntax.WEB });
    byCollection.set(v.variableCollectionId, list);
  }

  const existingCollections = (await figma.variables.getLocalVariableCollectionsAsync()).map((c) => ({
    c,
    name: c.name,
    modes: [...c.modes].sort((a, b) => Number(b.modeId === c.defaultModeId) - Number(a.modeId === c.defaultModeId)),
    variables: byCollection.get(c.id) ?? [],
  }));

  const reconciled = reconcileTokenImport(plan, existingCollections);
  const warnings = [...reconciled.skipWarnings];
  const collection = reconciled.existing?.c ?? figma.variables.createVariableCollection(plan.collection);
  const modeIds = new Map<string, string>();

  for (const step of reconciled.modeSteps) {
    if (step.action === "use") {
      modeIds.set(step.planMode, step.existing.modeId);
    } else if (step.action === "rename-default") {
      collection.renameMode(collection.defaultModeId, step.planMode);
      modeIds.set(step.planMode, collection.defaultModeId);
    } else {
      try {
        modeIds.set(step.planMode, collection.addMode(step.planMode));
      } catch (e) {
        warnings.push(
          `The ${step.planMode} values were left out: Figma could not add a "${step.planMode}" mode to ${collection.name}: ${messageOf(e)} Figma's Starter plan allows one mode per collection.`,
        );
      }
    }
  }

  const byName = new Map<string, Variable>();

  for (const { planned, match } of reconciled.upserts) {
    const v = match?.v ?? figma.variables.createVariable(planned.name, collection, planned.type);

    if (planned.scopes) {
      try {
        // SAFETY: Figma checks each scope as it sets them, and a scope it does not know lands in the catch below.
        v.scopes = planned.scopes as VariableScope[];
      } catch (e) {
        warnings.push(`${planned.name} keeps its scopes: ${messageOf(e)}`);
      }
    }

    if (planned.codeSyntaxWeb) v.setVariableCodeSyntax("WEB", planned.codeSyntaxWeb);
    byName.set(planned.name, v);
  }

  for (const pass of ["literal", "alias"] as const) {
    for (const assignment of reconciled.assignments) {
      const modeId = modeIds.get(assignment.mode);

      if (!modeId) continue;

      if (assignment.kind === "unbound-alias") {
        if (pass === "alias") warnings.push(assignment.warning);
        continue;
      }

      if (assignment.kind !== pass) continue;
      const v = byName.get(assignment.variable)!;

      try {
        if (assignment.kind === "literal") {
          v.setValueForMode(
            modeId,
            Number(assignment.value) === assignment.value ? assignment.value : rgbaOf(String(assignment.value)),
          );
        } else {
          const target = byName.get(assignment.targetName) ?? assignment.target?.v;

          if (target) v.setValueForMode(modeId, figma.variables.createVariableAlias(target));
        }
      } catch (e) {
        warnings.push(`${assignment.variable} keeps its ${assignment.mode} value: ${messageOf(e)}`);
      }
    }
  }

  return {
    collection: collection.name,
    created: reconciled.summary.created,
    updated: reconciled.summary.updated,
    modes: collection.modes.map((m) => m.name),
    warnings,
  };
}
