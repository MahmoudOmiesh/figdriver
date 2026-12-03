import type { TokenImportPlan, TokenImportSummary } from "../core/protocol";
import { messageOf } from "../core/snapshot";
import { aliasTarget, modeKey, rgbaOf, unboundAlias, upsertsOf } from "../core/tokens";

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
        `The ${mode} values were left out: Figma could not add a "${mode}" mode to ${collection.name}: ${messageOf(e)} Figma's Starter plan allows one mode per collection.`,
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

  const typed = local.map((v) => ({ v, name: v.name, type: v.resolvedType, web: v.codeSyntax.WEB }));
  const own = typed.filter(({ v }) => v.variableCollectionId === collection.id);
  const { upserts, warnings: skipped } = upsertsOf(plan, own);

  warnings.push(...skipped);
  const byName = new Map<string, (typeof typed)[number]>();

  for (const { planned, match } of upserts) {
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
    byName.set(planned.name, { v, name: v.name, type: v.resolvedType, web: v.codeSyntax.WEB });
  }

  for (const aliases of [false, true]) {
    for (const { planned } of upserts) {
      const { v } = byName.get(planned.name)!;

      for (const [mode, modeId] of modeIds) {
        const value = planned.values[mode] ?? planned.values[plan.modes[0]];

        if (value === undefined || value instanceof Object !== aliases) continue;

        try {
          if (value instanceof Object) {
            const target = aliasTarget(value.alias, v.resolvedType, byName, typed);

            if (target) v.setValueForMode(modeId, figma.variables.createVariableAlias(target.v));
            else warnings.push(unboundAlias(planned.name, mode, value.alias));
          } else v.setValueForMode(modeId, Number(value) === value ? value : rgbaOf(String(value)));
        } catch (e) {
          warnings.push(`${planned.name} keeps its ${mode} value: ${messageOf(e)}`);
        }
      }
    }
  }

  const updated = upserts.filter((u) => u.match).length;

  return {
    collection: collection.name,
    created: upserts.length - updated,
    updated,
    modes: collection.modes.map((m) => m.name),
    warnings,
  };
}
