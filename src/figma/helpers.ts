import { textSpan, type TextTarget } from "../core/text";

// `fw` in `figwright eval` scripts: the Plugin API edits that are easy to get subtly wrong, done the way figma-api.md says.

type NodeType = BaseNode["type"];

type NodeOf<T extends NodeType> = Extract<BaseNode, { type: T }>;

type SlotContent = SceneNode | SceneNode[] | void;

type PlaceOptions = { index?: number; fillX?: boolean; fillY?: boolean; props?: Record<string, string | boolean> };

type BindOptions = { field?: "fills" | "strokes"; index?: number; force?: boolean };

const describe = (n: BaseNode) => `"${n.name}" (${n.id})`;

async function nodeOf(ref: BaseNode | string): Promise<BaseNode> {
  if (ref instanceof Object) return ref;
  const n = await figma.getNodeByIdAsync(ref);

  if (!n) throw new Error(`No node with id ${ref}.`);

  return n;
}

async function nodeOfType<T extends NodeType>(ref: BaseNode | string, ...types: T[]): Promise<NodeOf<T>> {
  const n = await nodeOf(ref);
  const isType = (x: BaseNode): x is NodeOf<T> => types.some((t) => t === x.type);

  if (!isType(n)) throw new Error(`${describe(n)} is a ${n.type}, not a ${types.join(" or ")}.`);

  return n;
}

/** Every descendant of `root` (the current page by default) that `predicate` accepts. Leaves are skipped, never called with findAll. */
async function find(root: SceneNode | PageNode | string | null | undefined, predicate: (n: SceneNode) => boolean) {
  const start = root === null || root === undefined ? figma.currentPage : await nodeOf(root);

  if (start.type === "DOCUMENT") throw new Error("Pass a page or a layer to search, not the document.");

  if (start.type === "PAGE") await start.loadAsync();
  const out: SceneNode[] = [];

  const visit = (n: SceneNode | PageNode) => {
    if (!("children" in n)) return;

    for (const child of n.children) {
      if (predicate(child)) out.push(child);
      visit(child);
    }
  };

  visit(start);

  return out;
}

/** The instance's main component, read without the deprecated `mainComponent` getter. */
async function mainOf(ref: InstanceNode | string) {
  return (await nodeOfType(ref, "INSTANCE")).getMainComponentAsync();
}

/**
 * Replaces the text `target` names (all of it by default) and keeps every other styled span: the new text takes the style of the first
 * character it replaces, or of the character before it when it only inserts.
 */
async function replaceText(ref: TextNode | string, next: string, target?: TextTarget) {
  const node = await nodeOfType(ref, "TEXT");
  const length = node.characters.length;
  const fonts = length ? node.getRangeAllFontNames(0, length) : node.fontName === figma.mixed ? [] : [node.fontName];
  await Promise.all(fonts.map((font) => figma.loadFontAsync(font)));
  const [start, end] = textSpan(node.characters, target);

  if (!length) {
    node.characters = next;

    return node.characters;
  }

  if (next) node.insertCharacters(start, next, end > start || start === 0 ? "AFTER" : "BEFORE");

  if (end > start) node.deleteCharacters(start + next.length, end + next.length);

  return node.characters;
}

/** Sets instance properties and returns each property's value afterwards. */
async function setProps(ref: InstanceNode | string, props: Record<string, string | boolean | VariableAlias>) {
  const instance = await nodeOfType(ref, "INSTANCE");
  instance.setProperties(props);

  return Object.fromEntries(Object.entries(instance.componentProperties).map(([key, p]) => [key, p.value]));
}

/**
 * Fills the instance's slot named `name` (a SLOT property key such as `Content#1:2` also works) with what `build` returns or appends,
 * after clearing it. A `null` build resets the slot to its component's content. setProperties cannot set SLOT properties.
 */
async function setSlot(
  ref: InstanceNode | string,
  name: string,
  build: ((slot: SlotNode) => SlotContent | Promise<SlotContent>) | null,
) {
  const instance = await nodeOfType(ref, "INSTANCE");
  const slots = instance.findAllWithCriteria({ types: ["SLOT"] });
  const slot = slots.find((s) => s.name === name || s.name === name.split("#")[0]);

  if (!slot)
    throw new Error(
      `${describe(instance)} has no slot named "${name}". Its slots: ${slots.map((s) => `"${s.name}"`).join(", ") || "none"}.`,
    );

  if (build === null) {
    slot.resetSlot();

    return slot;
  }

  while (slot.children.length) slot.children[0].remove();
  const made = await build(slot);

  for (const n of made === undefined ? [] : Array.isArray(made) ? made : [made])
    if (n.parent !== slot) slot.appendChild(n);

  return slot;
}

/**
 * Places an instance of the component (a set's default variant) in `parent`, at `index` or last, and only then sets FILL sizing, which
 * throws outside an auto layout parent, and `props`.
 */
async function placeInstance(
  componentRef: ComponentNode | ComponentSetNode | string,
  parentRef: BaseNode | string,
  opts: PlaceOptions = {},
) {
  const found = await nodeOfType(componentRef, "COMPONENT", "COMPONENT_SET");
  const component = found.type === "COMPONENT_SET" ? found.defaultVariant : found;
  const parent = await nodeOf(parentRef);

  if (parent.type === "DOCUMENT" || !("insertChild" in parent))
    throw new Error(`${describe(parent)} is a ${parent.type}, which cannot hold layers.`);
  const instance = component.createInstance();

  if (opts.index === undefined) parent.appendChild(instance);
  else parent.insertChild(opts.index, instance);

  if (opts.fillX) instance.layoutSizingHorizontal = "FILL";

  if (opts.fillY) instance.layoutSizingVertical = "FILL";

  if (opts.props) instance.setProperties(opts.props);

  return instance;
}

/** A node's fills or strokes, and how to replace them. */
type PaintField = { paints: readonly Paint[] | PluginAPI["mixed"]; set: (paints: Paint[]) => void };

function paintsOf(node: SceneNode, field: "fills" | "strokes"): PaintField {
  if (field === "fills" && "fills" in node)
    return {
      paints: node.fills,
      set: (p: Paint[]) => {
        node.fills = p;
      },
    };

  if (field === "strokes" && "strokes" in node)
    return {
      paints: node.strokes,
      set: (p: Paint[]) => {
        node.strokes = p;
      },
    };

  throw new Error(`${describe(node)} has no ${field}.`);
}

/**
 * Binds the paint at `index` (a new one at the end of the list) to a color variable, with the variable's resolved color as its base. Keeps
 * the paint's opacity, visibility and blend mode, and refuses translucent or non-solid paints unless `force` is set.
 */
async function bindColor(ref: SceneNode | string, variableRef: Variable | string, opts: BindOptions = {}) {
  const { field = "fills", index = 0, force = false } = opts;
  const node = await nodeOf(ref);

  if (node.type === "DOCUMENT" || node.type === "PAGE") throw new Error(`${describe(node)} is a ${node.type}.`);
  const { paints, set } = paintsOf(node, field);

  if (paints === figma.mixed) throw new Error(`${describe(node)} has mixed ${field}. Bind each text range instead.`);

  if (!Number.isInteger(index) || index < 0 || index > paints.length)
    throw new Error(`${describe(node)} has ${paints.length} ${field}, so index ${index} is out of range.`);

  const variable =
    variableRef instanceof Object ? variableRef : await figma.variables.getVariableByIdAsync(variableRef);

  if (!variable) throw new Error(`No variable with id ${String(variableRef)}.`);

  if (variable.resolvedType !== "COLOR") throw new Error(`${variable.name} is a ${variable.resolvedType} variable.`);
  const { value } = variable.resolveForConsumer(node);

  if (!(value instanceof Object) || !("r" in value))
    throw new Error(`${variable.name} does not resolve to a color for ${describe(node)}.`);
  const color = { r: value.r, g: value.g, b: value.b };
  const existing = paints[index];

  if (existing && existing.type !== "SOLID" && !force)
    throw new Error(`${field}[${index}] of ${describe(node)} is ${existing.type}. Pass force: true to replace it.`);

  if (existing?.type === "SOLID" && (existing.opacity ?? 1) < 1 && !force)
    throw new Error(
      `${field}[${index}] of ${describe(node)} is translucent (opacity ${existing.opacity}). A bound color renders opaque inside instances, so keep translucent tints raw, or pass force: true.`,
    );

  const base: SolidPaint = existing?.type === "SOLID" ? { ...existing, color } : { type: "SOLID", color };
  const next = [...paints];
  next[index] = figma.variables.setBoundVariableForPaint(base, "color", variable);
  set(next);

  return { id: node.id, field, index, variable: variable.id };
}

export const fw = {
  /** The page `eval` runs on: --page's, or the current one. */
  get page() {
    return figma.currentPage;
  },
  find,
  mainOf,
  replaceText,
  setProps,
  setSlot,
  placeInstance,
  bindColor,
};
