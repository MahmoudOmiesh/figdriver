// Every top-level node, variable collection and style a run creates carries its owner's name,
// so a rerun replaces exactly its own output and leaves the rest of the file alone.

const NS = "designtofigma";
// The owner's key is "import", and files built by earlier versions carry it.
const KEYS = { owner: "import", design: "design", anchor: "anchor", box: "box", fingerprint: "fingerprint", flow: "flow" } as const;

type Holder = Pick<BaseNode, "getSharedPluginData" | "setSharedPluginData">;

export const read = (n: Holder, key: keyof typeof KEYS) => n.getSharedPluginData(NS, KEYS[key]);
export const write = (n: Holder, key: keyof typeof KEYS, value: string) => n.setSharedPluginData(NS, KEYS[key], value);

export const ownerOf = (n: Holder) => read(n, "owner");
/** The folder an earlier version recorded. The owner, the spec's `name`, is now the design's only identity. */
export const designOf = (n: Holder) => read(n, "design");
/** Unset plugin data reads as "", so a blank owner owns nothing. */
export const ownedBy = (owner: string) => (n: Holder) => owner !== "" && ownerOf(n) === owner;
/** `owner`'s top-level output. An instance of one of its components reads as `owner`'s too, but belongs to whoever placed it. */
export const outputOf = (owner: string) => (n: SceneNode) => n.type !== "INSTANCE" && ownedBy(owner)(n);

export function own<N extends Holder>(n: N, owner: string): N {
  write(n, "owner", owner);
  return n;
}

/** What `owner` has built: its nodes on `page`, when one is given, its variable collections and its styles. */
export async function ownedItems(owner: string, page?: PageNode) {
  const styles = [...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalEffectStylesAsync()), ...(await figma.getLocalPaintStylesAsync())];
  return [...(page?.children.filter(outputOf(owner)) ?? []), ...[...(await figma.variables.getLocalVariableCollectionsAsync()), ...styles].filter(ownedBy(owner))];
}
