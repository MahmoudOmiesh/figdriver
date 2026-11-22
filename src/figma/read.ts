// Reads any Figma file, not only d2f output, for `d2f inspect`. Fields at their default and empty lists are left out, so the
// JSON stays small enough for an agent to read whole.
import { hexOf } from "./css";

/** A variable's value in one mode. A color is `#rrggbb`, or `#rrggbbaa` when translucent. An alias names the variable it points to. */
export type Value = string | number | boolean | { alias: string };
export type Collection = {
  name: string; id: string;
  /** Mode names, the default mode first. */
  modes: string[];
  variables: { name: string; id: string; type: VariableResolvedDataType; values: Record<string, Value>; scopes?: VariableScope[] }[];
};

const round = (v: number) => Math.round(v * 100) / 100;
const some = <T>(list: T[]) => (list.length ? list : undefined);

const colorOf = (c: RGB | RGBA, opacity = 1) => {
  const a = ("a" in c ? c.a : 1) * opacity;
  return a < 1 ? hexOf(c) + Math.round(a * 255).toString(16).padStart(2, "0") : hexOf(c);
};

/** Looks up variable and style names by id, once each. Library variables and styles resolve too. */
function names() {
  const cache = new Map<string, Promise<string | undefined>>();
  const of = (id: string, load: (id: string) => Promise<{ name: string } | null>) => {
    if (!cache.has(id)) cache.set(id, load(id).then((x) => x?.name));
    return cache.get(id)!;
  };
  return {
    variable: (id: string) => of(id, (i) => figma.variables.getVariableByIdAsync(i)),
    style: (id: string) => of(id, (i) => figma.getStyleByIdAsync(i)),
  };
}
type Names = ReturnType<typeof names>;

async function paintOf(p: Paint, name: Names) {
  const visible = p.visible === false ? false : undefined;
  if (p.type === "SOLID") {
    return { color: colorOf(p.color, p.opacity), variable: p.boundVariables?.color && (await name.variable(p.boundVariables.color.id)), visible };
  }
  return {
    type: p.type, visible, opacity: p.opacity === 1 ? undefined : p.opacity,
    stops: "gradientStops" in p ? p.gradientStops.map((s) => `${colorOf(s.color)} ${round(s.position * 100)}%`) : undefined,
    image: p.type === "IMAGE" ? p.imageHash : undefined,
  };
}
const paintsOf = (ps: readonly Paint[] | PluginAPI["mixed"], name: Names) =>
  typeof ps === "symbol" ? Promise.resolve("MIXED") : ps.length ? Promise.all(ps.map((p) => paintOf(p, name))) : Promise.resolve(undefined);

const effectOf = (e: Effect) => ({
  type: e.type, visible: e.visible ? undefined : false, color: "color" in e ? colorOf(e.color) : undefined,
  offset: "offset" in e ? [e.offset.x, e.offset.y] : undefined, radius: "radius" in e ? e.radius : undefined, spread: "spread" in e && e.spread ? e.spread : undefined,
});

const unitOf = (v: LineHeight | LetterSpacing) => ("value" in v ? `${round(v.value)}${v.unit === "PIXELS" ? "px" : "%"}` : undefined);

/** The fields bound to variables, other than paints, by variable name. */
async function boundOf(bound: Record<string, unknown> | undefined, name: Names) {
  const out: Record<string, string | undefined> = {};
  for (const [field, alias] of Object.entries(bound ?? {})) {
    if (alias && typeof alias === "object" && "id" in alias && typeof alias.id === "string") out[field] = await name.variable(alias.id);
  }
  return Object.keys(out).length ? out : undefined;
}

/** The file's pages, variables with each mode's value, styles, and components, with the ids a script needs. */
export async function inventory() {
  const name = names();
  for (const page of figma.root.children) await page.loadAsync();
  const variables = new Map((await figma.variables.getLocalVariablesAsync()).map((v) => [v.id, v]));
  const value = async (v: VariableValue): Promise<Value> =>
    typeof v !== "object" ? v : "id" in v ? { alias: (await name.variable(v.id)) ?? v.id } : "r" in v ? colorOf(v) : JSON.stringify(v);

  const collections: Collection[] = [];
  for (const c of await figma.variables.getLocalVariableCollectionsAsync()) {
    const modes = [...c.modes].sort((a, b) => Number(b.modeId === c.defaultModeId) - Number(a.modeId === c.defaultModeId));
    const vars: Collection["variables"] = [];
    for (const id of c.variableIds) {
      const v = variables.get(id);
      if (!v) continue;
      const values: Record<string, Value> = {};
      for (const m of modes) values[m.name] = await value(v.valuesByMode[m.modeId]);
      vars.push({ name: v.name, id: v.id, type: v.resolvedType, values, scopes: v.scopes.includes("ALL_SCOPES") ? undefined : v.scopes });
    }
    collections.push({ name: c.name, id: c.id, modes: modes.map((m) => m.name), variables: vars });
  }

  const text = (await figma.getLocalTextStylesAsync()).map(async (s) => ({
    name: s.name, id: s.id, family: s.fontName.family, style: s.fontName.style, size: s.fontSize,
    lineHeight: unitOf(s.lineHeight), letterSpacing: s.letterSpacing.value ? unitOf(s.letterSpacing) : undefined,
    paragraphSpacing: s.paragraphSpacing || undefined, textCase: s.textCase === "ORIGINAL" ? undefined : s.textCase,
    textDecoration: s.textDecoration === "NONE" ? undefined : s.textDecoration, variables: await boundOf(s.boundVariables, name),
  }));
  const paint = (await figma.getLocalPaintStylesAsync()).map(async (s) => ({ name: s.name, id: s.id, paints: await paintsOf(s.paints, name) }));
  const effect = (await figma.getLocalEffectStylesAsync()).map((s) => ({ name: s.name, id: s.id, effects: s.effects.map(effectOf) }));

  const pageOf = (n: BaseNode) => {
    while (n.parent && n.type !== "PAGE") n = n.parent;
    return n.name;
  };
  const components = figma.root.findAllWithCriteria({ types: ["COMPONENT_SET", "COMPONENT"] }).filter((c) => c.parent?.type !== "COMPONENT_SET").map((c) => {
    const properties = Object.entries(c.componentPropertyDefinitions).map(([key, d]) => [key, { type: d.type, default: d.defaultValue, options: d.variantOptions }]);
    return {
      name: c.name, id: c.id, page: pageOf(c), description: c.description || undefined,
      properties: properties.length ? Object.fromEntries(properties) : undefined,
      variants: c.type === "COMPONENT_SET" ? c.children.map((v) => ({ name: v.name, id: v.id })) : undefined,
    };
  });

  return {
    file: figma.root.name,
    pages: figma.root.children.map((p) => ({ name: p.name, id: p.id, children: some(p.children.map((n) => ({ name: n.name, id: n.id, type: n.type }))) })),
    collections,
    styles: { text: await Promise.all(text), paint: await Promise.all(paint), effect },
    components,
  };
}

/**
 * The nodes named by id, or the selection, as trees `depth` levels deep. An instance below a root shows its main and property
 * values, not its layers: name the instance's id to read inside it.
 */
export async function layers(ids: string[], selection: boolean, depth: number) {
  const name = names();
  const roots: BaseNode[] = selection ? [...figma.currentPage.selection] : [];
  for (const id of selection ? [] : ids) {
    const n = await figma.getNodeByIdAsync(id);
    if (!n) throw new Error(`No node with id ${id} in this file. \`d2f inspect\` lists the pages and components with their ids.`);
    roots.push(n);
  }
  if (!roots.length) throw new Error(selection ? "Nothing is selected in the open file." : "Name a node with --node <id>, or pass --selection.");

  const walk = async (n: BaseNode, level: number): Promise<Record<string, unknown>> => {
    if (n.type === "PAGE") await n.loadAsync();
    const parent = n.parent;
    const placed = !!parent && "layoutMode" in parent && parent.layoutMode !== "NONE" && !("layoutPositioning" in n && n.layoutPositioning === "ABSOLUTE");
    const o: Record<string, unknown> = { id: n.id, type: n.type, name: n.name };
    if ("visible" in n && !n.visible) o.visible = false;
    if ("width" in n) o.size = [round(n.width), round(n.height)];
    if ("x" in n && !placed) o.at = [round(n.x), round(n.y)];
    if (placed && "layoutSizingHorizontal" in n && (n.layoutSizingHorizontal !== "FIXED" || n.layoutSizingVertical !== "FIXED")) {
      o.sizing = [n.layoutSizingHorizontal, n.layoutSizingVertical];
    }
    if ("layoutMode" in n && n.layoutMode !== "NONE") {
      const padding = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map(round);
      o.layout = {
        mode: n.layoutMode,
        gap: n.layoutMode === "GRID" ? [round(n.gridRowGap), round(n.gridColumnGap)] : round(n.itemSpacing) || undefined,
        grid: n.layoutMode === "GRID" ? [n.gridRowCount, n.gridColumnCount] : undefined,
        padding: padding.some(Boolean) ? padding : undefined,
        align: n.primaryAxisAlignItems === "MIN" && n.counterAxisAlignItems === "MIN" ? undefined : [n.primaryAxisAlignItems, n.counterAxisAlignItems],
        wrap: n.layoutWrap === "WRAP" || undefined,
      };
    }
    if ("fills" in n) {
      o.fills = "fillStyleId" in n && typeof n.fillStyleId === "string" && n.fillStyleId ? await name.style(n.fillStyleId) : await paintsOf(n.fills, name);
    }
    if ("strokes" in n && n.strokes.length) {
      o.strokes = n.strokeStyleId ? await name.style(n.strokeStyleId) : await paintsOf(n.strokes, name);
      o.strokeWeight = typeof n.strokeWeight === "number" ? n.strokeWeight
        : "strokeTopWeight" in n ? [n.strokeTopWeight, n.strokeRightWeight, n.strokeBottomWeight, n.strokeLeftWeight] : "MIXED";
    }
    if ("cornerRadius" in n) {
      o.radius = typeof n.cornerRadius === "number" ? n.cornerRadius || undefined : !("topLeftRadius" in n) ? "MIXED" : [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius];
    }
    if ("opacity" in n && n.opacity < 1) o.opacity = round(n.opacity);
    if ("effects" in n && n.effects.length) o.effects = n.effectStyleId ? await name.style(n.effectStyleId) : n.effects.map(effectOf);
    if ("boundVariables" in n) o.variables = await boundOf(n.boundVariables, name);
    if ("componentPropertyReferences" in n && n.componentPropertyReferences && Object.keys(n.componentPropertyReferences).length) {
      o.references = n.componentPropertyReferences;
    }
    if (n.type === "TEXT") {
      o.text = n.characters;
      if (typeof n.textStyleId === "string") {
        o.textStyle = n.textStyleId ? await name.style(n.textStyleId) : undefined;
        if (!n.textStyleId && typeof n.fontName !== "symbol") o.font = [n.fontName.family, n.fontName.style, n.fontSize];
      } else {
        const segments = n.getStyledTextSegments(["textStyleId"]);
        o.textStyle = await Promise.all(segments.map(async (s) => [s.start, s.end, s.textStyleId ? await name.style(s.textStyleId) : null]));
      }
    }
    if (n.type === "INSTANCE") {
      const main = await n.getMainComponentAsync();
      const set = main?.parent?.type === "COMPONENT_SET" ? main.parent : null;
      o.main = main && { name: set ? `${set.name}/${main.name}` : main.name, id: main.id, remote: main.remote || undefined };
      const values = Object.entries(n.componentProperties).map(([key, p]) => [key, p.value] as const);
      if (values.length) o.properties = Object.fromEntries(values);
    }
    if ("children" in n && n.children.length) {
      if (level < depth && (n.type !== "INSTANCE" || level === 0)) o.children = await Promise.all(n.children.map((c) => walk(c, level + 1)));
      else o.childCount = n.children.length;
    }
    return o;
  };
  return Promise.all(roots.map((r) => walk(r, 0)));
}
