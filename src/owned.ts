// Every top-level node, variable collection and style a run creates carries its owner's name,
// so a rerun replaces exactly its own output and leaves the rest of the file alone.

const NS = "designtofigma";
// The owner's key is "import", and files built by earlier versions carry it.
const KEYS = { owner: "import", design: "design", anchor: "anchor", box: "box", fingerprint: "fingerprint" } as const;

/** The folder under designs/ a bundle was built from. `bun d2f build` defines it, so a report can cover one design. */
declare const DESIGN: string | undefined;

type Holder = Pick<BaseNode, "getSharedPluginData" | "setSharedPluginData">;

export const read = (n: Holder, key: keyof typeof KEYS) => n.getSharedPluginData(NS, KEYS[key]);
export const write = (n: Holder, key: keyof typeof KEYS, value: string) => n.setSharedPluginData(NS, KEYS[key], value);

export const ownerOf = (n: Holder) => read(n, "owner");
export const designOf = (n: Holder) => read(n, "design");
export const ownedBy = (owner: string) => (n: Holder) => ownerOf(n) === owner;
/** `owner`'s top-level output. An instance of one of its components reads as `owner`'s too, but belongs to whoever placed it. */
export const outputOf = (owner: string) => (n: SceneNode) => n.type !== "INSTANCE" && ownedBy(owner)(n);

export function own<N extends Holder>(n: N, owner: string): N {
  write(n, "owner", owner);
  if (typeof DESIGN !== "undefined") write(n, "design", DESIGN);
  return n;
}

/** What `owner` has built: its nodes on `page`, its variable collections and its styles. */
export async function ownedItems(owner: string, page: PageNode) {
  const styles = [...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalEffectStylesAsync()), ...(await figma.getLocalPaintStylesAsync())];
  return [...page.children.filter(outputOf(owner)), ...[...(await figma.variables.getLocalVariableCollectionsAsync()), ...styles].filter(ownedBy(owner))];
}
