import { cssCropTransform, cssGradientAngle, hexAlphaOf } from "../core/css";
import {
  compactInspect,
  diffInstanceDescendants,
  layerToDescendants,
  stringPropertyValues,
  type InstanceDescendant,
} from "../core/inspect";
import type {
  Collection,
  ColorProfile,
  CompactOptions,
  ComponentPropertyDef,
  EffectSummary,
  FindMatch,
  FindQuery,
  FindResults,
  InspectInclude,
  InspectOptions,
  Inventory,
  Layer,
  NodeTarget,
  PageSummary,
  PaintSummary,
  TargetedCompact,
  TargetedLayers,
  TextOverride,
  Value,
} from "../core/protocol";
import { round } from "../core/snapshot";
import { reactionOf } from "./prototype";
import { componentFullName, instanceProperties, nodePathOf, singleBoundVariables } from "./owned";

const some = <T>(list: T[]) => (list.length ? list : undefined);

export function documentColorProfile(): ColorProfile | undefined {
  try {
    return figma.root.documentColorProfile === "DISPLAY_P3" ? "DISPLAY_P3" : undefined;
  } catch {
    return undefined;
  }
}

export function hasImageFilters(filters?: ImageFilters): boolean {
  if (!filters) return false;

  return Boolean(
    filters.exposure ||
    filters.contrast ||
    filters.saturation ||
    filters.temperature ||
    filters.tint ||
    filters.highlights ||
    filters.shadows,
  );
}

function paintIsDrawn(p: Paint): boolean {
  if (p.visible === false || (p.opacity ?? 1) <= 0) return false;

  if ("gradientStops" in p) return p.gradientStops.some((s) => s.color.a > 0);

  return true;
}

function names() {
  const cached = <T>(load: (id: string) => Promise<T>) => {
    const cache = new Map<string, Promise<T>>();

    return (id: string) => cache.get(id) ?? cache.set(id, load(id)).get(id)!;
  };

  return {
    variable: cached((id) => figma.variables.getVariableByIdAsync(id).then((x) => x?.name)),
    style: cached((id) => figma.getStyleByIdAsync(id).then((x) => x?.name)),
    collection: cached((id) => figma.variables.getVariableCollectionByIdAsync(id)),
  };
}

type Names = ReturnType<typeof names>;

async function paintOf(p: Paint, name: Names, ownerSize?: readonly [number, number]): Promise<PaintSummary> {
  const visible = p.visible === false ? false : undefined;

  if (p.type === "SOLID") {
    return {
      color: hexAlphaOf(p.color, p.opacity),
      variable: p.boundVariables?.color && (await name.variable(p.boundVariables.color.id)),
      visible,
    };
  }

  const angle =
    p.type === "GRADIENT_LINEAR" && ownerSize
      ? cssGradientAngle(p.gradientTransform, ownerSize[0], ownerSize[1])
      : undefined;

  const scaleMode = p.type === "IMAGE" || p.type === "VIDEO" ? p.scaleMode : undefined;

  const crop =
    p.type === "IMAGE" && p.scaleMode === "CROP" && p.imageTransform
      ? cssCropTransform(p.imageTransform, ownerSize)
      : undefined;

  return {
    type: p.type,
    visible,
    opacity: p.opacity === 1 ? undefined : p.opacity,
    stops:
      "gradientStops" in p
        ? p.gradientStops.map((s) => `${hexAlphaOf(s.color)} ${round(s.position * 100)}%`)
        : undefined,
    angle,
    image: p.type === "IMAGE" ? p.imageHash : undefined,
    video: p.type === "VIDEO" ? p.videoHash : undefined,
    scaleMode,
    crop,
    filtersApplied: p.type === "IMAGE" && hasImageFilters(p.filters) ? true : undefined,
  };
}

const paintsOf = (ps: readonly Paint[] | PluginAPI["mixed"], name: Names, ownerSize?: readonly [number, number]) =>
  ps === figma.mixed
    ? Promise.resolve("MIXED")
    : ps.length
      ? Promise.all(ps.map((p) => paintOf(p, name, ownerSize)))
      : Promise.resolve(undefined);

function fillsOf(n: BaseNode, name: Names, ownerSize?: readonly [number, number]) {
  if (!("fills" in n)) return Promise.resolve(undefined);

  return "fillStyleId" in n && n.fillStyleId !== figma.mixed && n.fillStyleId
    ? name.style(n.fillStyleId)
    : paintsOf(n.fills, name, ownerSize);
}

function strokesOf(n: BaseNode, name: Names, ownerSize?: readonly [number, number]) {
  if (!("strokes" in n && n.strokes.length)) return Promise.resolve(undefined);

  return n.strokeStyleId ? name.style(n.strokeStyleId) : paintsOf(n.strokes, name, ownerSize);
}

function effectOf(e: Effect, hasDrawnFill?: boolean): EffectSummary {
  const progressive =
    (e.type === "LAYER_BLUR" || e.type === "BACKGROUND_BLUR") && "blurType" in e && e.blurType === "PROGRESSIVE"
      ? e
      : undefined;

  return {
    type: e.type,
    visible: e.visible ? undefined : false,
    color: "color" in e ? hexAlphaOf(e.color) : undefined,
    offset: "offset" in e ? [e.offset.x, e.offset.y] : undefined,
    radius: "radius" in e ? e.radius : undefined,
    spread: "spread" in e && e.spread ? e.spread : undefined,
    blendMode: "blendMode" in e && e.blendMode !== "NORMAL" ? e.blendMode : undefined,
    showBehind: e.type === "DROP_SHADOW" && e.showShadowBehindNode ? true : undefined,
    blurType: progressive ? "PROGRESSIVE" : undefined,
    startRadius: progressive ? progressive.startRadius : undefined,
    startOffset: progressive ? [round(progressive.startOffset.x), round(progressive.startOffset.y)] : undefined,
    endOffset: progressive ? [round(progressive.endOffset.x), round(progressive.endOffset.y)] : undefined,
    drawn: e.type === "BACKGROUND_BLUR" && e.visible && hasDrawnFill === false ? false : undefined,
  };
}

function propertyDefsOf(node: ComponentNode | ComponentSetNode): Record<string, ComponentPropertyDef> | undefined {
  const owner = node.type === "COMPONENT" && node.parent?.type === "COMPONENT_SET" ? node.parent : node;

  try {
    const entries = Object.entries(owner.componentPropertyDefinitions).map(([key, d]) => [
      key,
      {
        type: d.type,
        default: d.defaultValue,
        options: d.variantOptions,
        preferredValues: d.preferredValues?.length ? d.preferredValues : undefined,
      } satisfies ComponentPropertyDef,
    ]);

    return entries.length ? Object.fromEntries(entries) : undefined;
  } catch {
    return undefined;
  }
}

function componentDocsOf(node: ComponentNode | ComponentSetNode) {
  const owner = node.type === "COMPONENT" && node.parent?.type === "COMPONENT_SET" ? node.parent : node;
  const description = node.description || owner.description || undefined;

  const rawMd =
    ("descriptionMarkdown" in node && node.descriptionMarkdown) ||
    ("descriptionMarkdown" in owner && owner.descriptionMarkdown) ||
    "";

  const descriptionMarkdown = rawMd && rawMd !== description ? rawMd : undefined;
  const links = node.documentationLinks.length ? node.documentationLinks : owner.documentationLinks;

  return {
    description,
    descriptionMarkdown,
    documentationLinks: links.length ? links.map((l) => l.uri) : undefined,
    propertyDefinitions: propertyDefsOf(node),
  };
}

const unitOf = (v: LineHeight | LetterSpacing) =>
  "value" in v ? `${round(v.value)}${v.unit === "PIXELS" ? "px" : "%"}` : undefined;

async function boundOf(bound: SceneNodeMixin["boundVariables"] | TextStyle["boundVariables"], name: Names) {
  const out: Record<string, string | undefined> = {};

  for (const [field, alias] of singleBoundVariables(bound)) out[field] = await name.variable(alias.id);

  return Object.keys(out).length ? out : undefined;
}

export const pageOf = (n: BaseNode) => {
  while (n.parent && n.type !== "PAGE") n = n.parent;

  return n;
};

async function collectionsWith(name: Names): Promise<Collection[]> {
  const variables = new Map((await figma.variables.getLocalVariablesAsync()).map((v) => [v.id, v]));

  const value = async (v: VariableValue): Promise<Value> => {
    if (Object(v) !== v) {
      // SAFETY: primitive VariableValue values are string, number, or boolean.
      return v as string | number | boolean;
    }

    // SAFETY: non-primitive VariableValue values are VariableAlias, RGB, or RGBA objects.
    const obj = v as VariableAlias | RGB | RGBA;

    return "id" in obj
      ? { alias: (await name.variable(obj.id)) ?? obj.id, id: obj.id }
      : "r" in obj
        ? hexAlphaOf(obj)
        : JSON.stringify(obj);
  };

  const out: Collection[] = [];

  for (const c of await figma.variables.getLocalVariableCollectionsAsync()) {
    const modes = [...c.modes].sort(
      (a, b) => Number(b.modeId === c.defaultModeId) - Number(a.modeId === c.defaultModeId),
    );

    const vars: Collection["variables"] = [];

    for (const id of c.variableIds) {
      const v = variables.get(id);

      if (!v) continue;
      const values: Record<string, Value> = {};

      for (const m of modes) values[m.name] = await value(v.valuesByMode[m.modeId]);
      const codeSyntax = Object.entries(v.codeSyntax).filter(([, syntax]) => syntax);

      vars.push({
        name: v.name,
        id: v.id,
        type: v.resolvedType,
        values,
        scopes: v.scopes.includes("ALL_SCOPES") ? undefined : v.scopes,
        codeSyntax: codeSyntax.length ? Object.fromEntries(codeSyntax) : undefined,
      });
    }

    out.push({ name: c.name, id: c.id, modes: modes.map((m) => m.name), variables: vars });
  }

  return out;
}

export function collections(): Promise<Collection[]> {
  return collectionsWith(names());
}

export async function inventory(): Promise<Inventory> {
  const name = names();

  for (const page of figma.root.children) await page.loadAsync();
  const localCollections = await collectionsWith(name);

  const text = (await figma.getLocalTextStylesAsync()).map(async (s) => ({
    name: s.name,
    id: s.id,
    family: s.fontName.family,
    style: s.fontName.style,
    size: s.fontSize,
    lineHeight: unitOf(s.lineHeight),
    letterSpacing: s.letterSpacing.value ? unitOf(s.letterSpacing) : undefined,
    paragraphSpacing: s.paragraphSpacing || undefined,
    textCase: s.textCase === "ORIGINAL" ? undefined : s.textCase,
    textDecoration: s.textDecoration === "NONE" ? undefined : s.textDecoration,
    variables: await boundOf(s.boundVariables, name),
  }));

  const paint = (await figma.getLocalPaintStylesAsync()).map(async (s) => ({
    name: s.name,
    id: s.id,
    paints: await paintsOf(s.paints, name),
  }));

  const effect = (await figma.getLocalEffectStylesAsync()).map((s) => ({
    name: s.name,
    id: s.id,
    effects: s.effects.map((e) => effectOf(e)),
  }));

  const components = figma.root.findAllWithCriteria({ types: ["COMPONENT_SET", "COMPONENT"] }).flatMap((c) => {
    if (c.parent?.type === "COMPONENT_SET") return [];
    const docs = componentDocsOf(c);

    return [
      {
        name: c.name,
        id: c.id,
        page: pageOf(c).name,
        description: docs.description,
        documentationLinks: docs.documentationLinks,
        properties: docs.propertyDefinitions,
        variants: c.type === "COMPONENT_SET" ? c.children.map((v) => ({ name: v.name, id: v.id })) : undefined,
      },
    ];
  });

  return {
    file: figma.root.name,
    colorProfile: documentColorProfile(),
    pages: figma.root.children.map((p) => ({
      name: p.name,
      id: p.id,
      children: some(p.children.map((n) => ({ name: n.name, id: n.id, type: n.type }))),
      flows: some(p.flowStartingPoints.map((f) => ({ name: f.name, nodeId: f.nodeId }))),
    })),
    collections: localCollections,
    styles: { text: await Promise.all(text), paint: await Promise.all(paint), effect },
    components,
  };
}

type Section = Exclude<InspectInclude, "all">;

const SECTIONS: Section[] = ["prototype", "handoff", "variables", "text-runs", "grids", "vectors"];

async function devResourcesOf(n: BaseNode) {
  if (!("getDevResourcesAsync" in n)) return;

  try {
    return some((await n.getDevResourcesAsync()).map((r) => ({ name: r.name, url: r.url })));
  } catch {
    return undefined;
  }
}

async function modesOf(explicit: Record<string, string>, name: Names) {
  const out: Record<string, string> = {};

  for (const [collectionId, modeId] of Object.entries(explicit)) {
    const c = await name.collection(collectionId);
    out[c?.name ?? collectionId] = c?.modes.find((m) => m.modeId === modeId)?.name ?? modeId;
  }

  return Object.keys(out).length ? out : undefined;
}

const runsOf = (n: TextNode, name: Names) => {
  const ownerSize: readonly [number, number] = [n.width, n.height];

  return Promise.all(
    n
      .getStyledTextSegments(["fontName", "fontSize", "textStyleId", "fills", "textDecoration", "hyperlink"])
      .map(async (s): Promise<NonNullable<Layer["runs"]>[number]> => ({
        start: s.start,
        end: s.end,
        font: [s.fontName.family, s.fontName.style, s.fontSize],
        style: s.textStyleId ? await name.style(s.textStyleId) : undefined,
        fills: some(await Promise.all(s.fills.map((p) => paintOf(p, name, ownerSize)))),
        decoration: s.textDecoration === "NONE" ? undefined : s.textDecoration,
        link: s.hyperlink?.value,
      })),
  );
};

function boundsOf(n: DimensionAndPositionMixin) {
  const bounds = { minW: n.minWidth, maxW: n.maxWidth, minH: n.minHeight, maxH: n.maxHeight };
  const set = Object.entries(bounds).filter(([, v]) => v !== null);

  return set.length ? Object.fromEntries(set) : undefined;
}

function slideOf(n: BaseNode) {
  const row = n.parent?.type === "SLIDE_ROW" ? n.parent : null;
  const grid = row?.parent?.type === "SLIDE_GRID" ? row.parent : null;

  return {
    skipped: (n.type === "SLIDE" && n.isSkippedSlide) || undefined,
    row: grid && row ? grid.children.indexOf(row) : undefined,
    col: row && n.type === "SLIDE" ? row.children.indexOf(n) : undefined,
  };
}

const endpointOf = (e: ConnectorEndpoint) => ("endpointNodeId" in e ? e.endpointNodeId : undefined);

async function details(n: BaseNode, on: Set<Section>, name: Names): Promise<Partial<Layer>> {
  const prototype = on.has("prototype");
  const handoff = on.has("handoff");
  const grids = on.has("grids");

  return {
    reactions: prototype && "reactions" in n ? some(n.reactions.map(reactionOf)) : undefined,
    overflow: prototype && "overflowDirection" in n && n.overflowDirection !== "NONE" ? n.overflowDirection : undefined,
    devStatus:
      handoff && "devStatus" in n && n.devStatus
        ? { type: n.devStatus.type, description: n.devStatus.description || undefined }
        : undefined,
    annotations:
      handoff && "annotations" in n
        ? some(
            n.annotations.map((a) => ({
              label: a.label ?? a.labelMarkdown,
              properties: a.properties?.map((p) => p.type),
            })),
          )
        : undefined,
    devResources: handoff ? await devResourcesOf(n) : undefined,
    explicitModes:
      on.has("variables") && "explicitVariableModes" in n ? await modesOf(n.explicitVariableModes, name) : undefined,
    runs: on.has("text-runs") && n.type === "TEXT" ? await runsOf(n, name) : undefined,
    layoutGrids: grids && "layoutGrids" in n ? some([...n.layoutGrids]) : undefined,
    constraints: grids && "constraints" in n ? { ...n.constraints } : undefined,
    clipsContent: grids && "clipsContent" in n ? n.clipsContent : undefined,
    blendMode:
      grids && "blendMode" in n && n.blendMode !== "PASS_THROUGH" && n.blendMode !== "NORMAL" ? n.blendMode : undefined,
    rotation: grids && "rotation" in n && n.rotation ? round(n.rotation) : undefined,
    bounds: grids && "minWidth" in n ? boundsOf(n) : undefined,
    dashPattern: grids && "dashPattern" in n ? some([...n.dashPattern]) : undefined,
    strokeAlign: grids && "strokeAlign" in n && "strokes" in n && n.strokes.length ? n.strokeAlign : undefined,
    vectorPaths: on.has("vectors") && "vectorPaths" in n ? some(n.vectorPaths.map((p) => p.data)) : undefined,
    sticky:
      n.type === "STICKY"
        ? { text: n.text.characters, authorVisible: n.authorVisible, authorName: n.authorName || undefined }
        : undefined,
    connector:
      n.type === "CONNECTOR"
        ? {
            text: n.text.characters || undefined,
            start: endpointOf(n.connectorStart),
            end: endpointOf(n.connectorEnd),
          }
        : undefined,
    diagram: n.type === "SHAPE_WITH_TEXT" ? { kind: n.shapeType, text: n.text.characters } : undefined,
    table:
      n.type === "TABLE"
        ? {
            rows: n.numRows,
            cols: n.numColumns,
            cells: Array.from({ length: n.numRows }, (_, r) =>
              Array.from({ length: n.numColumns }, (_, c) => n.cellAt(r, c).text.characters),
            ),
          }
        : undefined,
    slide: n.type === "SLIDE" || n.type === "SLIDE_ROW" ? slideOf(n) : undefined,
  };
}

export function resolvePage(page: string, missing?: false): PageNode;
export function resolvePage(page: string, missing: boolean): PageNode | null;
export function resolvePage(page: string, missing = false): PageNode | null {
  const pages = figma.root.children.map((p) => `"${p.name}" (${p.id})`).join(", ");
  const matches = figma.root.children.filter((p) => p.id === page || p.name === page);

  if (matches.length > 1)
    throw new Error(`Several pages are named "${page}". Pass one's id to --page instead: ${pages}`);

  if (!matches.length && (!missing || /^\d+:\d+$/.test(page)))
    throw new Error(
      `The file has no page "${page}". Its pages: ${pages}. For a screen, try figdriver find --type FRAME --name ${JSON.stringify(page)} --all-pages.`,
    );

  return matches[0] ?? null;
}

function screensOf(page: PageNode): SceneNode[] {
  if (figma.editorType === "slides" && "getSlideGrid" in figma) return figma.getSlideGrid().flat();

  return page.children.flatMap((child): SceneNode[] => {
    if (child.type === "FRAME" || child.type === "SLIDE") return [child];

    if (child.type !== "SECTION") return [];
    const frames = child.children.filter((n) => n.type === "FRAME");

    return frames.length || figma.editorType !== "figjam" ? frames : [child];
  });
}

export async function resolveTarget(
  target: NodeTarget,
  mode: "nodes" | "screens" = "nodes",
): Promise<{ page?: PageSummary; roots: BaseNode[] }> {
  if (target.kind === "page") {
    const page = resolvePage(target.page);
    await page.loadAsync();

    return {
      page: { name: page.name, id: page.id },
      roots: mode === "screens" ? screensOf(page) : [page],
    };
  }

  if (target.kind === "selection") {
    const roots = [...figma.currentPage.selection];

    if (!roots.length) throw new Error("Nothing is selected in the open file.");

    return { roots };
  }

  const roots: BaseNode[] = [];

  for (const id of target.ids) {
    const n = await figma.getNodeByIdAsync(id);

    if (!n)
      throw new Error(
        `No node with id ${id} in this file. \`figdriver inspect\` lists the pages and components with their ids.`,
      );
    roots.push(n);
  }

  if (!roots.length) throw new Error("Name a node with --node <id>, or pass --selection.");

  return { roots };
}

function collapsedTextOverrides(
  instance: InstanceNode,
  properties?: Record<string, string | boolean>,
): TextOverride[] | undefined {
  const propValues = stringPropertyValues(properties);
  const out: TextOverride[] = [];

  const visit = (parent: ChildrenMixin) => {
    for (const child of parent.children) {
      if ("visible" in child && !child.visible) continue;

      if (child.type === "TEXT") {
        if (child.characters && !propValues.has(child.characters))
          out.push({ name: child.name, text: child.characters });
        continue;
      }

      if ("children" in child) visit(child);
    }
  };

  visit(instance);

  return out.length ? out : undefined;
}

async function collectInstanceDescendants(
  instance: InstanceNode,
  name: Names,
  maxDepth: number,
): Promise<InstanceDescendant[]> {
  const out: InstanceDescendant[] = [];

  const visit = async (parent: ChildrenMixin, prefix: string, remaining: number) => {
    if (remaining <= 0) return;
    const seen = new Map<string, number>();

    for (const child of parent.children) {
      const count = (seen.get(child.name) ?? 0) + 1;
      seen.set(child.name, count);
      const segment = count > 1 ? `${child.name}#${count}` : child.name;
      const path = prefix ? `${prefix} / ${segment}` : segment;

      const ownerSize: readonly [number, number] | undefined =
        "width" in child ? [child.width, child.height] : undefined;

      out.push({
        path,
        name: child.name,
        visible: "visible" in child && !child.visible ? false : undefined,
        opacity: "opacity" in child && child.opacity < 1 ? round(child.opacity) : undefined,
        fills: await fillsOf(child, name, ownerSize),
        strokes: await strokesOf(child, name, ownerSize),
        text: child.type === "TEXT" ? child.characters : undefined,
      });

      if ("children" in child && remaining > 1) await visit(child, path, remaining - 1);
    }
  };

  await visit(instance, "", maxDepth);

  return out;
}

async function walkLayers(
  target: NodeTarget,
  depth: number,
  options: InspectOptions,
  compact: boolean,
): Promise<TargetedLayers> {
  const name = names();
  const include = options.include ?? [];
  const on = new Set(include.includes("all") ? SECTIONS : include.filter((x): x is Section => x !== "all"));
  const { page, roots } = await resolveTarget(target);
  const colorProfile = compact ? undefined : documentColorProfile();
  const expandedBaselines = new Map<string, InstanceDescendant[]>();
  const dedupedDescendants = new Map<string, InstanceDescendant[]>();

  const describe = async (n: BaseNode, level: number): Promise<Layer> => {
    if (n.type === "PAGE") await n.loadAsync();
    const parent = n.parent;

    const placed =
      !!parent &&
      "layoutMode" in parent &&
      parent.layoutMode !== "NONE" &&
      !("layoutPositioning" in n && n.layoutPositioning === "ABSOLUTE");

    const ownerSize: readonly [number, number] | undefined = "width" in n ? [n.width, n.height] : undefined;
    const padding = "layoutMode" in n ? [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map(round) : [];
    const main = n.type === "INSTANCE" ? await n.getMainComponentAsync() : undefined;
    const properties = n.type === "INSTANCE" ? instanceProperties(n) : undefined;
    const componentMeta = n.type === "COMPONENT" || n.type === "COMPONENT_SET" ? componentDocsOf(n) : undefined;
    const mainMeta = main && level === 0 ? componentDocsOf(main) : undefined;
    const hasDrawnFill = "fills" in n && n.fills !== figma.mixed ? n.fills.some(paintIsDrawn) : undefined;

    return {
      id: n.id,
      type: n.type,
      name: n.name,
      colorProfile: level === 0 ? colorProfile : undefined,
      visible: "visible" in n && !n.visible ? false : undefined,
      size: ownerSize ? [round(ownerSize[0]), round(ownerSize[1])] : undefined,
      at: "x" in n && (!placed || options.snapshot) ? [round(n.x), round(n.y)] : undefined,
      parentId: options.snapshot && level === 0 ? parent?.id : undefined,
      autoRename: options.autoRename && n.type === "TEXT" && n.autoRename ? true : undefined,
      locked: options.snapshot && "locked" in n && n.locked ? true : undefined,
      positioning: options.snapshot && "layoutPositioning" in n ? n.layoutPositioning : undefined,
      sizing:
        placed &&
        "layoutSizingHorizontal" in n &&
        (n.layoutSizingHorizontal !== "FIXED" || n.layoutSizingVertical !== "FIXED")
          ? [n.layoutSizingHorizontal, n.layoutSizingVertical]
          : undefined,
      layout:
        "layoutMode" in n && n.layoutMode !== "NONE"
          ? {
              mode: n.layoutMode,
              gap:
                n.layoutMode === "GRID"
                  ? [round(n.gridRowGap), round(n.gridColumnGap)]
                  : round(n.itemSpacing) || undefined,
              grid: n.layoutMode === "GRID" ? [n.gridRowCount, n.gridColumnCount] : undefined,
              padding: padding.some(Boolean) ? padding : undefined,
              align:
                n.primaryAxisAlignItems === "MIN" && n.counterAxisAlignItems === "MIN"
                  ? undefined
                  : [n.primaryAxisAlignItems, n.counterAxisAlignItems],
              wrap: n.layoutWrap === "WRAP" || undefined,
            }
          : undefined,
      fills: await fillsOf(n, name, ownerSize),
      strokes: await strokesOf(n, name, ownerSize),
      strokeWeight: !("strokes" in n && n.strokes.length)
        ? undefined
        : n.strokeWeight !== figma.mixed
          ? n.strokeWeight
          : "strokeTopWeight" in n
            ? [n.strokeTopWeight, n.strokeRightWeight, n.strokeBottomWeight, n.strokeLeftWeight]
            : "MIXED",
      radius: !("cornerRadius" in n)
        ? undefined
        : n.cornerRadius !== figma.mixed
          ? n.cornerRadius || undefined
          : !("topLeftRadius" in n)
            ? "MIXED"
            : [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius],
      opacity: "opacity" in n && n.opacity < 1 ? round(n.opacity) : undefined,
      effects:
        "effects" in n && n.effects.length
          ? n.effectStyleId
            ? await name.style(n.effectStyleId)
            : n.effects.map((e) => effectOf(e, hasDrawnFill))
          : undefined,
      variables: "boundVariables" in n ? await boundOf(n.boundVariables, name) : undefined,
      references:
        "componentPropertyReferences" in n &&
        n.componentPropertyReferences &&
        Object.keys(n.componentPropertyReferences).length
          ? n.componentPropertyReferences
          : undefined,
      text: n.type === "TEXT" ? n.characters : undefined,
      textStyle:
        n.type !== "TEXT"
          ? undefined
          : n.textStyleId === figma.mixed
            ? await Promise.all(
                n
                  .getStyledTextSegments(["textStyleId"])
                  .map(async (s) => [s.start, s.end, s.textStyleId ? await name.style(s.textStyleId) : null] as const),
              )
            : n.textStyleId
              ? await name.style(n.textStyleId)
              : undefined,
      font:
        n.type === "TEXT" && !n.textStyleId && n.fontName !== figma.mixed
          ? [n.fontName.family, n.fontName.style, n.fontSize === figma.mixed ? "MIXED" : n.fontSize]
          : undefined,
      description: componentMeta?.description,
      descriptionMarkdown: componentMeta?.descriptionMarkdown,
      documentationLinks: componentMeta?.documentationLinks,
      propertyDefinitions: componentMeta?.propertyDefinitions,
      main: main
        ? {
            name: componentFullName(main),
            id: main.id,
            remote: main.remote || undefined,
            description: mainMeta?.description,
            descriptionMarkdown: mainMeta?.descriptionMarkdown,
            documentationLinks: mainMeta?.documentationLinks,
            propertyDefinitions: mainMeta?.propertyDefinitions,
          }
        : undefined,
      properties,
      ...(await details(n, on, name)),
    };
  };

  const walk = async (n: BaseNode, level: number): Promise<Layer> => {
    const o = await describe(n, level);

    if (!("children" in n && n.children.length)) return o;

    if (compact && n.type === "INSTANCE" && o.main && level < depth) {
      const baseline = expandedBaselines.get(o.main.id);

      if (baseline) {
        const candidate = await collectInstanceDescendants(n, name, depth - level);
        dedupedDescendants.set(n.id, candidate);
        const { textOverrides, styleDiffs } = diffInstanceDescendants(baseline, candidate, o.properties);

        return {
          ...o,
          deduped: true,
          textOverrides,
          styleDiffs,
          childCount: n.children.length,
        };
      }

      const children: Layer[] = [];

      for (const child of n.children) children.push(await walk(child, level + 1));
      expandedBaselines.set(o.main.id, layerToDescendants(children, dedupedDescendants));

      return { ...o, children };
    }

    const descend = level < depth && (n.type !== "INSTANCE" || level === 0 || options.expandInstances === true);

    if (descend) {
      if (compact) {
        const children: Layer[] = [];

        for (const child of n.children) children.push(await walk(child, level + 1));

        return { ...o, children };
      }

      return { ...o, children: await Promise.all(n.children.map((c) => walk(c, level + 1))) };
    }

    const collapsed: Layer = { ...o, childCount: n.children.length };

    if (n.type === "INSTANCE") collapsed.textOverrides = collapsedTextOverrides(n, o.properties);

    if (n.type === "COMPONENT_SET") collapsed.variants = n.children.map((v) => ({ name: v.name, id: v.id }));

    return collapsed;
  };

  if (compact) {
    const out: Layer[] = [];

    for (const root of roots) out.push(await walk(root, 0));

    return { page, layers: out };
  }

  const layers = await Promise.all(roots.map((r) => walk(r, 0)));

  if (!options.snapshot || page) return { page, layers };
  const owner = pageOf(roots[0]);

  if (owner.type !== "PAGE") throw new Error("Snapshot a page or a layer on a page.");

  return { page: { name: owner.name, id: owner.id }, layers };
}

export function layers(target: NodeTarget, depth: number, options: InspectOptions = {}): Promise<TargetedLayers> {
  return walkLayers(target, depth, options, false);
}

export async function compactLayers(
  target: NodeTarget,
  depth: number,
  options: CompactOptions = {},
): Promise<TargetedCompact> {
  const { page, layers: raw } = await walkLayers(target, depth, options, true);

  return {
    page,
    compact: compactInspect(raw, {
      colorProfile: documentColorProfile(),
      offset: options.offset,
      budgetBytes: options.budgetBytes,
    }),
  };
}

const textOf = (n: BaseNode) =>
  n.type === "TEXT"
    ? n.characters
    : n.type === "STICKY" || n.type === "SHAPE_WITH_TEXT" || n.type === "CONNECTOR"
      ? n.text.characters
      : undefined;

const has = (value: string | undefined, part: string | undefined) =>
  part === undefined || (value !== undefined && value.toLowerCase().includes(part.toLowerCase()));

function owningPropOf(n: BaseNode): { key: string; instance: string } | undefined {
  if (!("componentPropertyReferences" in n) || !n.componentPropertyReferences) return undefined;
  const key = n.componentPropertyReferences.characters ?? n.componentPropertyReferences.visible;

  if (!key) return undefined;

  for (let at: BaseNode | null = n.parent; at && at.type !== "PAGE" && at.type !== "DOCUMENT"; at = at.parent) {
    if (at.type === "INSTANCE" && key in (instanceProperties(at) ?? {})) return { key, instance: at.id };
  }

  return undefined;
}

export async function findNodes(query: FindQuery): Promise<FindResults> {
  const limit = query.limit ?? 50;
  const types = query.type?.split(",").flatMap((t) => (t.trim() ? [t.trim().toUpperCase()] : []));
  const roots: BaseNode[] = [];

  if (query.node !== undefined) {
    const n = await figma.getNodeByIdAsync(query.node);

    if (!n)
      throw new Error(
        `No node with id ${query.node} in this file. \`figdriver inspect\` lists the pages and components with their ids.`,
      );
    roots.push(n);
  } else if (query.page === "all") roots.push(...figma.root.children);
  else roots.push(query.page === undefined ? figma.currentPage : resolvePage(query.page));

  const matches = (n: BaseNode) =>
    (!types || types.includes(n.type)) &&
    has(n.name, query.name) &&
    (query.text === undefined || has(textOf(n), query.text)) &&
    (query.component === undefined || n.type === "INSTANCE");

  const candidates: BaseNode[] = [];

  for (const root of roots) {
    if (root.type === "PAGE") await root.loadAsync();
    else if (matches(root)) candidates.push(root);

    if ("findAll" in root) for (const n of root.findAll(matches)) candidates.push(n);
  }

  const found: FindMatch[] = [];
  let total = 0;

  for (const n of candidates) {
    const component = n.type === "INSTANCE" ? await n.getMainComponentAsync() : null;
    const main = component ? componentFullName(component) : undefined;

    if (query.component !== undefined && !has(main, query.component)) continue;
    total++;

    if (found.length >= limit) continue;
    const text = textOf(n);

    found.push({
      id: n.id,
      type: n.type,
      name: n.name,
      page: pageOf(n).name,
      path: nodePathOf(n),
      size: "width" in n ? [round(n.width), round(n.height)] : undefined,
      text: text === undefined ? undefined : text.length > 200 ? `${text.slice(0, 200)}…` : text,
      main,
      properties: n.type === "INSTANCE" ? instanceProperties(n) : undefined,
      prop: n.type === "INSTANCE" ? undefined : owningPropOf(n),
    });
  }

  return { matches: found, total, truncated: total > found.length };
}
