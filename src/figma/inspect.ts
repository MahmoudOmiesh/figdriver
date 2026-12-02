import type {
  ActiveUserRef,
  InspectApi,
  AuditRules,
  OwnedAudit,
  PageFrames,
  PageLayers,
  ScreenShot,
  SectionShot,
  TabStatus,
} from "../core/protocol";
import { otherUsers } from "../core/users";
import { ownerOf, read } from "./owned";
import { inventory, layers } from "./read";
import { auditOf, treeOf } from "./review";

async function ownedRoots(design: string | null) {
  const roots: SceneNode[] = [];

  for (const page of figma.root.children) {
    await page.loadAsync();
    roots.push(...page.children.filter((n) => (design ? ownerOf(n) === design : ownerOf(n))));
  }

  return roots;
}

const png = async (n: SceneNode, scale: number) =>
  figma.base64Encode(await n.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } }));

function currentUser(): ActiveUserRef | null {
  try {
    const u = figma.currentUser;

    return u ? { id: u.id, name: u.name, sessionId: u.sessionId } : null;
  } catch {
    return null;
  }
}

/** Other active sessions in the file, or null where the editor does not say: the typings document `activeUsers` for FigJam only. */
function users(me: ActiveUserRef | null) {
  try {
    const active = figma.activeUsers;

    return otherUsers(me, active ? active.map((u) => ({ id: u.id, name: u.name, sessionId: u.sessionId })) : null);
  } catch {
    return null;
  }
}

function resolvePage(page: string, missing: boolean): PageNode | null {
  const pages = figma.root.children.map((p) => `"${p.name}" (${p.id})`).join(", ");
  const matches = figma.root.children.filter((p) => p.id === page || p.name === page);

  if (matches.length > 1)
    throw new Error(`Several pages are named "${page}". Pass one's id to --page instead: ${pages}`);

  if (!matches.length && (!missing || /^\d+:\d+$/.test(page)))
    throw new Error(`The file has no page "${page}". Its pages: ${pages}`);

  return matches[0] ?? null;
}

async function status(page: string | null = null, missing = false): Promise<TabStatus> {
  let absent: string | null = null;

  if (page !== null) {
    const target = resolvePage(page, missing);

    if (target) await figma.setCurrentPageAsync(target);
    else absent = page;
  }

  const owners = [...new Set((await ownedRoots(null)).map(ownerOf))];
  const me = currentUser();

  return {
    file: figma.root.name,
    editor: figma.editorType,
    page: { name: figma.currentPage.name, id: figma.currentPage.id },
    missing: absent,
    me: me?.name ?? null,
    users: users(me),
    owners,
  };
}

async function audit(design: string | null, rules: AuditRules = "run"): Promise<OwnedAudit> {
  const roots = await ownedRoots(design);

  return { owners: [...new Set(roots.map(ownerOf))], ...(await auditOf(roots, rules)) };
}

async function screens(design: string | null, scale: number): Promise<ScreenShot[]> {
  const out: ScreenShot[] = [];

  for (const root of await ownedRoots(design)) {
    if (root.type !== "SECTION") continue;

    for (const frame of root.children) {
      if (frame.type === "FRAME")
        out.push({
          name: design ? frame.name : `${ownerOf(root)} ${frame.name}`,
          id: frame.id,
          png: await png(frame, scale),
        });
    }
  }

  return out;
}

async function pageFrames(page: string | null, scale: number): Promise<PageFrames> {
  const target = page === null ? figma.currentPage : resolvePage(page, false);

  if (!target) throw new Error(`The file has no page "${page}".`);
  await target.loadAsync();
  const out: ScreenShot[] = [];

  for (const child of target.children) {
    if (child.type === "FRAME") out.push({ name: child.name, id: child.id, png: await png(child, scale) });
    else if (child.type === "SECTION") {
      for (const frame of child.children) {
        if (frame.type === "FRAME") out.push({ name: frame.name, id: frame.id, png: await png(frame, scale) });
      }
    }
  }

  return { page: { name: target.name, id: target.id }, shots: out };
}

async function nodes(ids: string[], scale: number, selection = false): Promise<ScreenShot[]> {
  const targets: BaseNode[] = selection ? [...figma.currentPage.selection] : [];

  if (selection && !targets.length) throw new Error("Nothing is selected in the open file.");

  for (const id of selection ? [] : ids) {
    const n = await figma.getNodeByIdAsync(id);

    if (!n || !("exportAsync" in n) || n.type === "PAGE") throw new Error(`No exportable node with id ${id}`);
    targets.push(n);
  }

  const out: ScreenShot[] = [];

  for (const n of targets) {
    if (!("exportAsync" in n) || n.type === "PAGE")
      throw new Error(`Selected node "${n.name}" (${n.id}) is not exportable.`);
    out.push({ name: n.name, id: n.id, png: await png(n, scale) });
  }

  return out;
}

async function sections(ids: string[]): Promise<SectionShot[]> {
  const out: SectionShot[] = [];

  for (const id of ids) {
    const root = await figma.getNodeByIdAsync(id);

    if (!root || root.type === "DOCUMENT" || root.type === "PAGE" || !("findAll" in root) || root.removed)
      throw new Error(`The build has no node ${id} any more: a later run or a person removed it.`);

    for (const n of root.findAll((d) => d.type === "INSTANCE" && !!read(d, "box"))) {
      out.push({
        name: n.name,
        id: n.id,
        box: JSON.parse(read(n, "box")),
        bg: read(n, "bg") || undefined,
        png: await png(n, 1),
      });
    }
  }

  return out;
}

async function pageLayers(page: string, depth: number): Promise<PageLayers> {
  const target = resolvePage(page, false);

  if (!target) throw new Error(`The file has no page "${page}".`);

  return { page: { name: target.name, id: target.id }, layers: await layers([target.id], false, depth) };
}

const tree = async () => treeOf(await ownedRoots(null));

const api: InspectApi = { status, audit, screens, pageFrames, nodes, sections, tree, inventory, layers, pageLayers };

Object.assign(globalThis, { figwright: api });
