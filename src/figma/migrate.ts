// On a replace, layers outside the old output that use its components, variables or styles, or link to its screens, move to the
// new build's parts of the same name, so removing the old output breaks nothing a person made from it.
import { read, type ownedItems } from "./owned";
import { aliasesIn, movableAlias, type Path, type Use } from "./rerun";

type Items = Awaited<ReturnType<typeof ownedItems>>;
type Part = ComponentNode | FrameNode | Variable | PaintStyle | TextStyle | EffectStyle;
type Style = PaintStyle | TextStyle | EffectStyle | GridStyle;
type Move = Use & { node?: SceneNode; apply(to: Part): unknown };

const componentKey = (c: ComponentNode) => `component:${c.parent?.type === "COMPONENT_SET" ? `${c.parent.name}/` : ""}${c.name}`;

/**
 * Each component, screen, variable and style `items` hold, with the key the same part of another build has. Two parts can share a key.
 * A screen is a frame directly in a section.
 */
export async function partsOf(items: Items) {
  const parts: [string, Part][] = [];
  for (const x of items) {
    if ("variableIds" in x) {
      for (const id of x.variableIds) {
        const v = await figma.variables.getVariableByIdAsync(id);
        if (v) parts.push([`variable:${x.name}/${v.name}`, v]);
      }
    } else if ("getStyleConsumersAsync" in x) parts.push([`style:${x.type}/${x.name}`, x]);
    else if ("findAll" in x) {
      for (const c of x.findAll((n) => n.type === "COMPONENT") as ComponentNode[]) parts.push([componentKey(c), c]);
      if (x.type === "SECTION") for (const f of x.children) if (f.type === "FRAME") parts.push([`screen:${f.name}`, f]);
    }
  }
  return parts;
}

const MOVABLE = new Set(["fills", "strokes", "effects", "textRangeFills"]);

function rebind(n: SceneNode, field: string, from: string, to: Variable) {
  const paint = (p: Paint) => (p.type === "SOLID" && p.boundVariables?.color?.id === from ? figma.variables.setBoundVariableForPaint(p, "color", to) : p);
  if (field === "fills" && "fills" in n && n.fills !== figma.mixed) n.fills = n.fills.map(paint);
  else if (field === "strokes" && "strokes" in n) n.strokes = n.strokes.map(paint);
  else if (field === "effects" && "effects" in n) {
    n.effects = n.effects.map((e) => Object.entries<VariableAlias | undefined>(("boundVariables" in e && e.boundVariables) || {}).reduce((out, [f, alias]) =>
      alias?.id === from ? figma.variables.setBoundVariableForEffect(out, f as VariableBindableEffectField, to) : out, e));
  } else if (field === "textRangeFills" && n.type === "TEXT") for (const s of n.getStyledTextSegments(["fills"])) n.setRangeFills(s.start, s.end, s.fills.map(paint));
  else n.setBoundVariable(field as VariableBindableNodeField, to);
}

/** Points the alias at `path`, which `movableAlias` accepts, at `to`. */
function rebindAlias(x: Variable | Style, [field, at, , key]: Path, to: Variable) {
  const replace = <T>(list: readonly T[], f: (item: T) => T) => list.map((item, i) => (i === at ? f(item) : item));
  if ("valuesByMode" in x) x.setValueForMode(String(at), figma.variables.createVariableAlias(to));
  else if (x.type === "TEXT") x.setBoundVariable(at as VariableBindableTextField, to);
  else if (x.type === "PAINT") x.paints = replace(x.paints, (p) => figma.variables.setBoundVariableForPaint(p as SolidPaint, "color", to));
  else if (x.type === "EFFECT") x.effects = replace(x.effects, (e) => figma.variables.setBoundVariableForEffect(e, key as VariableBindableEffectField, to));
  else if (x.type === "GRID") x.layoutGrids = replace(x.layoutGrids, (g) => figma.variables.setBoundVariableForLayoutGrid(g, key as VariableBindableLayoutGridField, to));
}

/** The same reactions with every action that navigates to `from` sent to `to` instead. */
const retarget = (reactions: readonly Reaction[], from: string, to: string): Reaction[] =>
  reactions.map((r) => ({ trigger: r.trigger, actions: r.actions?.map((a) => (a.type === "NODE" && a.destinationId === from ? { ...a, destinationId: to } : a)) }));

/**
 * Every use of `old`'s parts by a layer, variable, style or prototype flow outside `old`'s nodes and the pages in `skip`, with how to
 * move it to a counterpart. A prototype link or flow into `old` has one only when it leads to a screen.
 */
export async function usesOf(old: Items, skip: PageNode[]) {
  const parts = await partsOf(old);
  const keyOf = new Map(parts.map(([key, part]) => [part.id, key]));
  const excluded = new Set([...old, ...skip].map((x) => x.id));
  const outside = (n: BaseNode) => {
    for (let p: BaseNode | null = n; p; p = p.parent) if (excluded.has(p.id)) return false;
    return true;
  };
  const where = (n: BaseNode) => {
    const names: string[] = [];
    for (let p: BaseNode | null = n; p && p.type !== "DOCUMENT"; p = p.parent) names.unshift(p.name);
    return names.join(" › ");
  };
  const moves: Move[] = [];
  const located = (at: SceneNode | string) => (typeof at === "string" ? { where: at } : { node: at, where: where(at) });
  const add = (at: SceneNode | string, id: string, apply: Move["apply"], movable = true) => {
    const key = keyOf.get(id)!;
    const kind = key.slice(0, key.indexOf(":"));
    moves.push({ ...located(at), apply, what: `${kind} "${key.slice(kind.length + 1)}"`, key: movable ? key : null });
  };
  const oldIds = new Set(old.map((x) => x.id));
  const inOld = (n: BaseNode) => {
    for (let p: BaseNode | null = n; p; p = p.parent) if (oldIds.has(p.id)) return true;
    return false;
  };
  /** A link from `at` to the node `id`: movable when it is a screen of `old`, and a blocker when it is another layer of it. */
  const link = async (at: SceneNode | string, id: string, apply: Move["apply"]) => {
    if (keyOf.has(id)) return add(at, id, apply);
    const dest = await figma.getNodeByIdAsync(id);
    if (dest && inOld(dest)) moves.push({ ...located(at), apply, what: `the layer "${dest.name}"`, key: null });
  };

  for (const [, part] of parts) {
    if (!("getInstancesAsync" in part)) continue;
    for (const inst of await part.getInstancesAsync()) if (outside(inst)) add(inst, part.id, (to) => inst.swapComponent(to as ComponentNode));
  }
  await figma.loadAllPagesAsync();
  for (const page of figma.root.children) {
    if (excluded.has(page.id)) continue;
    for (const n of page.findAll((d) => outside(d))) {
      for (const [field, bound] of Object.entries(n.boundVariables ?? {})) {
        const aliases: VariableAlias[] = Array.isArray(bound) ? bound : "id" in bound && typeof bound.id === "string" ? [bound as VariableAlias] : Object.values(bound);
        const movable = MOVABLE.has(field) || !(Array.isArray(bound) || field === "componentProperties");
        for (const a of aliases) if (keyOf.has(a.id)) add(n, a.id, (to) => rebind(n, field, a.id, to as Variable), movable);
      }
      if (n.type === "TEXT") {
        for (const s of n.getStyledTextSegments(["textStyleId", "fillStyleId"])) {
          if (keyOf.has(s.textStyleId)) add(n, s.textStyleId, (to) => n.setRangeTextStyleIdAsync(s.start, s.end, to.id));
          if (keyOf.has(s.fillStyleId)) add(n, s.fillStyleId, (to) => n.setRangeFillStyleIdAsync(s.start, s.end, to.id));
        }
      } else if ("fillStyleId" in n && typeof n.fillStyleId === "string" && keyOf.has(n.fillStyleId)) add(n, n.fillStyleId, (to) => n.setFillStyleIdAsync(to.id));
      if ("strokeStyleId" in n && keyOf.has(n.strokeStyleId)) add(n, n.strokeStyleId, (to) => n.setStrokeStyleIdAsync(to.id));
      if ("effectStyleId" in n && keyOf.has(n.effectStyleId)) add(n, n.effectStyleId, (to) => n.setEffectStyleIdAsync(to.id));
      if (!("reactions" in n)) continue;
      for (const r of n.reactions) {
        for (const a of r.actions ?? []) {
          const from = a.type === "NODE" && a.destinationId;
          if (from) await link(n, from, (to) => n.setReactionsAsync(retarget(n.reactions, from, to.id)));
        }
      }
    }
    for (const f of page.flowStartingPoints) {
      const start = await figma.getNodeByIdAsync(f.nodeId);
      // A flow a run started belongs to that run's output, and goes with it.
      if (!start || read(start, "flow") === f.name) continue;
      await link(`Flow "${f.name}" on page "${page.name}"`, f.nodeId, (to) => {
        page.flowStartingPoints = page.flowStartingPoints.map((x) => (x.nodeId === f.nodeId && x.name === f.name ? { ...x, nodeId: to.id } : x));
      });
    }
  }
  const collection = new Map((await figma.variables.getLocalVariableCollectionsAsync()).map((c) => [c.id, c.name]));
  const styles: Style[] = [...(await figma.getLocalTextStylesAsync()), ...(await figma.getLocalPaintStylesAsync()), ...(await figma.getLocalEffectStylesAsync()), ...(await figma.getLocalGridStylesAsync())];
  const holders: [Variable | Style, string, unknown][] = [
    ...(await figma.variables.getLocalVariablesAsync()).filter((v) => !excluded.has(v.variableCollectionId))
      .map((v): [Variable, string, unknown] => [v, `Variable "${collection.get(v.variableCollectionId)}/${v.name}"`, { valuesByMode: v.valuesByMode }]),
    ...styles.filter((s) => !excluded.has(s.id)).map((s): [Style, string, unknown] => [s, `Style "${s.name}"`,
      s.type === "TEXT" ? { boundVariables: s.boundVariables } : s.type === "PAINT" ? { paints: s.paints } : s.type === "EFFECT" ? { effects: s.effects } : { layoutGrids: s.layoutGrids }]),
  ];
  for (const [x, label, data] of holders) {
    for (const { path, id } of aliasesIn(data)) if (keyOf.has(id)) add(label, id, (to) => rebindAlias(x, path, to as Variable), movableAlias(path));
  }
  return moves;
}

/**
 * Moves every use outside `old` of its parts of the `kinds` given, such as "component" or "screen", to the part of `fresh` with the
 * same key, which a replace makes sure is the only one. `moved` is called after each move, so `bun run e2e` can fail a migration part way.
 */
export async function migrate(old: Items, fresh: Items, skip: PageNode[], kinds: string[], moved?: () => unknown) {
  const to = new Map(await partsOf(fresh));
  const apply = async (moves: Move[], components: boolean) => {
    for (const m of moves) {
      const kind = m.key?.slice(0, m.key.indexOf(":"));
      if (m.key && kind && kinds.includes(kind) && (kind === "component") === components && !m.node?.removed && to.has(m.key)) {
        await m.apply(to.get(m.key)!);
        await moved?.();
      }
    }
  };
  if (kinds.includes("component")) await apply(await usesOf(old, skip), true);
  // A swap replaces the instance's layers, and the overrides it carries over can still use the old variables and styles.
  await apply(await usesOf(old, skip), false);
}
