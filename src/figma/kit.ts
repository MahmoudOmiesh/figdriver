// Turns a Theme into Figma variables, styles and icon components, and returns the helpers that apply them.
import { rgb } from "./css";
import { own } from "./owned";

export type TextStyleSpec = { size: number; line: number; style: string; tracking?: number; case?: TextCase };
/** `color` is a color token's name, or a raw color when no token matches. */
export type ElevationSpec = { name: string; color: string | RGB; alpha: number; y: number; radius: number };
/** `svg` is the icon's key in the theme's `svgs`. */
export type IconSpec = { svg: string; filled: boolean };

/** What a page's design system holds. Keys become variable, style, and component names in Figma. */
export type Theme = {
  font: string;
  /** Hex by token name. */
  colors: Record<string, string>;
  /** Colors that point at another color variable, by name. Their hex in `colors` is the target's. */
  colorAliases: Record<string, string>;
  spacing: Record<string, number>;
  radii: Record<string, number>;
  textStyles: Record<string, TextStyleSpec>;
  elevations: Record<string, ElevationSpec>;
  icons: Record<string, IconSpec>;
  /** The color icons are drawn in until an instance recolors them: a color token's name, or a raw color when the page has no tokens. */
  iconColor: string | RGB;
  iconLibrary: string;
  svgs: Record<string, string>;
  /** Base64 bytes by image name. */
  images: Record<string, string>;
};

/** Creates the theme's variables and styles, tagged as `owner`'s, and returns helpers bound to them. Fonts must already be loaded. */
export function createKit(theme: Theme, owner: string) {
  const colorCol = own(figma.variables.createVariableCollection("Color"), owner);
  const light = colorCol.modes[0].modeId;
  colorCol.renameMode(light, "Light");
  const color: Record<string, Variable> = {};
  // Aliases go last, after the variables they point at exist.
  const colorEntries = Object.entries(theme.colors).sort(([a], [b]) => Number(a in theme.colorAliases) - Number(b in theme.colorAliases));
  for (const [name, hex] of colorEntries) {
    const v = figma.variables.createVariable(name, colorCol, "COLOR");
    const target = theme.colorAliases[name];
    v.setValueForMode(light, target ? figma.variables.createVariableAlias(color[target]) : { ...rgb(hex), a: 1 });
    color[name] = v;
  }

  let dimCol: VariableCollection | undefined;
  /** Created on first use, so a theme without spacing or radii gets no empty collection. */
  const dimensions = () => {
    if (!dimCol) {
      dimCol = own(figma.variables.createVariableCollection("Dimension"), owner);
      dimCol.renameMode(dimCol.modes[0].modeId, "Default");
    }
    return dimCol;
  };
  /** Dimension variables by the value they hold. */
  const dimension = (entries: Record<string, number>, scopes: VariableScope[]) =>
    new Map(Object.entries(entries).map(([name, value]) => {
      const col = dimensions();
      const v = figma.variables.createVariable(name, col, "FLOAT");
      v.setValueForMode(col.modes[0].modeId, value);
      v.scopes = scopes;
      return [value, v];
    }));
  const spaceByValue = dimension(theme.spacing, ["GAP"]);
  const radiusByValue = dimension(theme.radii, ["CORNER_RADIUS"]);

  const textStyles: Record<string, TextStyle> = {};
  for (const [name, t] of Object.entries(theme.textStyles)) {
    const s = own(figma.createTextStyle(), owner);
    s.name = name;
    s.fontName = { family: theme.font, style: t.style };
    s.fontSize = t.size;
    s.lineHeight = { unit: "PIXELS", value: t.line };
    s.letterSpacing = { unit: "PERCENT", value: t.tracking ?? 0 };
    if (t.case) s.textCase = t.case;
    textStyles[name] = s;
  }

  const elevation: Record<string, EffectStyle> = {};
  for (const [key, e] of Object.entries(theme.elevations)) {
    const s = own(figma.createEffectStyle(), owner);
    s.name = e.name;
    const base = typeof e.color === "string" ? rgb(theme.colors[e.color]) : e.color;
    s.effects = [{ type: "DROP_SHADOW", color: { ...base, a: e.alpha }, offset: { x: 0, y: e.y }, radius: e.radius, spread: 0, visible: true, blendMode: "NORMAL", showShadowBehindNode: false }];
    elevation[key] = s;
  }

  /** A paint bound to a color token's variable. */
  const solid = (token: string): SolidPaint =>
    figma.variables.setBoundVariableForPaint({ type: "SOLID", color: rgb(theme.colors[token]), opacity: 1 }, "color", color[token]);

  const imageHashes = new Map<string, string>();
  function imagePaint(name: string, scaleMode: ImagePaint["scaleMode"]): ImagePaint {
    let hash = imageHashes.get(name);
    if (!hash) {
      hash = figma.createImage(figma.base64Decode(theme.images[name])).hash;
      imageHashes.set(name, hash);
    }
    return { type: "IMAGE", imageHash: hash, scaleMode };
  }

  /** Binds a padding or gap to the spacing variable that holds its value, when there is one. */
  function bindSpace(node: FrameNode | ComponentNode, field: VariableBindableNodeField, value: number) {
    const v = spaceByValue.get(value);
    if (v) node.setBoundVariable(field, v);
  }

  /** Binds each corner to the radius variable whose value it already has. */
  function bindRadius(node: FrameNode | ComponentNode | RectangleNode | InstanceNode) {
    for (const corner of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"] as const) {
      const v = radiusByValue.get(node[corner]);
      if (v) node.setBoundVariable(corner, v);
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

  /** One component per icon, by name. Each is a frame holding a single flattened "Vector", so recolors survive instance swaps. */
  function buildIcons() {
    const components: Record<string, ComponentNode> = {};
    const iconPaint: SolidPaint = typeof theme.iconColor === "string" ? solid(theme.iconColor) : { type: "SOLID", color: theme.iconColor };
    for (const [name, def] of Object.entries(theme.icons)) {
      const svg = figma.createNodeFromSvg(theme.svgs[def.svg]);
      const vector = figma.flatten(svg.children, svg);
      vector.name = "Vector";
      vector.constraints = { horizontal: "SCALE", vertical: "SCALE" };
      vector.strokes = def.filled ? [] : [iconPaint];
      vector.fills = def.filled ? [iconPaint] : [];
      const c = figma.createComponentFromNode(svg);
      c.name = `Icon/${name}`;
      c.fills = [];
      c.description = `${theme.iconLibrary} "${def.svg}". Recolor the Vector layer; swap via instance swap.`;
      components[name] = c;
    }
    return components;
  }

  return {
    textStyles, elevation, solid, imagePaint, bindSpace, bindRadius, variantSet, buildIcons,
    variableCount: Object.keys(color).length + spaceByValue.size + radiusByValue.size,
    textStyleCount: Object.keys(textStyles).length,
  };
}
