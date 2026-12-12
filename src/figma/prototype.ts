import type { PrototypeAction } from "../core/protocol";

function summarize(a: Action): PrototypeAction {
  return {
    type: a.type,
    destination: a.type === "URL" ? a.url : "destinationId" in a ? (a.destinationId ?? undefined) : undefined,
    navigation: "navigation" in a ? a.navigation : undefined,
    transition: "transition" in a ? a.transition?.type : undefined,
    conditionalBlocks:
      a.type === "CONDITIONAL"
        ? a.conditionalBlocks.map((b) => ({ hasCondition: !!b.condition, actions: b.actions.map(summarize) }))
        : undefined,
  };
}

export const reactionOf = (r: Reaction) => ({
  trigger: r.trigger?.type ?? "NONE",
  actions: (r.actions ?? []).map(summarize),
});

export function destinationsOf(reactions: readonly Reaction[]) {
  const ids = new Set<string>();

  function visit(a: Action) {
    if (a.type === "NODE" && a.destinationId) ids.add(a.destinationId);

    if (a.type === "CONDITIONAL") for (const block of a.conditionalBlocks) block.actions.forEach(visit);
  }

  for (const r of reactions) r.actions?.forEach(visit);

  return ids;
}

export function retarget(reactions: readonly Reaction[], from: string, to: string): Reaction[] {
  function replace(a: Action): Action {
    if (a.type === "NODE" && a.destinationId === from) return { ...a, destinationId: to };

    if (a.type !== "CONDITIONAL") return a;

    return { ...a, conditionalBlocks: a.conditionalBlocks.map((b) => ({ ...b, actions: b.actions.map(replace) })) };
  }

  return reactions.map((r) => ({ trigger: r.trigger, actions: r.actions?.map(replace) }));
}
