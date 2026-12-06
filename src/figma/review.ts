import { hexOf } from "../core/css";
import { fnv1a } from "../core/naming";
import type { Audit, AuditRules } from "../core/protocol";
import { round as round2 } from "../core/snapshot";
import { componentFullName, hasAncestor, localStyles, ownedBy, ownerOf, read, write } from "./owned";

// Unlike `instanceof Object`, this holds for an object from any realm.
const isObject = <T>(v: T): v is Extract<T, object> => Object(v) === v;

export function variableColors(
  variables: Pick<Variable, "id" | "variableCollectionId" | "resolvedType" | "valuesByMode">[],
  collections: ReadonlySet<string>,
) {
  const byId = new Map(variables.map((v) => [v.id, v]));
  const tokens = new Set<string>();

  for (const v of variables) {
    if (v.resolvedType !== "COLOR" || !collections.has(v.variableCollectionId)) continue;
    let value: VariableValue | undefined = Object.values(v.valuesByMode)[0];
    const seen = new Set<string>([v.id]);

    while (isObject(value) && "id" in value) {
      if (seen.has(value.id)) {
        value = undefined;
        break;
      }

      seen.add(value.id);
      value = Object.values(byId.get(value.id)?.valuesByMode ?? {})[0];
    }

    if (isObject(value) && "r" in value) tokens.add(hexOf(value));
  }

  return tokens;
}

const ARTWORK = new Set(["VECTOR", "BOOLEAN_OPERATION", "ELLIPSE", "RECTANGLE", "LINE", "POLYGON", "STAR", "GROUP"]);

export const insideInstance = (n: BaseNode) => hasAncestor(n, (p) => p.type === "INSTANCE", false);

const pathOf = (n: BaseNode) => {
  const parts: string[] = [];

  for (let p: BaseNode | null = n; p && p.type !== "PAGE"; p = p.parent) parts.unshift(p.name);

  return parts.join(" › ");
};

type Laid = FrameNode | ComponentNode | InstanceNode;

const isLaid = (n: SceneNode): n is Laid => n.type === "FRAME" || n.type === "COMPONENT" || n.type === "INSTANCE";

/** Flow children of an auto layout stack that cover a neighbor by more than 2px along the stack. Wrapped lines do not overlap. */
function overlapping(f: Laid) {
  if (f.layoutMode !== "HORIZONTAL" && f.layoutMode !== "VERTICAL") return [];
  const flow = f.children.filter((c) => c.visible && !("layoutPositioning" in c && c.layoutPositioning === "ABSOLUTE"));

  const [at, size, crossAt, crossSize] =
    f.layoutMode === "HORIZONTAL" ? (["x", "width", "y", "height"] as const) : (["y", "height", "x", "width"] as const);

  return flow.slice(1).flatMap((c, i) => {
    const p = flow[i];
    const along = Math.min(p[at] + p[size], c[at] + c[size]) - Math.max(p[at], c[at]);
    const across = Math.min(p[crossAt] + p[crossSize], c[crossAt] + c[crossSize]) - Math.max(p[crossAt], c[crossAt]);

    return along > 2 && across > 0 ? [c] : [];
  });
}

export async function auditOf(roots: SceneNode[], rules: AuditRules = "run"): Promise<Audit> {
  // Section backgrounds and the variant-set outline are page chrome, not design paints.
  const nodes = roots
    .flatMap((r) => [r, ...("findAll" in r ? r.findAll() : [])])
    .filter((n) => !insideInstance(n) && n.type !== "SECTION" && n.type !== "COMPONENT_SET");

  const owners = new Set(roots.map(ownerOf));

  // A person's file names its tokens in any local collection; figwright's output only in the collections it made.
  const collections = new Set(
    (await figma.variables.getLocalVariableCollectionsAsync())
      .filter((c) => rules === "authored" || owners.has(ownerOf(c)))
      .map((c) => c.id),
  );

  const tokens = variableColors(await figma.variables.getLocalVariablesAsync(), collections);

  // A frame that only holds vector shapes is artwork, such as an icon or an SVG logo, and needs no auto layout. So are the frames an SVG
  // import nests in it for clipping.
  const isArtwork = (n: FrameNode | ComponentNode) =>
    n.children.length > 0 &&
    !n.findOne((d) => !ARTWORK.has(d.type) && !(d.type === "FRAME" && d.layoutMode === "NONE"));

  const inArtwork = (n: BaseNode) =>
    hasAncestor(n, (p) => (p.type === "FRAME" || p.type === "COMPONENT") && isArtwork(p));

  const frames = nodes.filter(
    (n): n is FrameNode | ComponentNode => (n.type === "FRAME" || n.type === "COMPONENT") && !inArtwork(n),
  );

  const texts = nodes.filter((n): n is TextNode => n.type === "TEXT");
  const instances = nodes.filter((n): n is InstanceNode => n.type === "INSTANCE");
  const mains = await Promise.all(instances.map((i) => i.getMainComponentAsync()));

  const broken: SceneNode[] = [];

  for (const n of rules === "authored" ? nodes : []) {
    const destinations =
      "reactions" in n
        ? n.reactions.flatMap((r) =>
            (r.actions ?? []).flatMap((a) => (a.type === "NODE" && a.destinationId ? [a.destinationId] : [])),
          )
        : [];

    for (const id of destinations) {
      const dest = await figma.getNodeByIdAsync(id);

      if (!dest || dest.removed) {
        broken.push(n);
        break;
      }
    }
  }

  const raw: { node: SceneNode; hex: string; opacity: number }[] = [];

  for (const n of nodes) {
    const fills = "fills" in n && !("fillStyleId" in n && n.fillStyleId) ? n.fills : [];

    for (const paints of [fills, "strokes" in n ? n.strokes : []] as const) {
      if (paints === figma.mixed) continue;

      for (const p of paints) {
        if (p.type === "SOLID" && p.visible !== false && !p.boundVariables?.color)
          raw.push({ node: n, hex: hexOf(p.color), opacity: p.opacity ?? 1 });
      }
    }
  }

  const offToken = raw.filter((r) => !tokens.has(r.hex));

  return {
    frames: frames.length,
    texts: texts.length,
    instances: instances.length,
    problems: {
      framesWithoutAutoLayout:
        rules === "authored" ? [] : frames.flatMap((n) => (n.layoutMode === "NONE" ? [pathOf(n)] : [])),
      textsWithoutStyle: texts.flatMap((t) =>
        t.getStyledTextSegments(["textStyleId"]).some((s) => !s.textStyleId) ? [pathOf(t)] : [],
      ),
      // A library main is remote by design in a person's file; in figwright's output every main is local.
      detachedInstances: instances.flatMap((n, i) =>
        !mains[i] || (rules === "run" && mains[i].remote) ? [pathOf(n)] : [],
      ),
      rawPaintsOnTokenColors: raw.flatMap((r) => (tokens.has(r.hex) && r.opacity === 1 ? [pathOf(r.node)] : [])),
      negativeSpacing: nodes.flatMap((n) =>
        isLaid(n) && n.layoutMode !== "NONE" && n.layoutMode !== "GRID" && n.itemSpacing < 0 ? [pathOf(n)] : [],
      ),
      overlappingSiblings: nodes.flatMap((n) => (isLaid(n) ? overlapping(n).map(pathOf) : [])),
      brokenLinks: broken.map(pathOf),
    },
    rawPaints: {
      translucentTokenColors: raw.filter((r) => tokens.has(r.hex) && r.opacity < 1).length,
      offToken: offToken.length,
      offTokenColors: [...new Set(offToken.map((r) => r.hex))],
    },
  };
}

export async function treeOf(roots: SceneNode[], owner?: string) {
  const mine = owner ? ownedBy(owner) : () => true;
  const collections = new Set((await figma.variables.getLocalVariableCollectionsAsync()).filter(mine).map((c) => c.id));
  const variables = await figma.variables.getLocalVariablesAsync();
  const varName = new Map(variables.map((v) => [v.id, v.name]));

  const styles = await localStyles();
  const styleName = new Map(styles.map((s) => [s.id, s.name]));

  const round = <T>(v: T) =>
    v === figma.mixed
      ? "mixed"
      : Number.isFinite(v)
        ? // SAFETY: Number.isFinite is true only for a number.
          round2(v as number)
        : v;

  const bare = (key: string) => key.split("#")[0];

  const paint = (p: Paint) => ({
    type: p.type,
    opacity: round(p.opacity),
    visible: p.visible,
    ...(p.type === "SOLID" && {
      color: hexOf(p.color),
      variable: p.boundVariables?.color && varName.get(p.boundVariables.color.id),
    }),
    ...(p.type === "IMAGE" && {
      image: p.imageHash,
      scale: p.scaleMode,
      transform: p.imageTransform?.map((row) => row.map(round)),
    }),
    ...(p.type === "VIDEO" && {
      video: p.videoHash,
      scale: p.scaleMode,
      transform: p.videoTransform?.map((row) => row.map(round)),
    }),
    ...("gradientStops" in p && {
      transform: p.gradientTransform.map((row) => row.map(round)),
      stops: p.gradientStops.map((s) => [
        round(s.position),
        hexOf(s.color),
        round(s.color.a),
        s.boundVariables?.color && varName.get(s.boundVariables.color.id),
      ]),
    }),
  });

  const paints = (ps: readonly Paint[] | PluginAPI["mixed"]) => (ps === figma.mixed ? "mixed" : ps.map(paint));

  const PLAIN = [
    "topLeftRadius",
    "topRightRadius",
    "bottomLeftRadius",
    "bottomRightRadius",
    "opacity",
    "rotation",
    "visible",
    "strokeWeight",
    "strokeTopWeight",
    "strokeRightWeight",
    "strokeBottomWeight",
    "strokeLeftWeight",
    "strokeAlign",
    "dashPattern",
    "constraints",
    "maxWidth",
    "minHeight",
    "clipsContent",
    "layoutWrap",
    "layoutPositioning",
    "layoutSizingHorizontal",
    "layoutSizingVertical",
    "gridColumnSpan",
    "gridRowSpan",
    "gridChildHorizontalAlign",
    "gridChildVerticalAlign",
    "textAutoResize",
    "textAlignHorizontal",
    "maxLines",
    "textTruncation",
  ] as const;

  type Plain = {
    readonly [K in (typeof PLAIN)[number]]?:
      | string
      | number
      | boolean
      | symbol
      | null
      | readonly number[]
      | Constraints;
  };

  const plainOf = (n: Plain) =>
    Object.fromEntries(PLAIN.flatMap((key) => (key in n ? [[key, round(n[key])] as const] : [])));

  const fieldsOf = async (n: SceneNode) => {
    const main = n.type === "INSTANCE" ? await n.getMainComponentAsync() : null;

    return {
      type: n.type,
      name: n.name,
      x: round(n.x),
      y: round(n.y),
      w: round(n.width),
      h: round(n.height),
      ...plainOf(n),
      ...("fills" in n && { fills: paints(n.fills) }),
      ...("fillStyleId" in n &&
        n.fillStyleId !== figma.mixed &&
        n.fillStyleId !== "" && { fillStyle: styleName.get(n.fillStyleId) }),
      ...("strokes" in n && { strokes: paints(n.strokes) }),
      ...("effects" in n && {
        effects: n.effectStyleId
          ? styleName.get(n.effectStyleId)
          : n.effects.map((e) => [e.type, "radius" in e ? round(e.radius) : undefined]),
      }),
      ...("layoutMode" in n && {
        layout: [n.layoutMode, round(n.itemSpacing), n.primaryAxisAlignItems, n.counterAxisAlignItems],
        pad: [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map(round),
        ...(n.layoutMode === "GRID" && {
          grid: [n.gridColumnSizes, n.gridRowSizes, round(n.gridRowGap), round(n.gridColumnGap)],
        }),
        ...(n.layoutGrids.length > 0 && { layoutGrids: n.layoutGrids }),
      }),
      ...("boundVariables" in n &&
        n.boundVariables && {
          variables: Object.fromEntries(
            Object.entries(n.boundVariables).flatMap(([key, alias]) =>
              key === "fills" || key === "strokes"
                ? []
                : [
                    [
                      key,
                      Array.isArray(alias) || key === "componentProperties"
                        ? undefined
                        : // SAFETY: Figma binds a field to one alias or a list of them. componentProperties, the one map of bindings, is handled above.
                          varName.get((alias as VariableAlias).id),
                    ] as const,
                  ],
            ),
          ),
        }),
      ...(n.type === "TEXT" && {
        characters: n.characters,
        segments: n
          .getStyledTextSegments(["textStyleId", "fills", "textDecoration"])
          .map((s) => [s.start, s.end, styleName.get(s.textStyleId), paints(s.fills), s.textDecoration]),
      }),
      ...("componentPropertyReferences" in n &&
        n.componentPropertyReferences && {
          references: Object.fromEntries(
            Object.entries(n.componentPropertyReferences).map(([key, ref]) => [
              key,
              ref == null ? undefined : bare(ref),
            ]),
          ),
        }),
      ...("reactions" in n &&
        n.reactions.length > 0 && {
          reactions: n.reactions.map((r) => [r.trigger?.type, r.actions?.map((a) => a.type)]),
        }),
      ...((n.type === "COMPONENT" || n.type === "COMPONENT_SET") && {
        description: n.description,
        ...(n.parent?.type !== "COMPONENT_SET" && {
          properties: Object.fromEntries(
            Object.entries(n.componentPropertyDefinitions).map(([key, d]) => [
              bare(key),
              [d.type, d.type === "INSTANCE_SWAP" ? "" : d.defaultValue],
            ]),
          ),
        }),
      }),
      ...(n.type === "INSTANCE" && {
        main: main && componentFullName(main),
        exposed: n.isExposedInstance,
        values: Object.fromEntries(
          Object.entries(n.componentProperties)
            .map(([key, p]) => [bare(key), p.type === "INSTANCE_SWAP" ? "swap" : p.value] as const)
            .sort(([a], [b]) => (a < b ? -1 : 1)),
        ),
      }),
    };
  };

  type Tree = Awaited<ReturnType<typeof fieldsOf>> & { children?: Tree[] };

  const walk = async (n: SceneNode): Promise<Tree> => {
    const fields = await fieldsOf(n);

    if (!("children" in n)) return fields;
    const children: Tree[] = [];

    for (const c of n.children) children.push(await walk(c));

    return { ...fields, children };
  };

  const value = (v: VariableValue) =>
    !isObject(v) ? v : "id" in v ? `-> ${varName.get(v.id)}` : "r" in v ? ["a" in v ? round(v.a) : 1, hexOf(v)] : v;

  const nodes = [];

  for (const root of roots) nodes.push({ page: root.parent?.name, ...(await walk(root)) });

  return {
    variables: variables
      .filter((v) => collections.has(v.variableCollectionId))
      .map((v) => [v.name, v.resolvedType, v.scopes, Object.values(v.valuesByMode).map(value)] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
    textStyles: (await figma.getLocalTextStylesAsync())
      .filter(mine)
      .map((s) => [s.name, s.fontName, s.fontSize, s.lineHeight, s.letterSpacing, s.textCase]),
    paintStyles: (await figma.getLocalPaintStylesAsync()).filter(mine).map((s) => [s.name, s.paints.map(paint)]),
    effectStyles: (await figma.getLocalEffectStylesAsync()).filter(mine).map((s) => [s.name, s.effects]),
    flows: figma.currentPage.flowStartingPoints.map((f) => f.name),
    nodes,
  };
}

function propertiesOf<T extends Variable | VariableCollection | BaseStyle>(x: T) {
  const out: Partial<T> = {};

  for (const key in x) if (key !== "consumers") out[key] = x[key];

  return out;
}

// Figma's REST JSON of a root holds every node property but vector paths. A flow a person starts is their work, not an edit.
export async function fingerprintOf(roots: SceneNode[], owner: string, skip: ReadonlySet<string> = new Set()) {
  const mine = (x: VariableCollection | BaseStyle) => ownedBy(owner)(x) && !skip.has(x.id);
  const nodes = roots.flatMap((r) => [r, ...("findAll" in r ? r.findAll() : [])]);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const page = roots[0]?.parent;
  const collections = (await figma.variables.getLocalVariableCollectionsAsync()).filter(mine);
  const owned = new Set(collections.map((c) => c.id));
  const styles = (await localStyles()).filter(mine);

  return fnv1a(
    JSON.stringify({
      rest: await Promise.all(roots.map((r) => r.exportAsync({ format: "JSON_REST_V1" }))),
      paths: nodes.flatMap((n) => (n.type === "VECTOR" ? [n.vectorNetwork] : [])),
      collections: collections.map(propertiesOf),
      variables: (await figma.variables.getLocalVariablesAsync())
        .filter((v) => owned.has(v.variableCollectionId))
        .map(propertiesOf),
      styles: styles.map(propertiesOf),
      flows:
        page?.type === "PAGE"
          ? page.flowStartingPoints.filter((f) => byId.has(f.nodeId) && read(byId.get(f.nodeId)!, "flow") === f.name)
          : [],
    }),
  );
}

/** Each layer's own properties, hashed, by id: what tells which layers a person edited. Positions on the page are left out. */
export async function layerFingerprints(root: SceneNode) {
  // Only the fields this reads; JSON.stringify still hashes every field the node has.
  type RestNode = { id: string; children?: RestNode[]; absoluteBoundingBox?: object; absoluteRenderBounds?: object };

  // SAFETY: Figma's REST JSON of a node is an object with a `document` node tree, each node with an id and maybe children.
  const { document } = (await root.exportAsync({ format: "JSON_REST_V1" })) as { document: RestNode };

  const out: Record<string, string> = {};

  const visit = ({ children, absoluteBoundingBox: _box, absoluteRenderBounds: _bounds, ...own }: RestNode) => {
    out[own.id] = fnv1a(JSON.stringify(own)).slice(0, 8);
    children?.forEach(visit);
  };

  visit(document);

  return out;
}

/** Stores each root's layer fingerprints. A file too large to hold them only loses the per-layer report of edits. */
export async function recordLayers(roots: SceneNode[]) {
  for (const r of roots) {
    try {
      write(r, "layers", JSON.stringify(await layerFingerprints(r)));
    } catch {
      write(r, "layers", "");
    }
  }
}

/** The layers of `roots` that changed since `recordLayers`, as paths, with a count of the layers removed. */
export async function editedLayers(roots: SceneNode[]) {
  const out: string[] = [];
  let removed = 0;

  for (const r of roots) {
    const stored = read(r, "layers");

    if (!stored) continue;
    const before: Record<string, string> = JSON.parse(stored);
    const now = await layerFingerprints(r);

    for (const [id, hash] of Object.entries(now)) {
      if (before[id] === hash) continue;
      const n = await figma.getNodeByIdAsync(id);

      if (n) out.push(pathOf(n));
    }

    removed += Object.keys(before).filter((id) => !(id in now)).length;
  }

  return removed ? [...out, `${removed} removed layer${removed > 1 ? "s" : ""}`] : out;
}
