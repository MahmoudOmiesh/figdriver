import { shellArgument } from "../core/inspect";
import type { Candidate, EditFailure } from "../core/protocol";

export const NS = "figdriver";

export class Refusal extends Error {
  constructor(
    message: string,
    readonly code: EditFailure["code"],
    readonly candidates?: Candidate[],
    readonly next?: string,
  ) {
    super(message);
  }
}

const NODE_ID = /^I?\d+:\d+(?:;I?\d+:\d+)*$/;

const candidatesOf = (nodes: BaseNode[]) =>
  nodes.slice(0, 10).map((n) => ({ id: n.id, type: n.type, path: nodePathOf(n) }));

function insideNamed(n: BaseNode, names: string[]) {
  let i = names.length - 1;

  for (let at = n.parent; at && i >= 0 && at.type !== "PAGE"; at = at.parent) if (at.name === names[i]) i--;

  return i < 0;
}

function layerAt(path: string, scope: boolean): SceneNode {
  const page = figma.currentPage;
  const readings = [path.split(" / ")];

  if (/\S\/|\/\S/.test(path)) readings.push(path.split("/"));
  const paths = readings.map((parts) => parts.map((part) => part.trim()));

  const found = page.findAll(
    (n) =>
      n.name === path ||
      paths.some(
        (parts) => parts.length > 1 && n.name === parts[parts.length - 1] && insideNamed(n, parts.slice(0, -1)),
      ),
  );

  if (found.length === 1) return found[0];

  if (scope && found.length) {
    const outer = found.find((n) => found.every((m) => hasAncestor(m, (a) => a.id === n.id)));

    if (outer) return outer;
  }

  const where = `on the current page "${page.name}"`;

  if (found.length)
    throw new Refusal(
      `${found.length} layers ${where} match "${path}". Pass a candidate's id or a longer path.`,
      "AMBIGUOUS_TARGET",
      candidatesOf(found),
    );
  const names = paths[0].length > 1 ? paths[0] : paths[paths.length - 1];
  const word = (names.pop() || path).toLowerCase();
  const named = (n: SceneNode) => n.name.toLowerCase().includes(word);

  const similar = page
    .findAll((n) => named(n) || (n.type === "TEXT" && n.characters.toLowerCase().includes(word)))
    .sort((a, b) => Number(insideNamed(b, names)) - Number(insideNamed(a, names)));

  throw new Refusal(
    `No layer ${where} matches "${path}".${similar.length ? " Layers with similar names or text are listed as candidates." : ""} Paths name layers from outer to inner, separated by " / ", and may skip levels.`,
    "TARGET_NOT_FOUND",
    candidatesOf(similar),
    `figdriver find --${similar.length && !similar.some(named) ? "text" : "name"} ${shellArgument(word)} --json`,
  );
}

export async function nodeOf(ref: string, scope = false): Promise<BaseNode> {
  if (!NODE_ID.test(ref)) return layerAt(ref, scope);
  const n = await figma.getNodeByIdAsync(ref);

  if (!n)
    throw new Refusal(
      `No layer has id ${ref} in this file.`,
      "TARGET_NOT_FOUND",
      undefined,
      "figdriver find --name '<layer name>' --json",
    );

  return n;
}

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
