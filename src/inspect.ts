// Read-only reports on the open file. `bun d2f` bundles this file into the Figma tab and calls `d2f.<name>()`.
import { hexOf } from "./css";
import { ownerOf, read } from "./owned";

const ARTWORK = new Set(["VECTOR", "BOOLEAN_OPERATION", "ELLIPSE", "RECTANGLE", "LINE", "POLYGON", "STAR", "GROUP"]);

const insideInstance = (n: BaseNode) => {
  for (let p = n.parent; p; p = p.parent) if (p.type === "INSTANCE") return true;
  return false;
};

const pathOf = (n: BaseNode) => {
  const parts: string[] = [];
  for (let p: BaseNode | null = n; p && p.type !== "PAGE"; p = p.parent) parts.unshift(p.name);
  return parts.join(" › ");
};

/** The top-level nodes runs have built: everything on a page a run owns, and the owned nodes on the current page. */
async function ownedRoots() {
  const roots: SceneNode[] = [];
  for (const page of figma.root.children) {
    if (ownerOf(page)) {
      await page.loadAsync();
      roots.push(...page.children);
    } else if (page === figma.currentPage) roots.push(...page.children.filter(ownerOf));
  }
  return roots;
}

/** A root is owned itself, or sits on a page that is. */
const rootOwner = (root: SceneNode) => ownerOf(root) || (root.parent ? ownerOf(root.parent) : "");

const png = async (n: SceneNode, scale: number) => figma.base64Encode(await n.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: scale } }));

/** Which file a command is about to touch, who else is in it, and whose output it already holds. */
async function status() {
  const owners: Record<string, number> = {};
  for (const n of [...figma.root.children, ...figma.currentPage.children]) {
    const owner = ownerOf(n);
    if (owner) owners[owner] = (owners[owner] ?? 0) + 1;
  }
  return { file: figma.root.name, editor: figma.editorType, page: figma.currentPage.name, users: figma.activeUsers.map((u) => u.name), owners };
}

/**
 * Checks built output against what a designer would hand over. `problems` should all be empty. `rawPaints` is context:
 * translucent token colors stay raw by design, and off-token colors are colors the source page never named.
 */
async function audit() {
  const roots = await ownedRoots();
  // Section backgrounds and the variant-set outline are page chrome, not design paints.
  const nodes = roots.flatMap((r) => [r, ...("findAll" in r ? r.findAll() : [])]).filter((n) => !insideInstance(n) && n.type !== "SECTION" && n.type !== "COMPONENT_SET");
  const tokens = new Set<string>();
  for (const v of await figma.variables.getLocalVariablesAsync()) {
    if (v.resolvedType !== "COLOR") continue;
    const value = Object.values(v.valuesByMode)[0];
    if (typeof value === "object" && "r" in value) tokens.add(hexOf(value));
  }

  // A frame that only holds vector shapes is artwork, such as an icon, and needs no auto layout.
  const isArtwork = (n: FrameNode | ComponentNode) => n.children.length > 0 && !n.findOne((d) => !ARTWORK.has(d.type));
  const frames = nodes.filter((n): n is FrameNode | ComponentNode => (n.type === "FRAME" || n.type === "COMPONENT") && !isArtwork(n));
  const texts = nodes.filter((n): n is TextNode => n.type === "TEXT");
  const instances = nodes.filter((n): n is InstanceNode => n.type === "INSTANCE");
  const mains = await Promise.all(instances.map((i) => i.getMainComponentAsync()));

  const raw: { node: SceneNode; hex: string; opacity: number }[] = [];
  for (const n of nodes) {
    const fills = "fills" in n && !("fillStyleId" in n && n.fillStyleId) ? n.fills : [];
    for (const paints of [fills, "strokes" in n ? n.strokes : []]) {
      if (typeof paints === "symbol") continue;
      for (const p of paints) {
        if (p.type === "SOLID" && p.visible !== false && !p.boundVariables?.color) raw.push({ node: n, hex: hexOf(p.color), opacity: p.opacity ?? 1 });
      }
    }
  }
  const rawText = texts.flatMap((t) => t.getStyledTextSegments(["fills"]).flatMap((s) => s.fills)).filter((p) => p.type === "SOLID" && !p.boundVariables?.color);
  const offToken = raw.filter((r) => !tokens.has(r.hex));

  return {
    owners: [...new Set(roots.map(rootOwner))],
    frames: frames.length,
    texts: texts.length,
    instances: instances.length,
    problems: {
      framesWithoutAutoLayout: frames.filter((n) => n.layoutMode === "NONE").map(pathOf),
      textsWithoutStyle: texts.filter((t) => t.getStyledTextSegments(["textStyleId"]).some((s) => !s.textStyleId)).map(pathOf),
      detachedInstances: instances.filter((_, i) => !mains[i] || mains[i].remote).map(pathOf),
      rawPaintsOnTokenColors: raw.filter((r) => tokens.has(r.hex) && r.opacity === 1).map((r) => pathOf(r.node)),
    },
    rawPaints: {
      translucentTokenColors: raw.filter((r) => tokens.has(r.hex) && r.opacity < 1).length,
      offToken: offToken.length,
      offTokenColors: [...new Set(offToken.map((r) => r.hex))],
      textRanges: rawText.length,
    },
  };
}

/** Every screen a run built, as base64 PNG by name: the frames that sit directly in a section. */
async function screens(scale: number) {
  const out: Record<string, string> = {};
  for (const root of await ownedRoots()) {
    if (root.type !== "SECTION") continue;
    for (const frame of root.children) if (frame.type === "FRAME") out[frame.name] = await png(frame, scale);
  }
  return out;
}

async function node(id: string, scale: number) {
  const n = await figma.getNodeByIdAsync(id);
  if (!n || !("exportAsync" in n) || n.type === "PAGE") throw new Error(`No exportable node with id ${id}`);
  return png(n, scale);
}

/** Each rebuilt section at 1x beside the box it had in the source page, for a pixel comparison. */
async function sections() {
  const out: { owner: string; name: string; box: [number, number, number, number]; size: [number, number]; png: string }[] = [];
  for (const root of await ownedRoots()) {
    if (!("findAll" in root)) continue;
    for (const n of root.findAll((d) => d.type === "INSTANCE" && !!read(d, "box"))) {
      out.push({ owner: rootOwner(root), name: n.name, box: JSON.parse(read(n, "box")), size: [n.width, n.height], png: await png(n, 1) });
    }
  }
  return out;
}

/**
 * Everything runs have built, without node ids, so two runs of the same input give the same bytes.
 * Compare a tree taken before an engine change with one taken after.
 */
async function tree() {
  const variables = await figma.variables.getLocalVariablesAsync();
  const varName = new Map(variables.map((v) => [v.id, v.name]));
  const styles = [...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalPaintStylesAsync()), ...(await figma.getLocalEffectStylesAsync())];
  const styleName = new Map(styles.map((s) => [s.id, s.name]));
  const round = (v: unknown) => (typeof v === "number" ? Math.round(v * 100) / 100 : typeof v === "symbol" ? "mixed" : v);
  const bare = (key: string) => key.split("#")[0];

  const paint = (p: Paint) => ({
    type: p.type, opacity: round(p.opacity), visible: p.visible,
    ...(p.type === "SOLID" && { color: hexOf(p.color), variable: p.boundVariables?.color && varName.get(p.boundVariables.color.id) }),
    ...(p.type === "IMAGE" && { image: p.imageHash, scale: p.scaleMode, transform: p.imageTransform?.map((row) => row.map(round)) }),
    ...("gradientStops" in p && {
      transform: p.gradientTransform.map((row) => row.map(round)),
      stops: p.gradientStops.map((s) => [round(s.position), hexOf(s.color), round(s.color.a), s.boundVariables?.color && varName.get(s.boundVariables.color.id)]),
    }),
  });
  const paints = (ps: readonly Paint[] | symbol) => (typeof ps === "symbol" ? "mixed" : ps.map(paint));
  const PLAIN = [
    "topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius", "opacity", "rotation", "visible", "strokeWeight", "strokeTopWeight", "strokeRightWeight",
    "strokeBottomWeight", "strokeLeftWeight", "strokeAlign", "dashPattern", "constraints", "maxWidth", "minHeight", "clipsContent", "layoutWrap", "layoutPositioning",
    "layoutSizingHorizontal", "layoutSizingVertical", "gridColumnSpan", "gridRowSpan", "gridChildHorizontalAlign", "gridChildVerticalAlign", "textAutoResize",
    "textAlignHorizontal", "maxLines", "textTruncation",
  ];

  const walk = async (n: SceneNode): Promise<Record<string, unknown>> => {
    const o: Record<string, unknown> = { type: n.type, name: n.name, x: round(n.x), y: round(n.y), w: round(n.width), h: round(n.height) };
    for (const key of PLAIN) if (key in n) o[key] = round(Reflect.get(n, key));
    if ("fills" in n) o.fills = paints(n.fills);
    if ("fillStyleId" in n && typeof n.fillStyleId === "string" && n.fillStyleId) o.fillStyle = styleName.get(n.fillStyleId);
    if ("strokes" in n) o.strokes = paints(n.strokes);
    if ("effects" in n) o.effects = n.effectStyleId ? styleName.get(n.effectStyleId) : n.effects.map((e) => [e.type, "radius" in e ? round(e.radius) : undefined]);
    if ("layoutMode" in n) {
      o.layout = [n.layoutMode, round(n.itemSpacing), n.primaryAxisAlignItems, n.counterAxisAlignItems];
      o.pad = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map(round);
      if (n.layoutMode === "GRID") o.grid = [n.gridColumnSizes, n.gridRowSizes, round(n.gridRowGap), round(n.gridColumnGap)];
      if (n.layoutGrids.length) o.layoutGrids = n.layoutGrids;
    }
    if ("boundVariables" in n && n.boundVariables) {
      o.variables = Object.fromEntries(Object.entries(n.boundVariables).filter(([key]) => key !== "fills" && key !== "strokes")
        .map(([key, alias]) => [key, "id" in alias && typeof alias.id === "string" ? varName.get(alias.id) : undefined]));
    }
    if (n.type === "TEXT") {
      o.characters = n.characters;
      o.segments = n.getStyledTextSegments(["textStyleId", "fills", "textDecoration"]).map((s) => [s.start, s.end, styleName.get(s.textStyleId), paints(s.fills), s.textDecoration]);
    }
    if ("componentPropertyReferences" in n && n.componentPropertyReferences) {
      o.references = Object.fromEntries(Object.entries(n.componentPropertyReferences).map(([key, ref]) => [key, typeof ref === "string" ? bare(ref) : undefined]));
    }
    if ("reactions" in n && n.reactions.length) o.reactions = n.reactions.map((r) => [r.trigger?.type, r.actions?.map((a) => a.type)]);
    if (n.type === "COMPONENT" || n.type === "COMPONENT_SET") {
      o.description = n.description;
      if (n.parent?.type !== "COMPONENT_SET") {
        o.properties = Object.fromEntries(Object.entries(n.componentPropertyDefinitions).map(([key, d]) => [bare(key), [d.type, d.type === "INSTANCE_SWAP" ? "" : d.defaultValue]]));
      }
    }
    if (n.type === "INSTANCE") {
      const main = await n.getMainComponentAsync();
      o.main = main && (main.parent?.type === "COMPONENT_SET" ? `${main.parent.name}/${main.name}` : main.name);
      o.exposed = n.isExposedInstance;
      o.values = Object.fromEntries(Object.entries(n.componentProperties).map(([key, p]) => [bare(key), p.type === "INSTANCE_SWAP" ? "swap" : p.value] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
    }
    if ("children" in n) {
      const children: Record<string, unknown>[] = [];
      for (const c of n.children) children.push(await walk(c));
      o.children = children;
    }
    return o;
  };

  const value = (v: VariableValue) =>
    typeof v !== "object" ? v : "id" in v ? `-> ${varName.get(v.id)}` : "r" in v ? ["a" in v ? round(v.a) : 1, hexOf(v)] : v;
  const nodes: Record<string, unknown>[] = [];
  for (const root of await ownedRoots()) nodes.push({ page: root.parent?.name, ...(await walk(root)) });
  return {
    variables: variables.map((v) => [v.name, v.resolvedType, v.scopes, Object.values(v.valuesByMode).map(value)] as const).sort(([a], [b]) => (a < b ? -1 : 1)),
    textStyles: (await figma.getLocalTextStylesAsync()).map((s) => [s.name, s.fontName, s.fontSize, s.lineHeight, s.letterSpacing, s.textCase]),
    paintStyles: (await figma.getLocalPaintStylesAsync()).map((s) => [s.name, s.paints.map(paint)]),
    effectStyles: (await figma.getLocalEffectStylesAsync()).map((s) => [s.name, s.effects]),
    flows: figma.currentPage.flowStartingPoints.map((f) => f.name),
    nodes,
  };
}

const api = { status, audit, screens, node, sections, tree };
export type Api = typeof api;
Object.assign(globalThis, { d2f: api });
