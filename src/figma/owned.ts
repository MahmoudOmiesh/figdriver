export const NS = "figdriver";

export const KEYS = {
  owner: "owner",
  anchor: "anchor",
  box: "box",
  bg: "bg",
  fingerprint: "fingerprint",
  layers: "layerFingerprints",
  flow: "flow",
  artwork: "artwork",
} as const;

type Holder = Pick<BaseNode, "getSharedPluginData" | "setSharedPluginData">;

export const read = (n: Holder, key: keyof typeof KEYS) => n.getSharedPluginData(NS, KEYS[key]);
export const write = (n: Holder, key: keyof typeof KEYS, value: string) => n.setSharedPluginData(NS, KEYS[key], value);

export const ownerOf = (n: Holder) => read(n, "owner");

export const ownedBy = (owner: string) => (n: Holder) => owner !== "" && ownerOf(n) === owner;

export const outputOf = (owner: string) => (n: SceneNode) => n.type !== "INSTANCE" && ownedBy(owner)(n);

export function own<N extends Holder>(n: N, owner: string): N {
  write(n, "owner", owner);

  return n;
}

export async function localStyles() {
  return [
    ...(await figma.getLocalTextStylesAsync()),
    ...(await figma.getLocalPaintStylesAsync()),
    ...(await figma.getLocalEffectStylesAsync()),
  ];
}

export function hasAncestor(n: BaseNode, test: (node: BaseNode) => boolean, includeSelf = true) {
  for (let p: BaseNode | null = includeSelf ? n : n.parent; p; p = p.parent) if (test(p)) return true;

  return false;
}

export const componentFullName = (c: ComponentNode) =>
  c.parent?.type === "COMPONENT_SET" ? `${c.parent.name}/${c.name}` : c.name;

export function nodePathOf(n: BaseNode, sep = " / "): string {
  const names: string[] = [];

  for (let at: BaseNode | null = n; at && at.type !== "PAGE" && at.type !== "DOCUMENT"; at = at.parent)
    names.unshift(at.name);

  return names.join(sep);
}

export function singleBoundVariables(
  bound: SceneNodeMixin["boundVariables"] | TextStyle["boundVariables"],
): [string, VariableAlias][] {
  const out: [string, VariableAlias][] = [];

  for (const [field, alias] of Object.entries(bound ?? {})) {
    if (Array.isArray(alias) || field === "componentProperties") continue;
    // SAFETY: Figma binds a field to one alias or a list of them. componentProperties, the one map of bindings, was skipped above.
    out.push([field, alias as VariableAlias]);
  }

  return out;
}

export function instanceProperties(n: InstanceNode): Record<string, string | boolean> | undefined {
  try {
    const entries = Object.entries(n.componentProperties).map(([key, p]) => [key, p.value] as const);

    return entries.length ? Object.fromEntries(entries) : undefined;
  } catch {
    return undefined;
  }
}

export async function ownedItems(owner: string, page?: PageNode) {
  const styles = await localStyles();

  return [
    ...(page?.children.filter(outputOf(owner)) ?? []),
    ...[...(await figma.variables.getLocalVariableCollectionsAsync()), ...styles].filter(ownedBy(owner)),
  ];
}
