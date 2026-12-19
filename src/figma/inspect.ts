import type {
  ActiveUserRef,
  AuditRules,
  EditorCapabilities,
  ExportedNodes,
  ExportOptions,
  ImageFillAsset,
  ImageFillExport,
  ImageFillRef,
  InspectApi,
  NodeImageFills,
  NodeTarget,
  OwnedAudit,
  PageAudit,
  ScreenShot,
  SectionShot,
  TabFailure,
  TabStatus,
} from "../core/protocol";
import { otherUsers } from "../core/inspect";
import { messageOf } from "../core/snapshot";
import { edit } from "./edit";
import { fd } from "./helpers";
import { ownerOf, read, Refusal } from "./owned";
import {
  collections,
  compactLayers,
  findNodes,
  hasImageFilters,
  inventory,
  layers,
  resolvePage,
  resolveTarget,
} from "./read";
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

function users(me: ActiveUserRef | null) {
  try {
    const active = figma.activeUsers;

    return otherUsers(me, active ? active.map((u) => ({ id: u.id, name: u.name, sessionId: u.sessionId })) : null);
  } catch {
    return null;
  }
}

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

async function auditPage(page: string, rules: AuditRules): Promise<PageAudit> {
  const target = resolvePage(page);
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

async function exportNodes(target: NodeTarget, options: ExportOptions): Promise<ExportedNodes> {
  const { page, roots } = await resolveTarget(target, "screens");
  const shots: ScreenShot[] = [];

  for (const n of roots) {
    if (!("exportAsync" in n) || n.type === "PAGE")
      throw new Error(
        target.kind === "selection"
          ? `Selected node "${n.name}" (${n.id}) is not exportable.`
          : `No exportable node with id ${n.id}`,
      );
    shots.push(await shot(n, options));
  }

  return { page, shots };
}

function collectImagePaints(paints: readonly Paint[], hashes: Set<string>, out: ImageFillRef[]) {
  for (let index = 0; index < paints.length; index++) {
    const p = paints[index];

    if (p.type !== "IMAGE" || !p.imageHash) continue;
    hashes.add(p.imageHash);
    out.push({
      index,
      hash: p.imageHash,
      scaleMode: p.scaleMode,
      filtersApplied: hasImageFilters(p.filters) ? true : undefined,
    });
  }
}

async function imageFills(target: NodeTarget): Promise<ImageFillExport> {
  const { page, roots } = await resolveTarget(target);
  const seenNodes = new Set<string>();
  const hashes = new Set<string>();
  const nodesOut: NodeImageFills[] = [];

  const scan = (n: BaseNode) => {
    if (seenNodes.has(n.id)) return;
    seenNodes.add(n.id);

    if ("fills" in n) {
      if (n.fills === figma.mixed) {
        if (n.type === "TEXT") {
          const images: ImageFillRef[] = [];

          for (const seg of n.getStyledTextSegments(["fills"])) collectImagePaints(seg.fills, hashes, images);

          if (images.length) nodesOut.push({ id: n.id, name: n.name, images });
        } else {
          nodesOut.push({ id: n.id, name: n.name, images: [], mixed: true });
        }
      } else {
        const images: ImageFillRef[] = [];
        collectImagePaints(n.fills, hashes, images);

        if (images.length) nodesOut.push({ id: n.id, name: n.name, images });
      }
    }

    if ("children" in n) {
      for (const child of n.children) scan(child);
    }
  };

  for (const root of roots) scan(root);

  const assets: ImageFillAsset[] = [];
  const missing: string[] = [];

  for (const hash of hashes) {
    const img = figma.getImageByHash(hash);

    if (!img) {
      missing.push(hash);
      continue;
    }

    try {
      const bytes = await img.getBytesAsync();
      const size = await img.getSizeAsync().catch(() => undefined);

      assets.push({
        hash,
        width: size?.width,
        height: size?.height,
        data: figma.base64Encode(bytes),
      });
    } catch {
      missing.push(hash);
    }
  }

  return { page, roots: roots.map((r) => r.id), nodes: nodesOut, assets, missing };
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
        png: (await shot(n, { bounds: "layout" })).data,
      });
    }
  }

  return out;
}

const tree = async () => treeOf(await ownedRoots(null));

const api: InspectApi = {
  edit,
  status,
  audit,
  auditPage,
  screens,
  exportNodes,
  imageFills,
  sections,
  tree,
  collections,
  inventory,
  layers,
  compactLayers,
  find: findNodes,
  importTokens,
};

const figdriverFailure = (e: Error): TabFailure => ({
  tabFailure:
    e instanceof Refusal
      ? { error: e.message, code: e.code, candidates: e.candidates, next: e.next }
      : { error: messageOf(e) },
});

Object.assign(globalThis, { figdriver: api, figdriverFailure, fd });
