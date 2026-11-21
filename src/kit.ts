export type TextStyleSpec = { size: number; line: number; style: string; tracking?: number; case?: TextCase };
export type GradientSpec<C extends string = string> = { name: string; from: C; to: C; diagonal: boolean };
export type ElevationSpec<C extends string = string> = { name: string; color: C | RGB; alpha: number; y: number; radius: number };
export type IconSpec<S extends string = string> = { svg: S; filled: boolean };

/** Everything design-specific the engine needs. Keys become variable, style, and component names in Figma. */
export type Theme = {
  font: string;
  colors: Record<string, string>;
  /** Colors that point at another color variable, by name. Their hex in `colors` is the target's. */
  colorAliases?: Record<string, string>;
  /** Variable scopes by token-name prefix; unmatched tokens keep Figma's default (all scopes). */
  colorScopes: Record<string, VariableScope[]>;
  spacing: Record<string, number>;
  radii: Record<string, number>;
  textStyles: Record<string, TextStyleSpec>;
  gradients: Record<string, GradientSpec>;
  elevations: Record<string, ElevationSpec>;
  icons: Record<string, IconSpec>;
  iconColor: string;
  iconLibrary: string;
  svgs: Record<string, string>;
  images: Record<string, string>;
};

export const COLLECTIONS = { color: "Color", dimension: "Dimension" } as const;

export const rgb = (hex: string): RGB => ({
  r: parseInt(hex.slice(1, 3), 16) / 255,
  g: parseInt(hex.slice(3, 5), 16) / 255,
  b: parseInt(hex.slice(5, 7), 16) / 255,
});

export type Size = number | "fill" | "hug";
export type Built<K extends string = never> = { main: ComponentNode | ComponentSetNode; props: Record<K, string> };
export type Kit<T extends Theme> = ReturnType<typeof createKit<T>>;

/** Names of every style and collection a theme owns, so a rerun can replace them. */
export function ownedStyleNames(theme: Theme) {
  return new Set<string>([
    ...Object.keys(theme.textStyles),
    ...Object.values(theme.gradients).map((g) => g.name),
    ...Object.values(theme.elevations).map((e) => e.name),
  ]);
}

/** Creates the theme's variables and styles, and returns helpers bound to them. Fonts must already be loaded. */
export function createKit<const T extends Theme>(theme: T) {
  type Color = keyof T["colors"] & string;
  type TextStyleName = keyof T["textStyles"] & string;
  type Radius = keyof T["radii"] & string;
  type IconName = keyof T["icons"] & string;
  type ImageName = keyof T["images"] & string;
  type Fill = Color | PaintStyle | Paint[];
  type Box = {
    name: string;
    dir?: "HORIZONTAL" | "VERTICAL" | "GRID";
    gap?: number;
    /** Grid only. */
    columns?: number;
    /** CSS order: [top, right, bottom, left], or [vertical, horizontal], or a single value. */
    pad?: number | [number, number] | [number, number, number, number];
    main?: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
    cross?: "MIN" | "CENTER" | "MAX";
    w?: Size;
    h?: Size;
    fill?: Fill;
    stroke?: Color;
    radius?: Radius;
    effect?: EffectStyle;
    clip?: boolean;
  };

  // ---------- Foundations ----------

  const colorCol = figma.variables.createVariableCollection(COLLECTIONS.color);
  const light = colorCol.modes[0].modeId;
  colorCol.renameMode(light, "Light");
  const color = {} as Record<Color, Variable>;
  const aliases = theme.colorAliases ?? {};
  // Aliases go last, after the variables they point at exist.
  const colorEntries = (Object.entries(theme.colors) as [Color, string][]).sort(([a], [b]) => Number(a in aliases) - Number(b in aliases));
  for (const [name, hex] of colorEntries) {
    const v = figma.variables.createVariable(name, colorCol, "COLOR");
    const target = aliases[name] as Color | undefined;
    v.setValueForMode(light, target ? figma.variables.createVariableAlias(color[target]) : { ...rgb(hex), a: 1 });
    const scoped = Object.entries(theme.colorScopes).find(([prefix]) => name.startsWith(prefix));
    if (scoped) v.scopes = scoped[1];
    color[name] = v;
  }

  let dimCol: VariableCollection | undefined;
  /** Created on first use, so a theme without spacing or radii gets no empty collection. */
  const dimensions = () => {
    if (!dimCol) {
      dimCol = figma.variables.createVariableCollection(COLLECTIONS.dimension);
      dimCol.renameMode(dimCol.modes[0].modeId, "Default");
    }
    return dimCol;
  };
  const dimension = (entries: Record<string, number>, scopes: VariableScope[]) =>
    Object.entries(entries).map(([name, value]) => {
      const col = dimensions();
      const v = figma.variables.createVariable(name, col, "FLOAT");
      v.setValueForMode(col.modes[0].modeId, value);
      v.scopes = scopes;
      return [name, value, v] as const;
    });
  const spaceVars = dimension(theme.spacing, ["GAP"]);
  const radiusVars = dimension(theme.radii, ["CORNER_RADIUS"]);
  const spaceByValue = new Map(spaceVars.map(([, value, v]) => [value, v]));
  const radiusByName = new Map(radiusVars.map(([name, , v]) => [name, v]));
  const radiusByValue = new Map(radiusVars.map(([, value, v]) => [value, v]));

  const text = {} as Record<TextStyleName, TextStyle>;
  for (const [name, t] of Object.entries(theme.textStyles) as [TextStyleName, TextStyleSpec][]) {
    const s = figma.createTextStyle();
    s.name = name;
    s.fontName = { family: theme.font, style: t.style };
    s.fontSize = t.size;
    s.lineHeight = { unit: "PIXELS", value: t.line };
    s.letterSpacing = { unit: "PERCENT", value: t.tracking ?? 0 };
    if (t.case) s.textCase = t.case;
    text[name] = s;
  }

  const gradient = {} as Record<keyof T["gradients"], PaintStyle>;
  for (const [key, g] of Object.entries(theme.gradients) as [keyof T["gradients"], GradientSpec<Color>][]) {
    const s = figma.createPaintStyle();
    s.name = g.name;
    const stop = (position: number, token: Color): ColorStop => ({
      position,
      color: { ...rgb(theme.colors[token]), a: 1 },
      boundVariables: { color: figma.variables.createVariableAlias(color[token]) },
    });
    s.paints = [{
      type: "GRADIENT_LINEAR",
      gradientTransform: g.diagonal ? [[0.5, 0.5, 0], [-0.5, 0.5, 0.5]] : [[0, 1, 0], [-1, 0, 1]],
      gradientStops: [stop(0, g.from), stop(1, g.to)],
    }];
    gradient[key] = s;
  }

  const elevation = {} as Record<keyof T["elevations"], EffectStyle>;
  for (const [key, e] of Object.entries(theme.elevations) as [keyof T["elevations"], ElevationSpec<Color>][]) {
    const s = figma.createEffectStyle();
    s.name = e.name;
    const base = typeof e.color === "string" ? rgb(theme.colors[e.color]) : e.color;
    s.effects = [{ type: "DROP_SHADOW", color: { ...base, a: e.alpha }, offset: { x: 0, y: e.y }, radius: e.radius, spread: 0, visible: true, blendMode: "NORMAL", showShadowBehindNode: false }];
    elevation[key] = s;
  }

  const solid = (token: Color, opacity = 1): SolidPaint =>
    figma.variables.setBoundVariableForPaint({ type: "SOLID", color: rgb(theme.colors[token]), opacity }, "color", color[token]);

  const imageHashes = new Map<ImageName, string>();
  function imagePaint(name: ImageName, scaleMode: ImagePaint["scaleMode"] = "FILL"): ImagePaint {
    let hash = imageHashes.get(name);
    if (!hash) {
      hash = figma.createImage(figma.base64Decode(theme.images[name])).hash;
      imageHashes.set(name, hash);
    }
    return { type: "IMAGE", imageHash: hash, scaleMode };
  }

  // ---------- Layout ----------

  /** Sizing that can only be applied once a node sits inside an auto-layout parent. */
  const pendingSize = new Map<SceneNode, { w?: Size; h?: Size }>();
  /** Async style assignments, awaited before the run reports success so failures surface. */
  const styleWrites: Promise<void>[] = [];

  function size<N extends SceneNode>(node: N, s: { w?: Size; h?: Size }): N {
    pendingSize.set(node, s);
    return node;
  }

  function applySize(node: SceneNode, s: { w?: Size; h?: Size }) {
    if (!("resize" in node) || node.type === "GROUP") return;
    const n = node as FrameNode;
    if (typeof s.w === "number" || typeof s.h === "number") {
      n.resize(typeof s.w === "number" ? s.w : n.width, typeof s.h === "number" ? s.h : n.height);
    }
    const mode = (v: Size | undefined) => (v === "fill" ? "FILL" : v === "hug" ? "HUG" : "FIXED");
    if (s.w !== undefined) n.layoutSizingHorizontal = mode(s.w);
    if (s.h !== undefined) n.layoutSizingVertical = mode(s.h);
  }

  function bindSpace(node: FrameNode | ComponentNode, field: VariableBindableNodeField, value: number) {
    const v = spaceByValue.get(value);
    if (v) node.setBoundVariable(field, v);
  }

  /** Binds each corner to the radius variable whose value it already has. */
  function bindRadius(node: FrameNode | ComponentNode | RectangleNode) {
    for (const corner of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"] as const) {
      const v = radiusByValue.get(node[corner]);
      if (v) node.setBoundVariable(corner, v);
    }
  }

  function setFill(node: MinimalFillsMixin, fill: Fill | undefined) {
    if (fill === undefined) node.fills = [];
    else if (Array.isArray(fill)) node.fills = fill;
    else if (typeof fill === "string") node.fills = [solid(fill)];
    else styleWrites.push(node.setFillStyleIdAsync(fill.id));
  }

  function append(parent: FrameNode | ComponentNode, children: SceneNode[]) {
    for (const child of children) {
      parent.appendChild(child);
      const s = pendingSize.get(child);
      if (s && parent.layoutMode !== "NONE") {
        applySize(child, s);
        pendingSize.delete(child);
      }
    }
  }

  function layout<N extends FrameNode | ComponentNode>(node: N, spec: Box, children: SceneNode[]): N {
    node.name = spec.name;
    setFill(node, spec.fill);
    node.clipsContent = spec.clip ?? false;
    node.layoutMode = spec.dir ?? "VERTICAL";
    if (spec.dir === "GRID") {
      node.gridColumnCount = spec.columns ?? 2;
      node.gridAutoTracks = "ROWS";
      node.gridRowGap = node.gridColumnGap = spec.gap ?? 0;
      bindSpace(node, "gridRowGap", spec.gap ?? 0);
      bindSpace(node, "gridColumnGap", spec.gap ?? 0);
    } else {
      node.itemSpacing = spec.gap ?? 0;
      bindSpace(node, "itemSpacing", spec.gap ?? 0);
      node.primaryAxisAlignItems = spec.main ?? "MIN";
      node.counterAxisAlignItems = spec.cross ?? "MIN";
    }
    const p = spec.pad ?? 0;
    const [t, r, b, l] = typeof p === "number" ? [p, p, p, p] : p.length === 2 ? [p[0], p[1], p[0], p[1]] : p;
    const pads: [VariableBindableNodeField, number][] = [["paddingTop", t], ["paddingRight", r], ["paddingBottom", b], ["paddingLeft", l]];
    for (const [field, value] of pads) {
      node[field as "paddingTop"] = value;
      bindSpace(node, field, value);
    }
    if (spec.stroke) {
      node.strokes = [solid(spec.stroke)];
      node.strokeWeight = 1;
      node.strokeAlign = "INSIDE";
    }
    if (spec.radius) {
      node.cornerRadius = theme.radii[spec.radius];
      for (const corner of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"] as const) {
        node.setBoundVariable(corner, radiusByName.get(spec.radius)!);
      }
    }
    if (spec.effect) styleWrites.push(node.setEffectStyleIdAsync(spec.effect.id));
    append(node, children);
    const own = (v: Size | undefined) => (v === undefined || v === "fill" ? "hug" : v);
    applySize(node, { w: own(spec.w), h: own(spec.h) });
    return node;
  }

  const box = (spec: Box, ...children: SceneNode[]) => {
    const frame = layout(figma.createFrame(), spec, children);
    return spec.w === "fill" || spec.h === "fill" ? size(frame, { w: spec.w, h: spec.h }) : frame;
  };
  const component = (spec: Box & { description?: string }, ...children: SceneNode[]) => {
    const c = layout(figma.createComponent(), spec, children);
    if (spec.description) c.description = spec.description;
    return c;
  };

  function textNode(chars: string, style: TextStyleName, fill: Color, name = chars): TextNode {
    const t = figma.createText();
    t.fontName = { family: theme.font, style: theme.textStyles[style].style };
    styleWrites.push(t.setTextStyleIdAsync(text[style].id));
    t.characters = chars;
    t.name = name;
    t.fills = [solid(fill)];
    return t;
  }

  /** Makes a node float over its auto-layout parent at a fixed offset. */
  function float<N extends SceneNode & ConstraintMixin>(node: N, x: number, y: number, constraints: Constraints): N {
    (node as FrameNode).layoutPositioning = "ABSOLUTE";
    node.x = x;
    node.y = y;
    node.constraints = constraints;
    return node;
  }

  // ---------- Components ----------

  function instance<K extends string>(b: Built<K>, values: Partial<Record<K, string | boolean>> = {}, variant: Record<string, string> = {}) {
    const main = b.main.type === "COMPONENT_SET" ? b.main.defaultVariant : b.main;
    const inst = main.createInstance();
    const props: Record<string, string | boolean> = { ...variant };
    for (const k of Object.keys(values) as K[]) props[b.props[k]] = values[k]!;
    if (Object.keys(props).length) inst.setProperties(props);
    return inst;
  }

  function nested(inst: InstanceNode, name: string): InstanceNode {
    const found = inst.findOne((n) => n.type === "INSTANCE" && n.name === name);
    if (!found) throw new Error(`No nested instance "${name}" in ${inst.name}`);
    return found as InstanceNode;
  }

  function tint(node: InstanceNode, token: Color) {
    for (const v of node.findAll((n) => n.type === "VECTOR") as VectorNode[]) {
      if (v.strokes.length) v.strokes = [solid(token)];
      if (v.fills !== figma.mixed && v.fills.length) v.fills = [solid(token)];
    }
  }

  /** Combines variants and lays the set out the way a library page shows it. */
  function variantSet(name: string, variants: ComponentNode[], description: string) {
    const set = figma.combineAsVariants(variants, figma.currentPage);
    set.name = name;
    set.description = description;
    set.layoutMode = "HORIZONTAL";
    set.itemSpacing = 16;
    set.paddingTop = set.paddingRight = set.paddingBottom = set.paddingLeft = 16;
    set.layoutSizingHorizontal = set.layoutSizingVertical = "HUG";
    set.counterAxisAlignItems = "CENTER";
    set.strokes = [{ type: "SOLID", color: { r: 0.59, g: 0.28, b: 1 } }];
    set.dashPattern = [10, 5];
    set.cornerRadius = 5;
    return set;
  }

  /** One component per icon, each a frame holding a single flattened "Vector" so recolors survive instance swaps. */
  function buildIcons() {
    const components = {} as Record<IconName, ComponentNode>;
    for (const [name, def] of Object.entries(theme.icons) as [IconName, IconSpec][]) {
      const svg = figma.createNodeFromSvg(theme.svgs[def.svg]);
      const vector = figma.flatten(svg.children as SceneNode[], svg);
      vector.name = "Vector";
      vector.constraints = { horizontal: "SCALE", vertical: "SCALE" };
      vector.strokes = def.filled ? [] : [solid(theme.iconColor as Color)];
      vector.fills = def.filled ? [solid(theme.iconColor as Color)] : [];
      const c = figma.createComponentFromNode(svg);
      c.name = `Icon/${name}`;
      c.fills = [];
      c.description = `${theme.iconLibrary} "${def.svg}". Recolor the Vector layer; swap via instance swap.`;
      components[name] = c;
    }
    const ids = Object.values<ComponentNode>(components).map((c) => ({ type: "COMPONENT" as const, key: c.key }));
    const icon = (name: IconName, px: number, fill: Color, layerName = "Icon") => {
      const inst = components[name].createInstance();
      inst.name = layerName;
      inst.resize(px, px);
      tint(inst, fill);
      for (const v of inst.findAll((n) => n.type === "VECTOR") as VectorNode[]) v.strokeWeight = Math.max(1.5, (2 * px) / 24);
      return inst;
    };
    return { components, ids, icon };
  }

  return {
    theme, color, textStyles: text, gradient, elevation,
    solid, imagePaint, size, append, box, component, text: textNode, float,
    instance, nested, tint, variantSet, buildIcons, bindSpace, bindRadius,
    variableCount: Object.keys(color).length + spaceVars.length + radiusVars.length,
    textStyleCount: Object.keys(text).length,
    flush: () => Promise.all(styleWrites),
  };
}
