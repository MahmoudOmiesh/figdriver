// Read-only reports on the open file. `bun d2f` bundles this file into the Figma tab and calls `d2f.<name>()`.
import { designOf, ownerOf, read } from "./owned";
import { auditOf, treeOf } from "./review";

/** The top-level nodes runs have built, on every page. `design` narrows them to what one folder under designs/ built. */
async function ownedRoots(design: string | null) {
  const roots: SceneNode[] = [];
  for (const page of figma.root.children) {
    await page.loadAsync();
    roots.push(...page.children.filter((n) => (design ? designOf(n) === design : ownerOf(n))));
  }
  return roots;
}

const png = async (n: SceneNode, scale: number) => figma.base64Encode(await n.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } }));

/** Which file a command is about to touch, who else is in it, and whose output it already holds. */
async function status() {
  const owners = [...new Set((await ownedRoots(null)).map(ownerOf))];
  return { file: figma.root.name, editor: figma.editorType, page: figma.currentPage.name, users: figma.activeUsers.map((u) => u.name), owners };
}

async function audit(design: string | null) {
  const roots = await ownedRoots(design);
  return { owners: [...new Set(roots.map(ownerOf))], ...(await auditOf(roots)) };
}

/** Every screen built, as base64 PNG by name: the frames that sit directly in a section. Across designs, the owner leads the name. */
async function screens(design: string | null, scale: number) {
  const out: Record<string, string> = {};
  for (const root of await ownedRoots(design)) {
    if (root.type !== "SECTION") continue;
    for (const frame of root.children) if (frame.type === "FRAME") out[design ? frame.name : `${ownerOf(root)} ${frame.name}`] = await png(frame, scale);
  }
  return out;
}

async function node(id: string, scale: number) {
  const n = await figma.getNodeByIdAsync(id);
  if (!n || !("exportAsync" in n) || n.type === "PAGE") throw new Error(`No exportable node with id ${id}`);
  return png(n, scale);
}

/** Each section a design rebuilt, at 1x, beside the box it had in the source page, for a pixel comparison. */
async function sections(design: string) {
  const out: { name: string; box: [number, number, number, number]; size: [number, number]; png: string }[] = [];
  for (const root of await ownedRoots(design)) {
    if (!("findAll" in root)) continue;
    for (const n of root.findAll((d) => d.type === "INSTANCE" && !!read(d, "box"))) {
      out.push({ name: n.name, box: JSON.parse(read(n, "box")), size: [n.width, n.height], png: await png(n, 1) });
    }
  }
  return out;
}

/** Everything runs have built. Compare a tree taken before an engine change with one taken after. */
const tree = async () => treeOf(await ownedRoots(null));

const api = { status, audit, screens, node, sections, tree };
export type Api = typeof api;
Object.assign(globalThis, { d2f: api });
