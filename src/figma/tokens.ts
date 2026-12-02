import type { TokenImportPlan, TokenImportSummary } from "../core/protocol";
import { matchVariable, modeKey, rgbaOf } from "../core/tokens";

const reason = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Each plan mode's id in the collection, adding the modes it lacks. The plan's first mode is always the default mode. */
function modesFor(collection: VariableCollection, plan: TokenImportPlan, warnings: string[]) {
  const ids = new Map([[plan.modes[0], collection.defaultModeId]]);

  for (const mode of plan.modes.slice(1)) {
    const found = collection.modes.find((m) => modeKey(m.name) === modeKey(mode));

    if (found) {
      ids.set(mode, found.modeId);
      continue;
    }

    try {
      ids.set(mode, collection.addMode(mode));
    } catch (e) {
      warnings.push(
        `The ${mode} values were left out: Figma could not add a "${mode}" mode to ${collection.name}: ${reason(e)} Figma's Starter plan allows one mode per collection.`,
      );
    }
  }

  return ids;
}

/**
 * Finds or creates the plan's collection and upserts its variables in two passes, so an alias binds once its target exists. A mode the
 * plan does not set takes the default mode's value.
 */
export async function importTokens(plan: TokenImportPlan): Promise<TokenImportSummary> {
  const warnings: string[] = [];
  const local = await figma.variables.getLocalVariablesAsync();
  const found = (await figma.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === plan.collection);
  const collection = found ?? figma.variables.createVariableCollection(plan.collection);

  if (!found) collection.renameMode(collection.defaultModeId, plan.modes[0]);
  const modeIds = modesFor(collection, plan, warnings);

  const own = local
    .filter((v) => v.variableCollectionId === collection.id)
    .map((v) => ({ v, name: v.name, web: v.codeSyntax.WEB }));

  const byName = new Map<string, Variable>();
  let created = 0;
  let updated = 0;

  for (const planned of plan.variables) {
    const match = matchVariable(planned, own)?.v;

    if (match && match.resolvedType !== planned.type) {
      warnings.push(
        `${planned.name} is left out: ${collection.name}/${match.name} is a ${match.resolvedType} variable.`,
      );
      continue;
    }

    const v = match ?? figma.variables.createVariable(planned.name, collection, planned.type);

    if (match) updated++;
    else created++;

    if (planned.scopes) {
      try {
        // SAFETY: Figma checks each scope as it sets them, and a scope it does not know lands in the catch below.
        v.scopes = planned.scopes as VariableScope[];
      } catch (e) {
        warnings.push(`${planned.name} keeps its scopes: ${reason(e)}`);
      }
    }

    if (planned.codeSyntaxWeb) v.setVariableCodeSyntax("WEB", planned.codeSyntaxWeb);
    byName.set(planned.name, v);
  }

  const targetOf = (name: string, type: VariableResolvedDataType) =>
    byName.get(name) ?? local.find((v) => v.name === name && v.resolvedType === type);

  for (const aliases of [false, true]) {
    for (const planned of plan.variables) {
      const v = byName.get(planned.name);

      if (!v) continue;

      for (const [mode, modeId] of modeIds) {
        const value = planned.values[mode] ?? planned.values[plan.modes[0]];

        if (value === undefined || value instanceof Object !== aliases) continue;

        try {
          if (value instanceof Object) {
            const target = targetOf(value.alias, v.resolvedType);

            if (target) v.setValueForMode(modeId, figma.variables.createVariableAlias(target));
            else
              warnings.push(
                `${planned.name} keeps its ${mode} value: it aliases ${value.alias}, which neither the tokens file nor this Figma file holds.`,
              );
          } else v.setValueForMode(modeId, Number(value) === value ? value : rgbaOf(String(value)));
        } catch (e) {
          warnings.push(`${planned.name} keeps its ${mode} value: ${reason(e)}`);
        }
      }
    }
  }

  return {
    collection: collection.name,
    created,
    updated,
    modes: collection.modes.map((m) => m.name),
    warnings,
  };
}
