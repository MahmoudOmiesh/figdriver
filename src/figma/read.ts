import { hexOf } from "../core/css";
import type {
  Collection,
  EffectSummary,
  FindMatch,
  FindQuery,
  FindResults,
  InspectInclude,
  InspectOptions,
  Inventory,
  Layer,
  PaintSummary,
  Value,
} from "../core/protocol";
import { round } from "../core/snapshot";

export type { Collection, Value };

const some = <T>(list: T[]) => (list.length ? list : undefined);

const colorOf = (c: RGB | RGBA, opacity = 1) => {
  const a = ("a" in c ? c.a : 1) * opacity;

  return a < 1
    ? hexOf(c) +
        Math.round(a * 255)
          .toString(16)
          .padStart(2, "0")
    : hexOf(c);
};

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

async function paintOf(p: Paint, name: Names): Promise<PaintSummary> {
  const visible = p.visible === false ? false : undefined;

  if (p.type === "SOLID") {
    return {
      color: colorOf(p.color, p.opacity),
      variable: p.boundVariables?.color && (await name.variable(p.boundVariables.color.id)),
      visible,
    };
  }

  return {
    type: p.type,
    visible,
    opacity: p.opacity === 1 ? undefined : p.opacity,
    stops:
      "gradientStops" in p ? p.gradientStops.map((s) => `${colorOf(s.color)} ${round(s.position * 100)}%`) : undefined,
    image: p.type === "IMAGE" ? p.imageHash : undefined,
  };
}

const paintsOf = (ps: readonly Paint[] | PluginAPI["mixed"], name: Names) =>
  ps === figma.mixed
    ? Promise.resolve("MIXED")
    : ps.length
      ? Promise.all(ps.map((p) => paintOf(p, name)))
      : Promise.resolve(undefined);

const effectOf = (e: Effect): EffectSummary => ({
  type: e.type,
  visible: e.visible ? undefined : false,
  color: "color" in e ? colorOf(e.color) : undefined,
  offset: "offset" in e ? [e.offset.x, e.offset.y] : undefined,
  radius: "radius" in e ? e.radius : undefined,
  spread: "spread" in e && e.spread ? e.spread : undefined,
});

const unitOf = (v: LineHeight | LetterSpacing) =>
  "value" in v ? `${round(v.value)}${v.unit === "PIXELS" ? "px" : "%"}` : undefined;

async function boundOf(bound: SceneNodeMixin["boundVariables"] | TextStyle["boundVariables"], name: Names) {
  const out: Record<string, string | undefined> = {};

  for (const [field, alias] of Object.entries(bound ?? {})) {
    if (Array.isArray(alias) || field === "componentProperties") continue;
    // SAFETY: Figma binds a field to one alias or a list of them. componentProperties, the one map of bindings, was skipped above.
    out[field] = await name.variable((alias as VariableAlias).id);
  }

  return Object.keys(out).length ? out : undefined;
}

const pageOf = (n: BaseNode) => {
  while (n.parent && n.type !== "PAGE") n = n.parent;

  return n;
};

export async function inventory(): Promise<Inventory> {
  const name = names();

  for (const page of figma.root.children) await page.loadAsync();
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
        ? colorOf(obj)
        : JSON.stringify(obj);
  };

  const collections: Collection[] = [];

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

    collections.push({ name: c.name, id: c.id, modes: modes.map((m) => m.name), variables: vars });
  }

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
    effects: s.effects.map(effectOf),
  }));

  const components = figma.root
    .findAllWithCriteria({ types: ["COMPONENT_SET", "COMPONENT"] })
    .filter((c) => c.parent?.type !== "COMPONENT_SET")
    .map((c) => {
      const properties = Object.entries(c.componentPropertyDefinitions).map(([key, d]) => [
        key,
        {
          type: d.type,
          default: d.defaultValue,
          options: d.variantOptions,
          preferredValues: d.preferredValues?.length ? d.preferredValues : undefined,
        },
      ]);

      return {
        name: c.name,
        id: c.id,
        page: pageOf(c).name,
        description: c.description || undefined,
        properties: properties.length ? Object.fromEntries(properties) : undefined,
        variants: c.type === "COMPONENT_SET" ? c.children.map((v) => ({ name: v.name, id: v.id })) : undefined,
      };
    });

  return {
    file: figma.root.name,
    pages: figma.root.children.map((p) => ({
      name: p.name,
      id: p.id,
      children: some(p.children.map((n) => ({ name: n.name, id: n.id, type: n.type }))),
      flows: some(p.flowStartingPoints.map((f) => ({ name: f.name, nodeId: f.nodeId }))),
    })),
    collections,
    styles: { text: await Promise.all(text), paint: await Promise.all(paint), effect },
    components,
  };
}

type Section = Exclude<InspectInclude, "all">;

const SECTIONS: Section[] = ["prototype", "handoff", "variables", "text-runs", "grids", "vectors"];

const reactionOf = (r: Reaction) => ({
  trigger: r.trigger?.type ?? "NONE",
  actions: (r.actions ?? []).map((a) => ({
    type: a.type,
    destination: a.type === "URL" ? a.url : "destinationId" in a ? (a.destinationId ?? undefined) : undefined,
    navigation: "navigation" in a ? a.navigation : undefined,
    transition: "transition" in a ? a.transition?.type : undefined,
  })),
});

async function devResourcesOf(n: BaseNode) {
  if (!("getDevResourcesAsync" in n)) return;

  // Editors without Dev Mode resources throw instead of returning none.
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

const runsOf = (n: TextNode, name: Names) =>
  Promise.all(
    n
      .getStyledTextSegments(["fontName", "fontSize", "textStyleId", "fills", "textDecoration", "hyperlink"])
      .map(async (s): Promise<NonNullable<Layer["runs"]>[number]> => ({
        start: s.start,
        end: s.end,
        font: [s.fontName.family, s.fontName.style, s.fontSize],
        style: s.textStyleId ? await name.style(s.textStyleId) : undefined,
        fills: some(await Promise.all(s.fills.map((p) => paintOf(p, name)))),
        decoration: s.textDecoration === "NONE" ? undefined : s.textDecoration,
        link: s.hyperlink?.value,
      })),
  );

function boundsOf(n: DimensionAndPositionMixin) {
  const bounds = { minW: n.minWidth, maxW: n.maxWidth, minH: n.minHeight, maxH: n.maxHeight };
  const set = Object.entries(bounds).filter(([, v]) => v !== null);

  return set.length ? Object.fromEntries(set) : undefined;
}

/** Where a slide sits in its file's grid of slides. */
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

/** FigJam and Slides nodes, always, and the sections `--include` asks for. */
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

/**
 * The page `page` names, by name or id, never switching to it: reading must not move the person's view. Throws when no page or several
 * match, except that with `missing` an absent name gives null, for a run to make that page.
 */
export function resolvePage(page: string, missing?: false): PageNode;
export function resolvePage(page: string, missing: boolean): PageNode | null;
export function resolvePage(page: string, missing = false): PageNode | null {
  const pages = figma.root.children.map((p) => `"${p.name}" (${p.id})`).join(", ");
  const matches = figma.root.children.filter((p) => p.id === page || p.name === page);

  if (matches.length > 1)
    throw new Error(`Several pages are named "${page}". Pass one's id to --page instead: ${pages}`);

  if (!matches.length && (!missing || /^\d+:\d+$/.test(page)))
    throw new Error(`The file has no page "${page}". Its pages: ${pages}`);

  return matches[0] ?? null;
}

export async function layers(
  ids: string[],
  selection: boolean,
  depth: number,
  options: InspectOptions = {},
): Promise<Layer[]> {
  const name = names();
  const include = options.include ?? [];
  const on = new Set(include.includes("all") ? SECTIONS : include.filter((x): x is Section => x !== "all"));
  const roots: BaseNode[] = selection ? [...figma.currentPage.selection] : [];

  for (const id of selection ? [] : ids) {
    const n = await figma.getNodeByIdAsync(id);

    if (!n)
      throw new Error(
        `No node with id ${id} in this file. \`figwright inspect\` lists the pages and components with their ids.`,
      );
    roots.push(n);
  }

  if (!roots.length)
    throw new Error(
      selection ? "Nothing is selected in the open file." : "Name a node with --node <id>, or pass --selection.",
    );

  const describe = async (n: BaseNode): Promise<Layer> => {
    if (n.type === "PAGE") await n.loadAsync();
    const parent = n.parent;

    const placed =
      !!parent &&
      "layoutMode" in parent &&
      parent.layoutMode !== "NONE" &&
      !("layoutPositioning" in n && n.layoutPositioning === "ABSOLUTE");

    const padding = "layoutMode" in n ? [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map(round) : [];
    const main = n.type === "INSTANCE" ? await n.getMainComponentAsync() : undefined;
    const set = main?.parent?.type === "COMPONENT_SET" ? main.parent : null;

    const values =
      n.type === "INSTANCE" ? Object.entries(n.componentProperties).map(([key, p]) => [key, p.value] as const) : [];

    return {
      id: n.id,
      type: n.type,
      name: n.name,
      visible: "visible" in n && !n.visible ? false : undefined,
      size: "width" in n ? [round(n.width), round(n.height)] : undefined,
      at: "x" in n && !placed ? [round(n.x), round(n.y)] : undefined,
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
      fills: !("fills" in n)
        ? undefined
        : "fillStyleId" in n && n.fillStyleId !== figma.mixed && n.fillStyleId
          ? await name.style(n.fillStyleId)
          : await paintsOf(n.fills, name),
      strokes:
        "strokes" in n && n.strokes.length
          ? n.strokeStyleId
            ? await name.style(n.strokeStyleId)
            : await paintsOf(n.strokes, name)
          : undefined,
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
            : n.effects.map(effectOf)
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
      main: main
        ? {
            name: set ? `${set.name}/${main.name}` : main.name,
            id: main.id,
            remote: main.remote || undefined,
          }
        : undefined,
      properties: values.length ? Object.fromEntries(values) : undefined,
      ...(await details(n, on, name)),
    };
  };

  const walk = async (n: BaseNode, level: number): Promise<Layer> => {
    const o = await describe(n);

    if (!("children" in n && n.children.length)) return o;

    return level < depth && (n.type !== "INSTANCE" || level === 0 || options.expandInstances === true)
      ? { ...o, children: await Promise.all(n.children.map((c) => walk(c, level + 1))) }
      : { ...o, childCount: n.children.length };
  };

  return Promise.all(roots.map((r) => walk(r, 0)));
}

/** The names of a node and its ancestors below its page. */
function pathOf(n: BaseNode) {
  const names: string[] = [];

  for (let at: BaseNode | null = n; at && at.type !== "PAGE" && at.type !== "DOCUMENT"; at = at.parent)
    names.unshift(at.name);

  return names.join(" / ");
}

const textOf = (n: BaseNode) =>
  n.type === "TEXT"
    ? n.characters
    : n.type === "STICKY" || n.type === "SHAPE_WITH_TEXT" || n.type === "CONNECTOR"
      ? n.text.characters
      : undefined;

const has = (value: string | undefined, part: string | undefined) =>
  part === undefined || (value !== undefined && value.toLowerCase().includes(part.toLowerCase()));

export const propertyValues = (n: InstanceNode) =>
  Object.fromEntries(Object.entries(n.componentProperties).map(([key, p]) => [key, p.value]));

async function mainName(n: InstanceNode) {
  const main = await n.getMainComponentAsync();
  const set = main?.parent?.type === "COMPONENT_SET" ? main.parent : null;

  return main ? (set ? `${set.name}/${main.name}` : main.name) : undefined;
}

/**
 * Layers matching every filter of `query`, in document order: under `node`, on `page` (or every page for "all"), or else on the current
 * page. Only the first `limit` (50 by default) are described; `total` counts them all.
 */
export async function findNodes(query: FindQuery): Promise<FindResults> {
  const limit = query.limit ?? 50;
  const types = query.type?.split(",").flatMap((t) => (t.trim() ? [t.trim().toUpperCase()] : []));
  const roots: BaseNode[] = [];

  if (query.node !== undefined) {
    const n = await figma.getNodeByIdAsync(query.node);

    if (!n)
      throw new Error(
        `No node with id ${query.node} in this file. \`figwright inspect\` lists the pages and components with their ids.`,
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

    // A loop, not a spread: a page can hold more matches than a call takes arguments.
    if ("findAll" in root) for (const n of root.findAll(matches)) candidates.push(n);
  }

  const found: FindMatch[] = [];
  let total = 0;

  for (const n of candidates) {
    const main = n.type === "INSTANCE" ? await mainName(n) : undefined;

    if (query.component !== undefined && !has(main, query.component)) continue;
    total++;

    if (found.length >= limit) continue;
    const text = textOf(n);

    found.push({
      id: n.id,
      type: n.type,
      name: n.name,
      page: pageOf(n).name,
      path: pathOf(n),
      size: "width" in n ? [round(n.width), round(n.height)] : undefined,
      text: text === undefined ? undefined : text.length > 200 ? `${text.slice(0, 200)}…` : text,
      main,
      properties: n.type === "INSTANCE" ? propertyValues(n) : undefined,
    });
  }

  return { matches: found, total, truncated: total > found.length };
}
