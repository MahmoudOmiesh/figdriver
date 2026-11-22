// On a replace, moves what uses the old output's parts onto the new build's parts of the same name, so removing it breaks nothing.
import { read, type ownedItems } from "./owned";
import type { Use } from "../core/rerun";

type Items = Awaited<ReturnType<typeof ownedItems>>;

type Part = ComponentNode | FrameNode | Variable | PaintStyle | TextStyle | EffectStyle;

type Style = PaintStyle | TextStyle | EffectStyle | GridStyle;

type Place = { node?: SceneNode; where: string };

type Move = Use & Place & { apply(to: Part): void | Promise<void> };

const componentKey = (c: ComponentNode) =>
  `component:${c.parent?.type === "COMPONENT_SET" ? `${c.parent.name}/` : ""}${c.name}`;

/** Each component, screen (a frame directly in a section), variable and style in `items`, keyed to match the same part of another build. */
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
      for (const c of x.findAllWithCriteria({ types: ["COMPONENT"] })) parts.push([componentKey(c), c]);

      if (x.type === "SECTION") for (const f of x.children) if (f.type === "FRAME") parts.push([`screen:${f.name}`, f]);
    }
  }

  return parts;
}

const MOVABLE = new Set(["fills", "strokes", "effects", "textRangeFills"]);

function rebind(n: SceneNode, field: string, from: string, to: Variable) {
  const paint = (p: Paint) =>
    p.type === "SOLID" && p.boundVariables?.color?.id === from
      ? figma.variables.setBoundVariableForPaint(p, "color", to)
      : p;

  if (field === "fills" && "fills" in n && n.fills !== figma.mixed) n.fills = n.fills.map(paint);
  else if (field === "strokes" && "strokes" in n) n.strokes = n.strokes.map(paint);
  else if (field === "effects" && "effects" in n) {
    n.effects = n.effects.map((e) =>
      Object.entries<VariableAlias | undefined>(("boundVariables" in e && e.boundVariables) || {}).reduce(
        (out, [f, alias]) =>
          alias?.id === from
            ? // SAFETY: the keys of an effect's boundVariables are the effect fields it binds.
              figma.variables.setBoundVariableForEffect(out, f as VariableBindableEffectField, to)
            : out,
        e,
      ),
    );
  } else if (field === "textRangeFills" && n.type === "TEXT")
    for (const s of n.getStyledTextSegments(["fills"])) n.setRangeFills(s.start, s.end, s.fills.map(paint));
  else {
    // SAFETY: every other key of a node's boundVariables names a field it binds one variable to.
    n.setBoundVariable(field as VariableBindableNodeField, to);
  }
}

type Path = (string | number)[];

type Json = string | number | boolean | null | undefined | Json[] | { readonly [key: string]: Json };

export function aliasesIn(value: Json, path: Path = []): { path: Path; id: string }[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => aliasesIn(v, [...path, i]));

  if (!(value instanceof Object)) return [];
  const { type, id } = value;

  if (type === "VARIABLE_ALIAS" && id === String(id)) return [{ path, id }];

  return Object.entries(value).flatMap(([key, v]) => aliasesIn(v, [...path, key]));
}

// The aliases rebindAlias can point at another variable. Any other, such as a gradient stop's, cannot move.

const MOVABLE_ALIASES = [
  /^valuesByMode\/[^/]+$/,
  /^boundVariables\/\w+$/,
  /^paints\/\d+\/boundVariables\/color$/,
  /^(effects|layoutGrids)\/\d+\/boundVariables\/\w+$/,
];

export const movableAlias = (path: Path) => MOVABLE_ALIASES.some((r) => r.test(path.join("/")));

/** `path` is one `movableAlias` accepts. */
function rebindAlias(x: Variable | Style, [, at, , key]: Path, to: Variable) {
  const replace = <T>(list: readonly T[], f: (item: T) => T) => list.map((item, i) => (i === at ? f(item) : item));

  if ("valuesByMode" in x) x.setValueForMode(String(at), figma.variables.createVariableAlias(to));
  else if (x.type === "TEXT") {
    // SAFETY: the path is boundVariables/<field>, and a text style's boundVariables is keyed by the text fields it binds.
    x.setBoundVariable(at as VariableBindableTextField, to);
  } else if (x.type === "PAINT")
    // SAFETY: the path is paints/<i>/boundVariables/color, and only a solid paint binds its color there.
    x.paints = replace(x.paints, (p) => figma.variables.setBoundVariableForPaint(p as SolidPaint, "color", to));
  else if (x.type === "EFFECT")
    x.effects = replace(x.effects, (e) =>
      // SAFETY: the path is effects/<i>/boundVariables/<key>, and an effect's boundVariables is keyed by the fields it binds.
      figma.variables.setBoundVariableForEffect(e, key as VariableBindableEffectField, to),
    );
  else if (x.type === "GRID")
    x.layoutGrids = replace(x.layoutGrids, (g) =>
      // SAFETY: the path is layoutGrids/<i>/boundVariables/<key>, and a grid's boundVariables is keyed by the fields it binds.
      figma.variables.setBoundVariableForLayoutGrid(g, key as VariableBindableLayoutGridField, to),
    );
}

const retarget = (reactions: readonly Reaction[], from: string, to: string): Reaction[] =>
  reactions.map((r) => ({
    trigger: r.trigger,
    actions: r.actions?.map((a) => (a.type === "NODE" && a.destinationId === from ? { ...a, destinationId: to } : a)),
  }));

/**
 * Every use of `old`'s parts outside `old` and the `skip` pages, with how to move it to a counterpart. A prototype link or flow into
 * `old` can move only when it leads to a screen.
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
  const at = (n: SceneNode): Place => ({ node: n, where: where(n) });

  const add = (place: Place, id: string, apply: Move["apply"], movable = true) => {
    const key = keyOf.get(id)!;
    const kind = key.slice(0, key.indexOf(":"));
    moves.push({ ...place, apply, what: `${kind} "${key.slice(kind.length + 1)}"`, key: movable ? key : null });
  };

  const oldIds = new Set(old.map((x) => x.id));

  const inOld = (n: BaseNode) => {
    for (let p: BaseNode | null = n; p; p = p.parent) if (oldIds.has(p.id)) return true;

    return false;
  };

  const link = async (place: Place, id: string, apply: Move["apply"]) => {
    if (keyOf.has(id)) return add(place, id, apply);
    const dest = await figma.getNodeByIdAsync(id);

    if (dest && inOld(dest)) moves.push({ ...place, apply, what: `the layer "${dest.name}"`, key: null });
  };

  for (const [, part] of parts) {
    if (!("getInstancesAsync" in part)) continue;

    for (const inst of await part.getInstancesAsync())
      if (outside(inst)) {
        // SAFETY: a component's key starts "component:", which only components have, so its counterpart is a component.
        add(at(inst), part.id, (to) => inst.swapComponent(to as ComponentNode));
      }
  }

  await figma.loadAllPagesAsync();

  for (const page of figma.root.children) {
    if (excluded.has(page.id)) continue;

    for (const n of page.findAll((d) => outside(d))) {
      for (const [field, bound] of Object.entries(n.boundVariables ?? {})) {
        const aliases: VariableAlias[] = Array.isArray(bound)
          ? bound
          : field === "componentProperties"
            ? Object.values(bound)
            : // SAFETY: Figma binds a field to one alias or a list of them. componentProperties, the one map of bindings, is handled above.
              [bound as VariableAlias];

        const movable = MOVABLE.has(field) || !(Array.isArray(bound) || field === "componentProperties");

        for (const a of aliases)
          if (keyOf.has(a.id)) {
            // SAFETY: the id is a variable's, so its key starts "variable:", which only variables have.
            add(at(n), a.id, (to) => rebind(n, field, a.id, to as Variable), movable);
          }
      }

      if (n.type === "TEXT") {
        for (const s of n.getStyledTextSegments(["textStyleId", "fillStyleId"])) {
          if (keyOf.has(s.textStyleId))
            add(at(n), s.textStyleId, (to) => n.setRangeTextStyleIdAsync(s.start, s.end, to.id));

          if (keyOf.has(s.fillStyleId))
            add(at(n), s.fillStyleId, (to) => n.setRangeFillStyleIdAsync(s.start, s.end, to.id));
        }
      } else if ("fillStyleId" in n && n.fillStyleId !== figma.mixed && keyOf.has(n.fillStyleId))
        add(at(n), n.fillStyleId, (to) => n.setFillStyleIdAsync(to.id));

      if ("strokeStyleId" in n && keyOf.has(n.strokeStyleId))
        add(at(n), n.strokeStyleId, (to) => n.setStrokeStyleIdAsync(to.id));

      if ("effectStyleId" in n && keyOf.has(n.effectStyleId))
        add(at(n), n.effectStyleId, (to) => n.setEffectStyleIdAsync(to.id));

      if (!("reactions" in n)) continue;

      for (const r of n.reactions) {
        for (const a of r.actions ?? []) {
          const from = a.type === "NODE" && a.destinationId;

          if (from) await link(at(n), from, (to) => n.setReactionsAsync(retarget(n.reactions, from, to.id)));
        }
      }
    }

    for (const f of page.flowStartingPoints) {
      const start = await figma.getNodeByIdAsync(f.nodeId);

      // A flow a run started belongs to that run's output, and goes with it.
      if (!start || read(start, "flow") === f.name) continue;
      await link({ where: `Flow "${f.name}" on page "${page.name}"` }, f.nodeId, (to) => {
        page.flowStartingPoints = page.flowStartingPoints.map((x) =>
          x.nodeId === f.nodeId && x.name === f.name ? { ...x, nodeId: to.id } : x,
        );
      });
    }
  }

  const collection = new Map((await figma.variables.getLocalVariableCollectionsAsync()).map((c) => [c.id, c.name]));

  const styles: Style[] = [
    ...(await figma.getLocalTextStylesAsync()),
    ...(await figma.getLocalPaintStylesAsync()),
    ...(await figma.getLocalEffectStylesAsync()),
    ...(await figma.getLocalGridStylesAsync()),
  ];

  const holders: [Variable | Style, string, object][] = [
    ...(await figma.variables.getLocalVariablesAsync()).flatMap((v): [Variable, string, object][] =>
      excluded.has(v.variableCollectionId)
        ? []
        : [[v, `Variable "${collection.get(v.variableCollectionId)}/${v.name}"`, { valuesByMode: v.valuesByMode }]],
    ),
    ...styles.flatMap((s): [Style, string, object][] =>
      excluded.has(s.id)
        ? []
        : [
            [
              s,
              `Style "${s.name}"`,
              s.type === "TEXT"
                ? { boundVariables: s.boundVariables }
                : s.type === "PAINT"
                  ? { paints: s.paints }
                  : s.type === "EFFECT"
                    ? { effects: s.effects }
                    : { layoutGrids: s.layoutGrids },
            ],
          ],
    ),
  ];

  for (const [x, label, data] of holders) {
    // Walked as JSON, so the walk reads plain objects and arrays of this realm.
    for (const { path, id } of aliasesIn(JSON.parse(JSON.stringify(data))))
      if (keyOf.has(id)) {
        // SAFETY: an alias holds a variable's id, whose key starts "variable:", which only variables have.
        add({ where: label }, id, (to) => rebindAlias(x, path, to as Variable), movableAlias(path));
      }
  }

  return moves;
}

/**
 * Moves each use of `old`'s parts of the given `kinds`, such as "component" or "screen", to `fresh`'s part with the same key, which a
 * replace makes sure is unique. `moved` runs after each move, so `bun run e2e` can fail a migration part way.
 */
export async function migrate(
  old: Items,
  fresh: Items,
  skip: PageNode[],
  kinds: string[],
  moved?: () => void | Promise<void>,
) {
  const to = new Map(await partsOf(fresh));

  const apply = async (moves: Move[], components: boolean) => {
    for (const m of moves) {
      const kind = m.key?.slice(0, m.key.indexOf(":"));

      if (
        m.key &&
        kind &&
        kinds.includes(kind) &&
        (kind === "component") === components &&
        !m.node?.removed &&
        to.has(m.key)
      ) {
        await m.apply(to.get(m.key)!);
        await moved?.();
      }
    }
  };

  if (kinds.includes("component")) await apply(await usesOf(old, skip), true);
  // Scanned again after the swaps: an instance's carried-over overrides can still use the old variables and styles.
  await apply(await usesOf(old, skip), false);
}
