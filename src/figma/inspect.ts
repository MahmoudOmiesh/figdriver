// Read-only reports on the open file: what d2f built, and through ./read any file. `bun d2f` bundles this file into the Figma tab and calls `d2f.<name>()`.
import { ownerOf, read } from "./owned";
import { inventory, layers } from "./read";
import { auditOf, treeOf } from "./review";

/** The top-level nodes runs have built, on every page. `design` narrows them to what the spec of that `name` built. */
async function ownedRoots(design: string | null) {
  const roots: SceneNode[] = [];
  for (const page of figma.root.children) {
    await page.loadAsync();
    roots.push(...page.children.filter((n) => (design ? ownerOf(n) === design : ownerOf(n))));
  }
  return roots;
}

const png = async (n: SceneNode, scale: number) => figma.base64Encode(await n.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } }));

/** Who is in the file, or null where the editor does not say: the typings document `activeUsers` for FigJam only. */
function users() {
  try {
    return figma.activeUsers?.map((u) => u.name) ?? null;
  } catch {
    return null;
  }
}

/**
 * Which file and page a command is about to touch, who else is in it, and whose output it already holds. `page`, a page's id or its
 * name, names the page to make current first. With `missing` set, a name no page has is no error: it comes back as `missing`, for
 * `d2f run` to make its build page into that page.
 */
async function status(page: string | null = null, missing = false) {
  let absent: string | null = null;
  if (page !== null) {
    const pages = figma.root.children.map((p) => `"${p.name}" (${p.id})`).join(", ");
    const matches = figma.root.children.filter((p) => p.id === page || p.name === page);
    if (matches.length > 1) throw new Error(`Several pages are named "${page}". Pass one's id to --page instead: ${pages}`);
    if (!matches.length && (!missing || /^\d+:\d+$/.test(page))) throw new Error(`The file has no page "${page}". Its pages: ${pages}`);
    if (matches.length) await figma.setCurrentPageAsync(matches[0]);
    else absent = page;
  }
  const owners = [...new Set((await ownedRoots(null)).map(ownerOf))];
  return { file: figma.root.name, editor: figma.editorType, page: { name: figma.currentPage.name, id: figma.currentPage.id }, missing: absent, users: users(), owners };
}

async function audit(design: string | null) {
  const roots = await ownedRoots(design);
  return { owners: [...new Set(roots.map(ownerOf))], ...(await auditOf(roots)) };
}

/** Every screen built, as base64 PNG: the frames that sit directly in a section. Across designs, the owner leads the name. */
async function screens(design: string | null, scale: number) {
  const out: { name: string; id: string; png: string }[] = [];
  for (const root of await ownedRoots(design)) {
    if (root.type !== "SECTION") continue;
    for (const frame of root.children) {
      if (frame.type === "FRAME") out.push({ name: design ? frame.name : `${ownerOf(root)} ${frame.name}`, id: frame.id, png: await png(frame, scale) });
    }
  }
  return out;
}

async function node(id: string, scale: number) {
  const n = await figma.getNodeByIdAsync(id);
  if (!n || !("exportAsync" in n) || n.type === "PAGE") throw new Error(`No exportable node with id ${id}`);
  return png(n, scale);
}

/** Each section of the build whose top-level nodes have these ids, at 1x, beside the box it had in the source page, for a pixel comparison. */
async function sections(ids: string[]) {
  const out: { name: string; id: string; box: [number, number, number, number]; png: string }[] = [];
  for (const id of ids) {
    const root = await figma.getNodeByIdAsync(id);
    if (!root || root.type === "DOCUMENT" || root.type === "PAGE" || !("findAll" in root) || root.removed) throw new Error(`The build has no node ${id} any more: a later run or a person removed it.`);
    for (const n of root.findAll((d) => d.type === "INSTANCE" && !!read(d, "box"))) {
      out.push({ name: n.name, id: n.id, box: JSON.parse(read(n, "box")), png: await png(n, 1) });
    }
  }
  return out;
}

/** Everything runs have built. Compare a tree taken before an engine change with one taken after. */
const tree = async () => treeOf(await ownedRoots(null));

const api = { status, audit, screens, node, sections, tree, inventory, layers };
export type Api = typeof api;
Object.assign(globalThis, { d2f: api });
