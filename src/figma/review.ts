// Reads built output back, for `bun d2f audit` and `tree` and for a run that checks its own build before replacing anything.
import { colorTokens, hexOf } from "./css";
import { ownedBy, ownerOf, read } from "./owned";
import { hash } from "./rerun";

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

/**
 * Checks built output against what a designer would hand over. `problems` should all be empty. `rawPaints` is context:
 * translucent token colors stay raw by design, and off-token colors are colors the source page never named.
 */
export async function auditOf(roots: SceneNode[]) {
  // Section backgrounds and the variant-set outline are page chrome, not design paints.
  const nodes = roots.flatMap((r) => [r, ...("findAll" in r ? r.findAll() : [])]).filter((n) => !insideInstance(n) && n.type !== "SECTION" && n.type !== "COMPONENT_SET");
  const owners = new Set(roots.map(ownerOf));
  const collections = new Set((await figma.variables.getLocalVariableCollectionsAsync()).filter((c) => owners.has(ownerOf(c))).map((c) => c.id));
  const tokens = colorTokens(await figma.variables.getLocalVariablesAsync(), collections);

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
  const offToken = raw.filter((r) => !tokens.has(r.hex));

  return {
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
    },
  };
}

/**
 * `roots` and the variables and styles they could use, without node ids, so two runs of the same input give the same bytes.
 * With `owner`, only that owner's variables and styles.
 */
export async function treeOf(roots: SceneNode[], owner?: string) {
  const mine = owner ? ownedBy(owner) : () => true;
  const collections = new Set((await figma.variables.getLocalVariableCollectionsAsync()).filter(mine).map((c) => c.id));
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
  for (const root of roots) nodes.push({ page: root.parent?.name, ...(await walk(root)) });
  return {
    variables: variables.filter((v) => collections.has(v.variableCollectionId))
      .map((v) => [v.name, v.resolvedType, v.scopes, Object.values(v.valuesByMode).map(value)] as const).sort(([a], [b]) => (a < b ? -1 : 1)),
    textStyles: (await figma.getLocalTextStylesAsync()).filter(mine).map((s) => [s.name, s.fontName, s.fontSize, s.lineHeight, s.letterSpacing, s.textCase]),
    paintStyles: (await figma.getLocalPaintStylesAsync()).filter(mine).map((s) => [s.name, s.paints.map(paint)]),
    effectStyles: (await figma.getLocalEffectStylesAsync()).filter(mine).map((s) => [s.name, s.effects]),
    flows: figma.currentPage.flowStartingPoints.map((f) => f.name),
    nodes,
  };
}

/** Every property the Plugin API exposes on a variable, collection or style, except the layers that use a style. */
function propertiesOf(x: object) {
  const out: Record<string, unknown> = {};
  for (const key in x) if (key !== "consumers") out[key] = Reflect.get(x, key);
  return out;
}

/**
 * Changes when anything a person can edit in `roots` changes, or in `owner`'s variables and styles other than those in `skip`, or in
 * the flows a run started in `roots`. Figma's own REST representation of each root holds every node property except vector paths.
 * A flow a person starts at a screen is their work, which a replace moves to the new screen, so it is not an edit.
 */
export async function fingerprintOf(roots: SceneNode[], owner: string, skip: ReadonlySet<string> = new Set()) {
  const mine = (x: VariableCollection | BaseStyle) => ownedBy(owner)(x) && !skip.has(x.id);
  const nodes = roots.flatMap((r) => [r, ...("findAll" in r ? r.findAll() : [])]);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const page = roots[0]?.parent;
  const collections = (await figma.variables.getLocalVariableCollectionsAsync()).filter(mine);
  const owned = new Set(collections.map((c) => c.id));
  const styles = [...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalPaintStylesAsync()), ...(await figma.getLocalEffectStylesAsync())].filter(mine);
  return hash(JSON.stringify({
    rest: await Promise.all(roots.map((r) => r.exportAsync({ format: "JSON_REST_V1" }))),
    paths: nodes.flatMap((n) => (n.type === "VECTOR" ? [n.vectorNetwork] : [])),
    collections: collections.map(propertiesOf),
    variables: (await figma.variables.getLocalVariablesAsync()).filter((v) => owned.has(v.variableCollectionId)).map(propertiesOf),
    styles: styles.map(propertiesOf),
    flows: page?.type === "PAGE" ? page.flowStartingPoints.filter((f) => byId.has(f.nodeId) && read(byId.get(f.nodeId)!, "flow") === f.name) : [],
  }));
}
