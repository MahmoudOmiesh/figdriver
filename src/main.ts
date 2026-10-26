import { icons, images, type ImageName } from "./assets.gen";
import {
  PAGE, categories, colors, featured, filterChips, goggles, homeChips, iconDefs, radii, spacing, tabs, textStyles,
  type ColorToken, type FontStyle, type IconName, type Product, type RadiusToken, type TextStyleName,
} from "./design";

declare const IS_PLUGIN: boolean | undefined;

const COLLECTIONS = ["Color", "Dimension"];
const GRADIENTS = { brand: "Gradient/Brand", promo: "Gradient/Promo", accent: "Gradient/Accent" } as const;
const ELEVATION = { card: "Elevation/Card", brand: "Elevation/Brand", bar: "Elevation/Bar" } as const;
const FONTS: FontStyle[] = ["Regular", "Medium", "Semi Bold", "Bold"];
const SCREEN = { w: 375, h: 812, gutter: 20 };

type Foundations = {
  color: Record<ColorToken, Variable>;
  dimension: Map<string, Variable>;
  text: Record<TextStyleName, TextStyle>;
  gradient: Record<keyof typeof GRADIENTS, PaintStyle>;
  elevation: Record<keyof typeof ELEVATION, EffectStyle>;
};
let F: Foundations;

const rgb = (hex: string): RGB => ({
  r: parseInt(hex.slice(1, 3), 16) / 255,
  g: parseInt(hex.slice(3, 5), 16) / 255,
  b: parseInt(hex.slice(5, 7), 16) / 255,
});

// ---------- Foundations ----------

async function removePrevious() {
  for (const c of await figma.variables.getLocalVariableCollectionsAsync()) if (COLLECTIONS.includes(c.name)) c.remove();
  const owned = new Set<string>([...Object.keys(textStyles), ...Object.values(GRADIENTS), ...Object.values(ELEVATION)]);
  const styles = [
    ...(await figma.getLocalTextStylesAsync()),
    ...(await figma.getLocalPaintStylesAsync()),
    ...(await figma.getLocalEffectStylesAsync()),
  ];
  for (const s of styles) if (owned.has(s.name)) s.remove();
}

function buildFoundations(): Foundations {
  const colorCol = figma.variables.createVariableCollection("Color");
  const light = colorCol.modes[0].modeId;
  colorCol.renameMode(light, "Light");
  const color = {} as Record<ColorToken, Variable>;
  for (const [name, hex] of Object.entries(colors) as [ColorToken, string][]) {
    const v = figma.variables.createVariable(name, colorCol, "COLOR");
    v.setValueForMode(light, { ...rgb(hex), a: 1 });
    if (name.startsWith("surface/")) v.scopes = ["FRAME_FILL", "SHAPE_FILL"];
    if (name.startsWith("border/")) v.scopes = ["STROKE_COLOR"];
    color[name] = v;
  }

  const dimCol = figma.variables.createVariableCollection("Dimension");
  const dimMode = dimCol.modes[0].modeId;
  dimCol.renameMode(dimMode, "Default");
  const dimension = new Map<string, Variable>();
  for (const [name, value] of [...Object.entries(spacing), ...Object.entries(radii)]) {
    const v = figma.variables.createVariable(name, dimCol, "FLOAT");
    v.setValueForMode(dimMode, value);
    v.scopes = name.startsWith("space/") ? ["GAP"] : ["CORNER_RADIUS"];
    dimension.set(name, v);
  }

  const text = {} as Record<TextStyleName, TextStyle>;
  for (const [name, t] of Object.entries(textStyles) as [TextStyleName, (typeof textStyles)[TextStyleName]][]) {
    const s = figma.createTextStyle();
    s.name = name;
    s.fontName = { family: "Inter", style: t.style };
    s.fontSize = t.size;
    s.lineHeight = { unit: "PIXELS", value: t.line };
    s.letterSpacing = { unit: "PERCENT", value: t.size >= 16 ? -1 : 0 };
    text[name] = s;
  }

  const gradientStyle = (name: string, from: ColorToken, to: ColorToken, diagonal: boolean) => {
    const s = figma.createPaintStyle();
    s.name = name;
    const stop = (position: number, token: ColorToken): ColorStop => ({
      position,
      color: { ...rgb(colors[token]), a: 1 },
      boundVariables: { color: figma.variables.createVariableAlias(color[token]) },
    });
    s.paints = [{
      type: "GRADIENT_LINEAR",
      gradientTransform: diagonal ? [[0.5, 0.5, 0], [-0.5, 0.5, 0.5]] : [[0, 1, 0], [-1, 0, 1]],
      gradientStops: [stop(0, from), stop(1, to)],
    }];
    return s;
  };
  const gradient = {
    brand: gradientStyle(GRADIENTS.brand, "brand/400", "brand/600", true),
    promo: gradientStyle(GRADIENTS.promo, "brand/400", "brand/700", true),
    accent: gradientStyle(GRADIENTS.accent, "accent/300", "accent/500", false),
  };

  const shadow = (name: string, c: RGBA, y: number, radius: number) => {
    const s = figma.createEffectStyle();
    s.name = name;
    s.effects = [{ type: "DROP_SHADOW", color: c, offset: { x: 0, y }, radius, spread: 0, visible: true, blendMode: "NORMAL", showShadowBehindNode: false }];
    return s;
  };
  const elevation = {
    card: shadow(ELEVATION.card, { r: 0.06, g: 0.09, b: 0.16, a: 0.06 }, 4, 16),
    brand: shadow(ELEVATION.brand, { ...rgb(colors["brand/500"]), a: 0.3 }, 6, 14),
    bar: shadow(ELEVATION.bar, { r: 0.06, g: 0.09, b: 0.16, a: 0.06 }, -4, 20),
  };

  return { color, dimension, text, gradient, elevation };
}

const solid = (token: ColorToken, opacity = 1): SolidPaint =>
  figma.variables.setBoundVariableForPaint({ type: "SOLID", color: rgb(colors[token]), opacity }, "color", F.color[token]);

const imageHashes = new Map<ImageName, string>();
function imagePaint(name: ImageName, scaleMode: ImagePaint["scaleMode"] = "FILL"): ImagePaint {
  let hash = imageHashes.get(name);
  if (!hash) {
    hash = figma.createImage(figma.base64Decode(images[name])).hash;
    imageHashes.set(name, hash);
  }
  return { type: "IMAGE", imageHash: hash, scaleMode };
}

// ---------- Layout primitives ----------

type Size = number | "fill" | "hug";
type Fill = ColorToken | PaintStyle | Paint[];
type Box = {
  name: string;
  dir?: "HORIZONTAL" | "VERTICAL" | "GRID";
  gap?: number;
  /** CSS order: [top, right, bottom, left], or [vertical, horizontal], or a single value. */
  pad?: number | [number, number] | [number, number, number, number];
  main?: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
  cross?: "MIN" | "CENTER" | "MAX";
  w?: Size;
  h?: Size;
  fill?: Fill;
  stroke?: ColorToken;
  radius?: RadiusToken;
  effect?: EffectStyle;
  clip?: boolean;
};

/** Sizing that can only be applied once a node sits inside an auto-layout parent. */
const pendingSize = new Map<SceneNode, { w?: Size; h?: Size }>();

function size<T extends SceneNode>(node: T, s: { w?: Size; h?: Size }): T {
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

/** Async style assignments, awaited before the run reports success so failures surface. */
const styleWrites: Promise<void>[] = [];

function bindDim(node: FrameNode | ComponentNode, field: VariableBindableNodeField, value: number, prefix: "space" | "radius") {
  const v = F.dimension.get(`${prefix}/${value}`);
  if (v) node.setBoundVariable(field, v);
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

function layout<T extends FrameNode | ComponentNode>(node: T, spec: Box, children: SceneNode[]): T {
  node.name = spec.name;
  setFill(node, spec.fill);
  node.clipsContent = spec.clip ?? false;
  node.layoutMode = spec.dir ?? "VERTICAL";
  if (spec.dir === "GRID") {
    node.gridColumnCount = 2;
    node.gridAutoTracks = "ROWS";
    node.gridRowGap = node.gridColumnGap = spec.gap ?? 0;
    bindDim(node, "gridRowGap", spec.gap ?? 0, "space");
    bindDim(node, "gridColumnGap", spec.gap ?? 0, "space");
  } else {
    node.itemSpacing = spec.gap ?? 0;
    bindDim(node, "itemSpacing", spec.gap ?? 0, "space");
    node.primaryAxisAlignItems = spec.main ?? "MIN";
    node.counterAxisAlignItems = spec.cross ?? "MIN";
  }
  const p = spec.pad ?? 0;
  const [t, r, b, l] = typeof p === "number" ? [p, p, p, p] : p.length === 2 ? [p[0], p[1], p[0], p[1]] : p;
  const pads: [VariableBindableNodeField, number][] = [["paddingTop", t], ["paddingRight", r], ["paddingBottom", b], ["paddingLeft", l]];
  for (const [field, value] of pads) {
    node[field as "paddingTop"] = value;
    bindDim(node, field, value, "space");
  }
  if (spec.stroke) {
    node.strokes = [solid(spec.stroke)];
    node.strokeWeight = 1;
    node.strokeAlign = "INSIDE";
  }
  if (spec.radius) {
    node.cornerRadius = radii[spec.radius];
    for (const corner of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"] as const) {
      node.setBoundVariable(corner, F.dimension.get(spec.radius)!);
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

function text(chars: string, style: TextStyleName, color: ColorToken, name = chars): TextNode {
  const t = figma.createText();
  t.fontName = { family: "Inter", style: textStyles[style].style };
  styleWrites.push(t.setTextStyleIdAsync(F.text[style].id));
  t.characters = chars;
  t.name = name;
  t.fills = [solid(color)];
  return t;
}

/** Makes a node float over its auto-layout parent at a fixed offset. */
function float<T extends SceneNode & ConstraintMixin>(node: T, x: number, y: number, constraints: Constraints): T {
  (node as FrameNode).layoutPositioning = "ABSOLUTE";
  node.x = x;
  node.y = y;
  node.constraints = constraints;
  return node;
}

// ---------- Components ----------

type Built<K extends string = never> = { main: ComponentNode | ComponentSetNode; props: Record<K, string> };
type Lib = Awaited<ReturnType<typeof buildComponents>>;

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

function tint(node: InstanceNode, token: ColorToken) {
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

function buildIcons() {
  const out = {} as Record<IconName, ComponentNode>;
  for (const [name, def] of Object.entries(iconDefs) as [IconName, (typeof iconDefs)[IconName]][]) {
    const svg = figma.createNodeFromSvg(icons[def.svg]);
    const vector = figma.flatten(svg.children as SceneNode[], svg);
    vector.name = "Vector";
    vector.constraints = { horizontal: "SCALE", vertical: "SCALE" };
    vector.strokes = [solid("text/primary")];
    vector.fills = def.filled ? [solid("text/primary")] : [];
    const c = figma.createComponentFromNode(svg);
    c.name = `Icon/${name}`;
    c.fills = [];
    c.description = `Lucide "${def.svg}". Recolor the Vector layer; swap via instance swap.`;
    out[name] = c;
  }
  return out;
}

async function buildComponents() {
  const iconSet = buildIcons();
  const iconIds = Object.values(iconSet).map((c) => ({ type: "COMPONENT" as const, key: c.key }));
  const icon = (name: IconName, px: number, color: ColorToken, layerName = "Icon") => {
    const inst = iconSet[name].createInstance();
    inst.name = layerName;
    inst.resize(px, px);
    tint(inst, color);
    for (const v of inst.findAll((n) => n.type === "VECTOR") as VectorNode[]) v.strokeWeight = Math.max(1.5, (2 * px) / 24);
    return inst;
  };

  // Status bar
  const statusSvg = {
    Signal: `<svg width="18" height="12" viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>`,
    Wifi: `<svg width="16" height="12" viewBox="0 0 16 12"><path d="M8 2.6c2.2 0 4.2.85 5.7 2.25l1.1-1.15A9.6 9.6 0 0 0 8 1 9.6 9.6 0 0 0 1.2 3.7l1.1 1.15A8 8 0 0 1 8 2.6zm0 3.2c1.3 0 2.5.5 3.4 1.3l1.1-1.15A6.4 6.4 0 0 0 8 4.2c-1.7 0-3.3.65-4.5 1.75L4.6 7.1A4.8 4.8 0 0 1 8 5.8zm0 3.2c.5 0 .95.18 1.3.48L8 10.8 6.7 9.48c.35-.3.8-.48 1.3-.48z"/></svg>`,
    Battery: `<svg width="27" height="13" viewBox="0 0 27 13"><rect x="0.5" y="0.5" width="22" height="12" rx="3.5" fill="none" stroke="black" stroke-opacity="0.35"/><rect x="2" y="2" width="19" height="9" rx="2"/><path d="M24 4.5v4c.8-.3 1.5-1.1 1.5-2s-.7-1.7-1.5-2z" fill-opacity="0.4"/></svg>`,
  };
  const statusIcons = Object.entries(statusSvg).map(([name, svg]) => {
    const n = figma.createNodeFromSvg(svg);
    n.name = name;
    for (const v of n.findAll((c) => c.type === "VECTOR") as VectorNode[]) {
      if (v.fills !== figma.mixed && v.fills.length) v.fills = [solid("text/primary", (v.fills[0] as SolidPaint).opacity)];
      if (v.strokes.length) v.strokes = [solid("text/primary", v.strokes[0].opacity)];
    }
    return n;
  });
  const time = text("9:41", "Status/Time", "text/primary", "Time");
  const statusBar = component(
    { name: "Status Bar", dir: "HORIZONTAL", main: "SPACE_BETWEEN", cross: "CENTER", pad: [14, 24, 12, 34], w: SCREEN.w, h: 47, description: "iOS status bar. Stretch to the screen width." },
    time,
    box({ name: "Levels", dir: "HORIZONTAL", gap: 6, cross: "CENTER" }, ...statusIcons),
  );
  const statusProps = { Time: statusBar.addComponentProperty("Time", "TEXT", "9:41") };
  time.componentPropertyReferences = { characters: statusProps.Time };

  const homeIndicator = component(
    { name: "Home Indicator", main: "MAX", cross: "CENTER", pad: [0, 0, 8, 0], w: SCREEN.w, h: 34 },
    box({ name: "Bar", w: 134, h: 5, radius: "radius/full", fill: "neutral/black" }),
  );

  const avatar = component({ name: "Avatar", w: 44, h: 44, radius: "radius/full", fill: [imagePaint("avatar")], clip: true, description: "Override the fill image per user." });

  // Price tag, favorite, rating: the pieces a product card exposes.
  const priceText = text("$135.00", "Price/Tag", "text/on-brand", "Price");
  const priceTag = component({ name: "Price Tag", dir: "HORIZONTAL", pad: [4, 8], radius: "radius/sm", fill: F.gradient.brand }, priceText);
  priceTag.strokes = [{ type: "SOLID", color: { r: 1, g: 1, b: 1 }, opacity: 0.3 }];
  priceTag.strokeWeight = 1;
  priceTag.strokeAlign = "INSIDE";
  const priceProps = { Price: priceTag.addComponentProperty("Price", "TEXT", "$135.00") };
  priceText.componentPropertyReferences = { characters: priceProps.Price };

  const favorite = variantSet(
    "Favorite",
    [true, false].map((active) =>
      component(
        { name: `Active=${active ? "True" : "False"}`, main: "CENTER", cross: "CENTER", w: 24, h: 24, radius: "radius/sm", fill: "surface/card" },
        icon(active ? "Heart Filled" : "Heart", 14, active ? "status/danger" : "text/secondary", "Heart"),
      ),
    ),
    "Wishlist toggle shown on product media.",
  );

  const ratingValue = text("4.5", "Caption/Strong", "text/primary", "Value");
  const ratingCount = text("(201)", "Caption/Regular", "text/tertiary", "Count");
  const rating = component(
    { name: "Rating", dir: "HORIZONTAL", gap: 4, cross: "CENTER" },
    icon("Star Filled", 14, "status/rating", "Star"),
    ratingValue,
    ratingCount,
  );
  const ratingProps = {
    Value: rating.addComponentProperty("Value", "TEXT", "4.5"),
    Count: rating.addComponentProperty("Count", "TEXT", "(201)"),
  };
  ratingValue.componentPropertyReferences = { characters: ratingProps.Value };
  ratingCount.componentPropertyReferences = { characters: ratingProps.Count };

  // Icon button
  const iconButton = component(
    { name: "Icon Button", main: "CENTER", cross: "CENTER", w: 44, h: 44, radius: "radius/full", fill: "surface/card", effect: F.elevation.card, description: "Circular 44pt hit target. Swap the icon; toggle the badge." },
    icon("Bag", 20, "text/primary"),
  );
  const badge = icon("Heart Filled", 9, "status/danger", "Badge");
  iconButton.appendChild(badge);
  float(badge, 25, 25, { horizontal: "CENTER", vertical: "CENTER" });
  const iconButtonProps = {
    Icon: iconButton.addComponentProperty("Icon", "INSTANCE_SWAP", iconSet.Bag.id, { preferredValues: iconIds }),
    Badge: iconButton.addComponentProperty("Badge", "BOOLEAN", false),
  };
  (iconButton.findOne((n) => n.name === "Icon") as InstanceNode).componentPropertyReferences = { mainComponent: iconButtonProps.Icon };
  badge.componentPropertyReferences = { visible: iconButtonProps.Badge };

  // Segment select, nested in the search field
  const segmentLabel = text("Men", "Label/Medium", "text/primary", "Label");
  const segment = component(
    { name: "Segment Select", dir: "HORIZONTAL", gap: 6, cross: "CENTER", pad: [5, 10, 5, 6], radius: "radius/full", fill: "surface/muted" },
    box({ name: "Thumbnail", w: 22, h: 22, fill: [imagePaint("men-tee", "FIT")] }),
    segmentLabel,
    icon("Chevron Down", 16, "text/primary", "Chevron"),
  );
  const segmentProps = { Label: segment.addComponentProperty("Label", "TEXT", "Men") };
  segmentLabel.componentPropertyReferences = { characters: segmentProps.Label };

  const placeholder = size(text("What's on your list?", "Body/Regular", "text/tertiary", "Placeholder"), { w: "fill" });
  const segmentInst = segment.createInstance();
  const searchField = component(
    { name: "Search Field", dir: "HORIZONTAL", gap: 10, cross: "CENTER", pad: [0, 6, 0, 14], w: 280, h: 44, radius: "radius/full", fill: "surface/card", stroke: "border/subtle", effect: F.elevation.card, description: "Set width to Fill. Toggle the trailing segment select." },
    icon("Search", 20, "text/secondary", "Search Icon"),
    placeholder,
    segmentInst,
  );
  placeholder.textTruncation = "ENDING";
  placeholder.maxLines = 1;
  segmentInst.isExposedInstance = true;
  const searchProps = {
    Placeholder: searchField.addComponentProperty("Placeholder", "TEXT", "What's on your list?"),
    Segment: searchField.addComponentProperty("Show segment", "BOOLEAN", false),
  };
  placeholder.componentPropertyReferences = { characters: searchProps.Placeholder };
  segmentInst.componentPropertyReferences = { visible: searchProps.Segment };

  // Chip
  const chipSet = variantSet(
    "Chip",
    (["Default", "Selected"] as const).map((state) => {
      const on = state === "Selected";
      const fg: ColorToken = on ? "text/on-brand" : "text/primary";
      return component(
        {
          name: `State=${state}`, dir: "HORIZONTAL", gap: 6, cross: "CENTER", pad: [6, 12, 6, 10], radius: "radius/md",
          fill: on ? F.gradient.brand : "surface/card", stroke: on ? "brand/600" : "border/subtle", effect: on ? F.elevation.brand : undefined,
        },
        icon("Package", 16, fg, "Leading Icon"),
        text("All Products", "Label/Small", fg, "Label"),
        icon("Chevron Down", 14, fg, "Chevron"),
      );
    }),
    "Filter and category pill. Leading icon and chevron are optional.",
  );
  const chipProps = {
    Label: chipSet.addComponentProperty("Label", "TEXT", "All Products"),
    ShowIcon: chipSet.addComponentProperty("Leading icon", "BOOLEAN", true),
    Icon: chipSet.addComponentProperty("Icon", "INSTANCE_SWAP", iconSet.Package.id, { preferredValues: iconIds }),
    Chevron: chipSet.addComponentProperty("Chevron", "BOOLEAN", false),
  };
  for (const v of chipSet.children as ComponentNode[]) {
    (v.findOne((n) => n.name === "Label") as TextNode).componentPropertyReferences = { characters: chipProps.Label };
    (v.findOne((n) => n.name === "Leading Icon") as InstanceNode).componentPropertyReferences = { visible: chipProps.ShowIcon, mainComponent: chipProps.Icon };
    (v.findOne((n) => n.name === "Chevron") as InstanceNode).componentPropertyReferences = { visible: chipProps.Chevron };
  }

  // Accent button
  const buttonLabel = text("Shop Now", "Label/Small", "text/on-accent", "Label");
  const buttonIcon = icon("Basket", 16, "text/on-accent");
  const button = component(
    { name: "Button/Accent", dir: "HORIZONTAL", gap: 6, cross: "CENTER", pad: [8, 14, 8, 12], radius: "radius/md", fill: F.gradient.accent, stroke: "accent/500" },
    buttonIcon,
    buttonLabel,
  );
  const buttonProps = {
    Label: button.addComponentProperty("Label", "TEXT", "Shop Now"),
    Icon: button.addComponentProperty("Icon", "INSTANCE_SWAP", iconSet.Basket.id, { preferredValues: iconIds }),
  };
  buttonLabel.componentPropertyReferences = { characters: buttonProps.Label };
  buttonIcon.componentPropertyReferences = { mainComponent: buttonProps.Icon };

  // Pagination
  const pagination = variantSet(
    "Pagination",
    [1, 2, 3, 4].map((active) =>
      component(
        { name: `Active=${active}`, dir: "HORIZONTAL", gap: 4, cross: "CENTER" },
        ...[1, 2, 3, 4].map((i) =>
          box({ name: i === active ? "Dot/Active" : "Dot", w: 6, h: 6, radius: "radius/full", fill: i === active ? "brand/500" : "neutral/indicator" }),
        ),
      ),
    ),
    "Carousel position indicator.",
  );

  // Product card
  const cardStock = text("15 Stocks Left", "Caption/Stock", "status/stock", "Stock");
  const cardTitle = size(text("FORM Smart Swim Goggles 2", "Body/Product", "text/primary", "Title"), { w: "fill" });
  const favInst = instance({ main: favorite, props: {} });
  const priceInst = priceTag.createInstance();
  const ratingInst = rating.createInstance();
  const card = component(
    { name: "Product Card", gap: 8, pad: 8, w: 152, radius: "radius/lg", fill: "surface/card", stroke: "border/subtle", description: "Set width to Fill inside grids. Override the Media fill with the product shot." },
    box(
      { name: "Media", main: "SPACE_BETWEEN", pad: 6, w: "fill", h: 124, radius: "radius/md", fill: [solid("surface/media"), imagePaint("goggles-zone3")], clip: true },
      box({ name: "Top", dir: "HORIZONTAL", main: "MAX", w: "fill" }, favInst),
      box({ name: "Bottom", dir: "HORIZONTAL", w: "fill" }, priceInst),
    ),
    box({ name: "Details", gap: 4, pad: [0, 4, 4, 4], w: "fill" }, cardStock, ratingInst, cardTitle),
  );
  cardTitle.textAutoResize = "HEIGHT";
  cardTitle.textTruncation = "ENDING";
  cardTitle.maxLines = 2;
  for (const i of [favInst, priceInst, ratingInst]) i.isExposedInstance = true;
  const cardProps = {
    Title: card.addComponentProperty("Title", "TEXT", "FORM Smart Swim Goggles 2"),
    Stock: card.addComponentProperty("Stock", "TEXT", "15 Stocks Left"),
  };
  cardTitle.componentPropertyReferences = { characters: cardProps.Title };
  cardStock.componentPropertyReferences = { characters: cardProps.Stock };

  // Category tile
  const tileSet = variantSet(
    "Category Tile",
    (["Default", "Selected"] as const).map((state) => {
      const on = state === "Selected";
      return component(
        { name: `State=${state}`, gap: 8, cross: "CENTER", pad: [10, 6, 10, 6], w: 68, radius: "radius/lg", fill: on ? F.gradient.brand : "surface/muted", effect: on ? F.elevation.brand : undefined },
        box(
          { name: "Thumb", main: "CENTER", cross: "CENTER", w: 44, h: 44, radius: "radius/full", fill: "surface/card", clip: true },
          box({ name: "Image", w: 32, h: 32, fill: [imagePaint("cat-goggles", "FIT")] }),
        ),
        text("Goggles", "Label/Tile", on ? "text/on-brand" : "text/primary", "Label"),
      );
    }),
    "Category shortcut. Override the Image fill.",
  );
  const tileProps = { Label: tileSet.addComponentProperty("Label", "TEXT", "Goggles") };
  for (const v of tileSet.children as ComponentNode[]) {
    (v.findOne((n) => n.name === "Label") as TextNode).componentPropertyReferences = { characters: tileProps.Label };
  }

  // Tab bar
  const tabSet = variantSet(
    "Tab Item",
    (["Active", "Inactive"] as const).map((state) => {
      const on = state === "Active";
      const fg: ColorToken = on ? "brand/600" : "text/tertiary";
      const dot = box({ name: "Indicator", w: 5, h: 5, radius: "radius/full", fill: "brand/600" });
      dot.opacity = on ? 1 : 0;
      return component(
        { name: `State=${state}`, gap: 4, cross: "CENTER", w: 64 },
        dot,
        icon(on ? "Home Filled" : "Home", 24, fg),
        text("Home", "Label/Tab", fg, "Label"),
      );
    }),
    "Bottom navigation destination.",
  );
  const tabProps = {
    Label: tabSet.addComponentProperty("Label", "TEXT", "Home"),
    Icon: tabSet.addComponentProperty("Icon", "INSTANCE_SWAP", iconSet["Home Filled"].id, { preferredValues: iconIds }),
  };
  for (const v of tabSet.children as ComponentNode[]) {
    (v.findOne((n) => n.name === "Label") as TextNode).componentPropertyReferences = { characters: tabProps.Label };
    (v.findOne((n) => n.name === "Icon") as InstanceNode).componentPropertyReferences = { mainComponent: tabProps.Icon };
  }
  const tabBuilt: Built<keyof typeof tabProps> = { main: tabSet, props: tabProps };
  const tabItems = tabs.map((t, i) => {
    const inst = instance(tabBuilt, { Label: t.label, Icon: iconSet[i === 0 ? t.activeIcon : t.icon].id }, { State: i === 0 ? "Active" : "Inactive" });
    inst.name = `Tab/${t.label}`;
    return inst;
  });
  const tabBar = component(
    { name: "Tab Bar", pad: [10, 0, 0, 0], w: SCREEN.w, fill: "surface/card", effect: F.elevation.bar, description: "Pin to the bottom of the screen. Each tab is exposed; set State on the current one." },
    box({ name: "Tabs", dir: "HORIZONTAL", main: "SPACE_BETWEEN", pad: [0, 24], w: "fill" }, ...tabItems),
    size(homeIndicator.createInstance(), { w: "fill" }),
  );
  for (const i of tabItems) i.isExposedInstance = true;

  // Promo banner
  const promoTitle = text("Get 30% OFF on Swimwear!", "Heading/Promo", "text/on-brand", "Title");
  const promoSubtitle = text("Limited time offer. Shop now!", "Body/Regular", "text/on-brand", "Subtitle");
  const promoButton = button.createInstance();
  const pageInst = instance({ main: pagination, props: {} });
  const promo = component(
    { name: "Promo Banner", gap: 2, pad: [16, 16, 16, 16], w: 335, h: 150, radius: "radius/xl", fill: F.gradient.promo, clip: true, description: "Carousel slide. Override the Product image fill." },
  );
  const wave = figma.createNodeFromSvg(
    `<svg width="360" height="150" viewBox="0 0 360 150"><path d="M-10 120 C 60 40, 120 40, 180 95 S 300 150, 370 60" fill="none" stroke="white" stroke-width="26" stroke-linecap="round" stroke-opacity="0.08"/></svg>`,
  );
  wave.name = "Wave";
  const product = box({ name: "Product", w: 96, h: 118, fill: [imagePaint("shorts", "FIT")] });
  const notch = box(
    { name: "Notch", dir: "HORIZONTAL", main: "CENTER", cross: "CENTER", w: 64, h: 18, fill: "surface/page" },
    pageInst,
  );
  notch.topLeftRadius = notch.topRightRadius = 12;
  append(promo, [wave, product, promoTitle, promoSubtitle, box({ name: "Actions", pad: [14, 0, 0, 0] }, promoButton), notch]);
  float(wave, -10, 0, { horizontal: "STRETCH", vertical: "STRETCH" });
  float(product, 224, 26, { horizontal: "MAX", vertical: "MAX" });
  float(notch, (335 - 64) / 2, 150 - 18, { horizontal: "CENTER", vertical: "MAX" });
  for (const i of [promoButton, pageInst]) i.isExposedInstance = true;
  const promoProps = {
    Title: promo.addComponentProperty("Title", "TEXT", "Get 30% OFF on Swimwear!"),
    Subtitle: promo.addComponentProperty("Subtitle", "TEXT", "Limited time offer. Shop now!"),
  };
  promoTitle.componentPropertyReferences = { characters: promoProps.Title };
  promoSubtitle.componentPropertyReferences = { characters: promoProps.Subtitle };
  promoSubtitle.opacity = 0.9;

  // Cart bar
  const cartLabel = text("View your cart", "Label/Medium", "text/on-brand", "Label");
  const cartCount = text("3x", "Caption/Strong", "text/on-accent", "Count");
  const cartTotal = text("$256.00", "Price/Total", "text/on-brand", "Total");
  const cartBar = component(
    { name: "Cart Bar", dir: "HORIZONTAL", main: "SPACE_BETWEEN", cross: "CENTER", pad: [0, 20], w: 335, h: 52, radius: "radius/xl", fill: F.gradient.brand, effect: F.elevation.brand, description: "Floating cart summary. Set width to Fill." },
    box(
      { name: "Summary", dir: "HORIZONTAL", gap: 8, cross: "CENTER" },
      cartLabel,
      box({ name: "Count Pill", dir: "HORIZONTAL", pad: [2, 8], radius: "radius/full", fill: "surface/card" }, cartCount),
    ),
    cartTotal,
  );
  const cartProps = {
    Label: cartBar.addComponentProperty("Label", "TEXT", "View your cart"),
    Count: cartBar.addComponentProperty("Count", "TEXT", "3x"),
    Total: cartBar.addComponentProperty("Total", "TEXT", "$256.00"),
  };
  cartLabel.componentPropertyReferences = { characters: cartProps.Label };
  cartCount.componentPropertyReferences = { characters: cartProps.Count };
  cartTotal.componentPropertyReferences = { characters: cartProps.Total };

  return {
    icons: iconSet,
    groups: {
      Icons: Object.values(iconSet) as SceneNode[],
      "System & Media": [statusBar, homeIndicator, avatar],
      Controls: [iconButton, searchField, segment, chipSet, button, favorite, pagination],
      Commerce: [priceTag, rating, card, tileSet, promo, cartBar],
      Navigation: [tabSet, tabBar],
    },
    statusBar: { main: statusBar, props: statusProps } as Built<keyof typeof statusProps>,
    homeIndicator: { main: homeIndicator, props: {} } as Built,
    avatar: { main: avatar, props: {} } as Built,
    iconButton: { main: iconButton, props: iconButtonProps } as Built<keyof typeof iconButtonProps>,
    searchField: { main: searchField, props: searchProps } as Built<keyof typeof searchProps>,
    segment: { main: segment, props: segmentProps } as Built<keyof typeof segmentProps>,
    chip: { main: chipSet, props: chipProps } as Built<keyof typeof chipProps>,
    price: { main: priceTag, props: priceProps } as Built<keyof typeof priceProps>,
    rating: { main: rating, props: ratingProps } as Built<keyof typeof ratingProps>,
    card: { main: card, props: cardProps } as Built<keyof typeof cardProps>,
    tile: { main: tileSet, props: tileProps } as Built<keyof typeof tileProps>,
    tabBar: { main: tabBar, props: {} } as Built,
    promo: { main: promo, props: promoProps } as Built<keyof typeof promoProps>,
    cartBar: { main: cartBar, props: cartProps } as Built<keyof typeof cartProps>,
    tint,
  };
}

function layoutComponentsPage(page: PageNode, groups: Record<string, SceneNode[]>) {
  let sectionY = 0;
  for (const [title, nodes] of Object.entries(groups)) {
    const section = figma.createSection();
    section.name = title;
    page.appendChild(section);
    const gap = title === "Icons" ? 40 : 120;
    const maxRow = title === "Icons" ? 9 * 64 : 1600;
    let x = 40, y = 80, rowH = 0;
    for (const n of nodes) {
      if (x + n.width > maxRow + 40 && x > 40) {
        x = 40;
        y += rowH + gap;
        rowH = 0;
      }
      section.appendChild(n);
      n.x = x;
      n.y = y;
      x += n.width + gap;
      rowH = Math.max(rowH, n.height);
    }
    section.resizeWithoutConstraints(Math.max(maxRow, x) + 80, y + rowH + 80);
    section.x = 0;
    section.y = sectionY;
    sectionY += section.height + 120;
  }
}

// ---------- Screens ----------

function productCard(lib: Lib, p: Product, w: Size) {
  const inst = instance(lib.card, { Title: p.title, Stock: p.stock });
  inst.name = `Product Card/${p.title}`;
  const media = inst.findOne((n) => n.name === "Media") as FrameNode;
  media.fills = [solid("surface/media"), imagePaint(p.image)];
  nested(inst, "Price Tag").setProperties({ [lib.price.props.Price]: p.price });
  nested(inst, "Rating").setProperties({ [lib.rating.props.Value]: p.rating, [lib.rating.props.Count]: p.reviews });
  nested(inst, "Favorite").setProperties({ Active: p.favorite ? "True" : "False" });
  return size(inst, { w });
}

const gutter = (name: string, dir: "HORIZONTAL" | "VERTICAL", gap: number, ...children: SceneNode[]) =>
  box({ name, dir, gap, pad: [0, SCREEN.gutter], w: "fill", cross: dir === "HORIZONTAL" ? "CENTER" : "MIN", clip: dir === "HORIZONTAL" }, ...children);

function screen(name: string, ...children: SceneNode[]) {
  const s = box({ name, w: SCREEN.w, h: SCREEN.h, fill: "surface/page", clip: true }, ...children);
  s.overflowDirection = "VERTICAL";
  return s;
}

function homeScreen(lib: Lib) {
  const chips = homeChips.map((c, i) =>
    instance(lib.chip, { Label: c.label, Icon: lib.icons[c.icon].id }, { State: i === 0 ? "Selected" : "Default" }),
  );
  const filterButton = instance(lib.iconButton, { Icon: lib.icons.Sliders.id });
  lib.tint(nested(filterButton, "Icon"), "brand/500");
  const slides = [0, 1, 2].map(() => instance(lib.promo));

  const chipRow = gutter("Categories", "HORIZONTAL", 8, ...chips);
  chipRow.overflowDirection = "HORIZONTAL";
  const carousel = box({ name: "Promo Carousel", dir: "HORIZONTAL", gap: 10, main: "CENTER", w: "fill", clip: true }, ...slides);
  carousel.overflowDirection = "HORIZONTAL";
  const cards = gutter("Products", "HORIZONTAL", 12, ...featured.map((p) => productCard(lib, p, 152)));
  cards.overflowDirection = "HORIZONTAL";

  const tabBar = instance(lib.tabBar);
  const s = screen(
    "Home",
    size(instance(lib.statusBar), { w: "fill" }),
    box(
      { name: "Content", gap: 20, pad: [8, 0, 120, 0], w: "fill" },
      box(
        { name: "Header", dir: "HORIZONTAL", main: "SPACE_BETWEEN", cross: "CENTER", pad: [0, SCREEN.gutter], w: "fill" },
        box(
          { name: "User", dir: "HORIZONTAL", gap: 10, cross: "CENTER" },
          instance(lib.avatar),
          box(
            { name: "Greeting", gap: 2 },
            text("Welcome Back", "Caption/Regular", "text/secondary", "Eyebrow"),
            box(
              { name: "Name", dir: "HORIZONTAL", gap: 4, cross: "CENTER" },
              text("uix.vikram", "Title/Username", "text/primary", "Username"),
              (() => {
                const pin = lib.icons.Pin.createInstance();
                pin.resize(14, 14);
                lib.tint(pin, "status/danger");
                pin.rotation = -30;
                return pin;
              })(),
            ),
          ),
        ),
        instance(lib.iconButton, { Badge: true }),
      ),
      gutter("Search", "HORIZONTAL", 12, size(instance(lib.searchField), { w: "fill" }), filterButton),
      chipRow,
      carousel,
      box(
        { name: "Featured", gap: 12, w: "fill" },
        gutter("Section Header", "HORIZONTAL", 0, text("Featured Products", "Heading/Section", "text/primary", "Title")),
        cards,
      ),
    ),
    tabBar,
  );
  float(tabBar, 0, SCREEN.h - tabBar.height, { horizontal: "STRETCH", vertical: "MAX" });
  return s;
}

function shopScreen(lib: Lib) {
  const search = size(instance(lib.searchField, { Placeholder: "Men's Fashion", Segment: true }), { w: "fill" });
  const filters = [
    instance(lib.chip, { Label: "Filter", Icon: lib.icons.Filter.id }),
    ...filterChips.map((label) => instance(lib.chip, { Label: label, ShowIcon: false, Chevron: true })),
  ];
  const tiles = categories.map((c, i) => {
    const t = instance(lib.tile, { Label: c.label }, { State: i === 0 ? "Selected" : "Default" });
    t.name = `Category/${c.label}`;
    (t.findOne((n) => n.name === "Image") as FrameNode).fills = [imagePaint(c.image, "FIT")];
    return t;
  });
  const filterRow = gutter("Filters", "HORIZONTAL", 8, ...filters);
  const tileRow = gutter("Categories", "HORIZONTAL", 12, ...tiles);
  for (const row of [filterRow, tileRow]) row.overflowDirection = "HORIZONTAL";
  tileRow.paddingTop = tileRow.paddingBottom = 6;

  const grid = box({ name: "Product Grid", dir: "GRID", gap: 12, pad: [0, SCREEN.gutter], w: "fill" }, ...goggles.map((p) => productCard(lib, p, "fill")));

  const cart = box(
    {
      name: "Cart Dock", gap: 8, pad: [28, SCREEN.gutter, 0, SCREEN.gutter], w: SCREEN.w,
      fill: [{
        type: "GRADIENT_LINEAR",
        gradientTransform: [[0, 1, 0], [-1, 0, 1]],
        gradientStops: [
          { position: 0, color: { ...rgb(colors["surface/page"]), a: 0 } },
          { position: 0.35, color: { ...rgb(colors["surface/page"]), a: 1 } },
          { position: 1, color: { ...rgb(colors["surface/page"]), a: 1 } },
        ],
      }],
    },
    size(instance(lib.cartBar), { w: "fill" }),
    size(instance(lib.homeIndicator), { w: "fill" }),
  );
  const s = screen(
    "Shop / Goggles",
    size(instance(lib.statusBar), { w: "fill" }),
    box(
      { name: "Content", gap: 16, pad: [8, 0, 140, 0], w: "fill" },
      gutter("Top Bar", "HORIZONTAL", 10, instance(lib.iconButton, { Icon: lib.icons["Arrow Left"].id }), search),
      filterRow,
      tileRow,
      grid,
    ),
    cart,
  );
  float(cart, 0, SCREEN.h - cart.height, { horizontal: "STRETCH", vertical: "MAX" });
  // Tracks created while the grid still hugged its content default to HUG; columns must flex to share the width.
  for (const col of grid.gridColumnSizes) col.type = "FLEX";
  return s;
}

// ---------- Entry ----------

async function main() {
  await Promise.all(FONTS.map((style) => figma.loadFontAsync({ family: "Inter", style })));
  await removePrevious();
  F = buildFoundations();

  const stale = figma.root.children.filter((p) => p.name === PAGE.components || p.name === PAGE.screens);
  const componentsPage = figma.createPage();
  componentsPage.name = PAGE.components;
  const screensPage = figma.createPage();
  screensPage.name = PAGE.screens;
  await figma.setCurrentPageAsync(componentsPage);
  for (const p of stale) p.remove();

  const lib = await buildComponents();
  layoutComponentsPage(componentsPage, lib.groups);

  await figma.setCurrentPageAsync(screensPage);
  const screens = [homeScreen(lib), shopScreen(lib)];
  const section = figma.createSection();
  section.name = "Swim Shop · iOS";
  screens.forEach((s, i) => {
    section.appendChild(s);
    s.x = 80 + i * (SCREEN.w + 80);
    s.y = 80;
  });
  section.resizeWithoutConstraints(80 + screens.length * (SCREEN.w + 80), SCREEN.h + 160);
  figma.viewport.scrollAndZoomIntoView([section]);
  await Promise.all(styleWrites);

  const summary = {
    variables: Object.keys(F.color).length + F.dimension.size,
    textStyles: Object.keys(F.text).length,
    components: componentsPage.findAllWithCriteria({ types: ["COMPONENT"] }).length,
    componentSets: componentsPage.findAllWithCriteria({ types: ["COMPONENT_SET"] }).length,
    screenInstances: screensPage.findAllWithCriteria({ types: ["INSTANCE"] }).length,
  };
  figma.notify(`Swim Shop generated: ${summary.components} components, ${summary.screenInstances} instances`);
  return summary;
}

const run = main();
if (typeof IS_PLUGIN !== "undefined" && IS_PLUGIN) {
  run.then(() => figma.closePlugin(), (e: Error) => figma.closePlugin(`Failed: ${e.message}`));
}
Object.assign(globalThis, { swimShopRun: run });
