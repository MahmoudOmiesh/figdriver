import type {
  ActiveUserRef,
  AuditRules,
  EditorCapabilities,
  ExportOptions,
  InspectApi,
  InspectOptions,
  OwnedAudit,
  PageAudit,
  PageFrames,
  PageLayers,
  ScreenShot,
  SectionShot,
  TabStatus,
} from "../core/protocol";
import { otherUsers } from "../core/users";
import { fw } from "./helpers";
import { ownerOf, read } from "./owned";
import { findNodes, inventory, layers, resolvePage } from "./read";
import { auditOf, treeOf } from "./review";
import { importTokens } from "./tokens";

async function ownedRoots(design: string | null) {
  const roots: SceneNode[] = [];

  for (const page of figma.root.children) {
    await page.loadAsync();
    roots.push(...page.children.filter((n) => (design ? ownerOf(n) === design : ownerOf(n))));
  }

  return roots;
}

// SVG and PDF exports reject a constraint, so only raster formats scale.
function settingsOf({ scale = 1, format = "png", bounds = "render" }: ExportOptions): ExportSettings {
  const useAbsoluteBounds = bounds === "layout";
  const constraint = { type: "SCALE", value: scale } as const;

  switch (format) {
    case "svg":
      return { format: "SVG", useAbsoluteBounds };
    case "pdf":
      return { format: "PDF", useAbsoluteBounds };
    case "jpg":
      return { format: "JPG", constraint, useAbsoluteBounds };
    case "png":
      return { format: "PNG", constraint, useAbsoluteBounds };
  }
}

const shot = async (n: SceneNode, options: ExportOptions): Promise<ScreenShot> => ({
  name: n.name,
  id: n.id,
  data: figma.base64Encode(await n.exportAsync(settingsOf(options))),
  format: options.format ?? "png",
});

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

/** What the open editor can do, by its type and the API it exposes. Dev Mode reads only. */
function capabilitiesOf(): EditorCapabilities {
  const editor = figma.editorType;

  return {
    write: editor !== "dev",
    variables: "variables" in figma,
    components: editor === "figma" && "createComponent" in figma,
    slides: editor === "slides" && "createSlide" in figma,
    figjam: editor === "figjam" && "createSticky" in figma,
    devMode: editor === "dev",
    buzz: editor === "buzz" && "buzz" in figma,
  };
}

/** `includeOwners` lists what figwright built, which loads every page, so only commands that report it ask. */
async function status(page: string | null = null, missing = false, includeOwners = true): Promise<TabStatus> {
  let absent: string | null = null;

  if (page !== null) {
    const target = resolvePage(page, missing);

    if (!target) absent = page;
    else if (target !== figma.currentPage) await figma.setCurrentPageAsync(target);
  }

  const owners = includeOwners ? [...new Set((await ownedRoots(null)).map(ownerOf))] : [];
  const me = currentUser();

  return {
    file: figma.root.name,
    editor: figma.editorType,
    page: { name: figma.currentPage.name, id: figma.currentPage.id },
    missing: absent,
    me: me?.name ?? null,
    users: users(me),
    owners,
    pageCount: figma.root.children.length,
    capabilities: capabilitiesOf(),
  };
}

async function audit(design: string | null, rules: AuditRules = "run"): Promise<OwnedAudit> {
  const roots = await ownedRoots(design);

  return { owners: [...new Set(roots.map(ownerOf))], ...(await auditOf(roots, rules)) };
}

/** A page's top-level layers audited with `rules`: hand-authored pages included, not only what figwright built. */
async function auditPage(page: string, rules: AuditRules): Promise<PageAudit> {
  const target = resolvePage(page, false);

  if (!target) throw new Error(`The file has no page "${page}".`);
  await target.loadAsync();
  const roots = [...target.children];

  return {
    page: { name: target.name, id: target.id },
    layers: roots.length,
    owners: [...new Set(roots.flatMap((n) => ownerOf(n) || []))],
    ...(await auditOf(roots, rules)),
  };
}

async function screens(design: string | null, options: ExportOptions): Promise<ScreenShot[]> {
  const out: ScreenShot[] = [];

  for (const root of await ownedRoots(design)) {
    if (root.type !== "SECTION") continue;

    for (const frame of root.children) {
      if (frame.type === "FRAME")
        out.push({ ...(await shot(frame, options)), name: design ? frame.name : `${ownerOf(root)} ${frame.name}` });
    }
  }

  return out;
}

/**
 * The screens of a page: Slides in the file's slide grid order; elsewhere top-level frames and slides, the frames in each section, and in
 * FigJam a section that holds no frame as itself.
 */
function screensOf(page: PageNode): SceneNode[] {
  if (figma.editorType === "slides" && "getSlideGrid" in figma) return figma.getSlideGrid().flat();

  return page.children.flatMap((child): SceneNode[] => {
    if (child.type === "FRAME" || child.type === "SLIDE") return [child];

    if (child.type !== "SECTION") return [];
    const frames = child.children.filter((n) => n.type === "FRAME");

    return frames.length || figma.editorType !== "figjam" ? frames : [child];
  });
}

async function pageFrames(page: string | null, options: ExportOptions): Promise<PageFrames> {
  const target = page === null ? figma.currentPage : resolvePage(page, false);

  if (!target) throw new Error(`The file has no page "${page}".`);
  await target.loadAsync();
  const out: ScreenShot[] = [];

  for (const n of screensOf(target)) out.push(await shot(n, options));

  return { page: { name: target.name, id: target.id }, shots: out };
}

async function nodes(ids: string[], options: ExportOptions, selection = false): Promise<ScreenShot[]> {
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
    out.push(await shot(n, options));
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
        // Layout bounds, so a drop shadow painting past the section never reads as a size or pixel difference.
        png: (await shot(n, { bounds: "layout" })).data,
      });
    }
  }

  return out;
}

async function pageLayers(page: string, depth: number, options?: InspectOptions): Promise<PageLayers> {
  const target = resolvePage(page, false);

  if (!target) throw new Error(`The file has no page "${page}".`);

  return { page: { name: target.name, id: target.id }, layers: await layers([target.id], false, depth, options) };
}

const tree = async () => treeOf(await ownedRoots(null));

const api: InspectApi = {
  status,
  audit,
  auditPage,
  screens,
  pageFrames,
  nodes,
  sections,
  tree,
  inventory,
  layers,
  pageLayers,
  find: findNodes,
  importTokens,
};

Object.assign(globalThis, { figwright: api, fw });
