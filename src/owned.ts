// Every top-level node, page, variable collection and style a run creates carries its owner's name,
// so a rerun replaces exactly its own output and leaves the rest of the file alone.

const NS = "designtofigma";
// The owner key is "import" because imports were tagged first. Files built before hand-built designs were tagged carry it too.
const KEYS = { owner: "import", anchor: "anchor", box: "box" } as const;

type Holder = Pick<BaseNode, "getSharedPluginData" | "setSharedPluginData">;

export const read = (n: Holder, key: keyof typeof KEYS) => n.getSharedPluginData(NS, KEYS[key]);
export const write = (n: Holder, key: keyof typeof KEYS, value: string) => n.setSharedPluginData(NS, KEYS[key], value);

export const ownerOf = (n: Holder) => read(n, "owner");
export const ownedBy = (owner: string) => (n: Holder) => ownerOf(n) === owner;

export function own<N extends Holder>(n: N, owner: string): N {
  write(n, "owner", owner);
  return n;
}

/** Removes what `owner` left on the current page, and its variable collections and styles. Pages are the caller's to remove. */
export async function removeOwned(owner: string) {
  const owned = ownedBy(owner);
  for (const n of figma.currentPage.children) if (owned(n)) n.remove();
  for (const c of await figma.variables.getLocalVariableCollectionsAsync()) if (owned(c)) c.remove();
  const styles = [...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalEffectStylesAsync()), ...(await figma.getLocalPaintStylesAsync())];
  for (const s of styles) if (owned(s)) s.remove();
}
