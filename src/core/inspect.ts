import { fnv1a } from "./naming";
import type {
  ActiveUserRef,
  ColorProfile,
  CompactInspect,
  CompactStyleValue,
  InspectOptions,
  Layer,
  PaintSummary,
  SectionPlanEntry,
  StyleDiff,
  TextOverride,
} from "./protocol";

export const SNAPSHOT_OPTIONS: InspectOptions = {
  expandInstances: true,
  snapshot: true,
  include: ["text-runs", "variables", "prototype", "grids", "vectors"],
};

const DEFAULT_COMPACT_BUDGET_BYTES = 48 * 1024;

export function shellArgument(value: string) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

export function otherUsers(me: ActiveUserRef | null, active: readonly ActiveUserRef[] | null): string[] | null {
  if (!active) return null;
  const out: string[] = [];

  for (const user of active) {
    if (me && user.sessionId === me.sessionId) continue;
    out.push(me && me.id !== null && user.id === me.id ? `${user.name} (another session)` : user.name);
  }

  return out;
}

function stableJson(value: CompactStyleValue | string | number | boolean | null | undefined): string {
  return JSON.stringify(value, (_k, v) => {
    if (v !== null && Object(v) === v && !Array.isArray(v)) {
      const sorted: Record<string, string | number | boolean | null | undefined> = {};

      for (const key of Object.keys(v).sort()) sorted[key] = v[key];

      return sorted;
    }

    return v;
  });
}

export function countSubtreeNodes(layer: Layer): number {
  let count = 1;

  if (layer.children) {
    for (const child of layer.children) count += countSubtreeNodes(child);
  } else if (layer.childCount) {
    count += layer.childCount;
  }

  return count;
}

export function sectionPlanOf(layers: readonly Layer[]): SectionPlanEntry[] {
  let candidates = layers;

  while (candidates.length === 1 && candidates[0].children && candidates[0].children.length > 0) {
    candidates = candidates[0].children;
  }

  return candidates.map((node) => ({
    id: node.id,
    name: node.name,
    type: node.type,
    size: node.size,
    nodes: countSubtreeNodes(node),
  }));
}

type StyleKind = "fill" | "stroke" | "effect" | "font";

type StyleRef = { kind: StyleKind; raw: string; value: CompactStyleValue };

function collectStyles(layer: Layer, counts: Map<string, { ref: StyleRef; count: number }>) {
  const record = (kind: StyleKind, value: CompactStyleValue) => {
    const raw = `${kind}:${stableJson(value)}`;
    const existing = counts.get(raw);

    if (existing) existing.count++;
    else counts.set(raw, { ref: { kind, raw, value }, count: 1 });
  };

  if (Array.isArray(layer.fills)) record("fill", layer.fills);

  if (Array.isArray(layer.strokes)) record("stroke", layer.strokes);

  if (Array.isArray(layer.effects)) record("effect", layer.effects);

  if (Array.isArray(layer.font)) record("font", layer.font);

  if (layer.styleDiffs) {
    for (const diff of layer.styleDiffs) {
      if (Array.isArray(diff.fills)) record("fill", diff.fills);

      if (Array.isArray(diff.strokes)) record("stroke", diff.strokes);
    }
  }

  if (layer.children) {
    for (const child of layer.children) collectStyles(child, counts);
  }
}

function assignStyleIds(counts: Map<string, { ref: StyleRef; count: number }>) {
  const ids = new Map<string, string>();
  const styles: Record<string, CompactStyleValue> = {};
  const taken = new Set<string>();

  for (const [key, { ref, count }] of counts) {
    if (count < 2) continue;
    const base = `${ref.kind}_${fnv1a(ref.raw).padStart(8, "0").slice(0, 6)}`;
    let id = base;

    for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
    taken.add(id);
    ids.set(key, id);
    styles[id] = ref.value;
  }

  return { ids, styles };
}

function replaceStyleField<T extends CompactStyleValue>(
  kind: StyleKind,
  value: string | T | undefined,
  ids: ReadonlyMap<string, string>,
): string | T | undefined {
  return Array.isArray(value) ? (ids.get(`${kind}:${stableJson(value)}`) ?? value) : value;
}

function replaceStyles(layer: Layer, ids: ReadonlyMap<string, string>): Layer {
  return {
    ...layer,
    fills: replaceStyleField("fill", layer.fills, ids),
    strokes: replaceStyleField("stroke", layer.strokes, ids),
    effects: replaceStyleField("effect", layer.effects, ids),
    font: replaceStyleField("font", layer.font, ids),
    styleDiffs: layer.styleDiffs?.map((diff) => ({
      ...diff,
      fills: replaceStyleField("fill", diff.fills, ids),
      strokes: replaceStyleField("stroke", diff.strokes, ids),
    })),
    children: layer.children?.map((child) => replaceStyles(child, ids)),
  };
}

export function stripAppearance(layer: Layer): Layer {
  const {
    fills: _fills,
    strokes: _strokes,
    strokeWeight: _strokeWeight,
    radius: _radius,
    opacity: _opacity,
    effects: _effects,
    variables: _variables,
    references: _references,
    textStyle: _textStyle,
    font: _font,
    runs: _runs,
    blendMode: _blendMode,
    dashPattern: _dashPattern,
    strokeAlign: _strokeAlign,
    vectorPaths: _vectorPaths,
    styleDiffs: _styleDiffs,
    children,
    ...structural
  } = layer;

  return children ? { ...structural, children: children.map(stripAppearance) } : structural;
}

function utf8Bytes(s: string): number {
  let bytes = 0;

  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);

    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }

  return bytes;
}

const byteSize = (value: CompactInspect) => utf8Bytes(JSON.stringify(value));

export type InstanceDescendant = {
  path: string;
  name: string;
  visible?: false;
  opacity?: number;
  fills?: string | PaintSummary[];
  strokes?: string | PaintSummary[];
  text?: string;
};

export function stringPropertyValues(properties?: Record<string, string | boolean>): Set<string> {
  return new Set(Object.values(properties ?? {}).flatMap((v) => (String(v) === v ? [v] : [])));
}

export function layerToDescendants(
  children: readonly Layer[],
  deduped?: ReadonlyMap<string, readonly InstanceDescendant[]>,
): InstanceDescendant[] {
  const out: InstanceDescendant[] = [];

  const visit = (nodes: readonly Layer[], prefix: string) => {
    const seen = new Map<string, number>();

    for (const child of nodes) {
      const count = (seen.get(child.name) ?? 0) + 1;
      seen.set(child.name, count);
      const segment = count > 1 ? `${child.name}#${count}` : child.name;
      const path = prefix ? `${prefix} / ${segment}` : segment;

      out.push({
        path,
        name: child.name,
        visible: child.visible,
        opacity: child.opacity,
        fills: child.fills,
        strokes: child.strokes,
        text: child.text,
      });

      if (child.children) {
        visit(child.children, path);
      } else {
        const nested = deduped?.get(child.id);

        if (nested) {
          for (const d of nested) out.push({ ...d, path: `${path} / ${d.path}` });
        }
      }
    }
  };

  visit(children, "");

  return out;
}

const paintEqual = (a: string | PaintSummary[] | undefined, b: string | PaintSummary[] | undefined) => {
  if (a === b) return true;

  if (!Array.isArray(a) || !Array.isArray(b)) return false;

  return stableJson(a) === stableJson(b);
};

export function diffInstanceDescendants(
  baseline: readonly InstanceDescendant[],
  candidate: readonly InstanceDescendant[],
  properties?: Record<string, string | boolean>,
) {
  const byPath = new Map(baseline.map((d) => [d.path, d]));
  const propValues = stringPropertyValues(properties);
  const textOverrides: TextOverride[] = [];
  const styleDiffs: StyleDiff[] = [];

  for (const node of candidate) {
    const base = byPath.get(node.path);

    if (node.text !== undefined && node.visible !== false && node.text !== base?.text && !propValues.has(node.text)) {
      textOverrides.push({ name: node.name, text: node.text });
    }

    if (!base) continue;
    const diff: StyleDiff = { path: node.path };
    let changed = false;

    if (node.visible !== base.visible && node.visible === false) {
      diff.visible = false;
      changed = true;
    }

    if (node.opacity !== base.opacity) {
      diff.opacity = node.opacity ?? 1;
      changed = true;
    }

    if (!paintEqual(node.fills, base.fills)) {
      diff.fills = node.fills;
      changed = true;
    }

    if (!paintEqual(node.strokes, base.strokes)) {
      diff.strokes = node.strokes;
      changed = true;
    }

    if (changed) styleDiffs.push(diff);
  }

  return {
    textOverrides: textOverrides.length ? textOverrides : undefined,
    styleDiffs: styleDiffs.length ? styleDiffs : undefined,
  };
}

function compactFlag(budget: number) {
  return budget < DEFAULT_COMPACT_BUDGET_BYTES && budget % 1024 === 0 ? `--budget-kib ${budget / 1024}` : "--compact";
}

function sectionPage(
  sections: SectionPlanEntry[],
  offset: number,
  budget: number,
  colorProfile?: ColorProfile,
): CompactInspect {
  if (offset >= sections.length && offset > 0)
    throw new Error("Section offset is past the end. Run inspect again without --offset.");

  const page: SectionPlanEntry[] = [];

  const plan: CompactInspect = {
    colorProfile,
    degraded: "section-plan",
    sections: page,
    note:
      sections.length > 1
        ? `Inspect a section with \`figdriver inspect --node <id> ${compactFlag(budget)}\`. Continue this list with --offset <nextOffset> if present.`
        : "Narrow with `figdriver find` or omit --compact and --budget-kib for full details.",
    nextOffset: sections.length,
  };

  let remaining = budget - byteSize(plan);

  for (let i = offset; i < sections.length; i++) {
    let entry = sections[i];
    let bytes = utf8Bytes(JSON.stringify(entry)) + Number(page.length > 0);

    if (bytes > remaining && page.length) break;

    if (bytes > remaining) {
      entry = { ...entry, name: "…" };
      bytes = utf8Bytes(JSON.stringify(entry));

      if (bytes > remaining) throw new Error("Section id exceeds the compact budget. Narrow the target with find.");
    }

    page.push(entry);
    remaining -= bytes;
  }

  const next = offset + page.length;
  plan.nextOffset = next < sections.length ? next : undefined;

  return plan;
}

export function compactInspect(
  layers: Layer[],
  opts: { colorProfile?: ColorProfile; budgetBytes?: number; offset?: number } = {},
): CompactInspect {
  const budget = opts.budgetBytes ?? DEFAULT_COMPACT_BUDGET_BYTES;

  if (opts.offset) return sectionPage(sectionPlanOf(layers), opts.offset, budget, opts.colorProfile);

  const counts = new Map<string, { ref: StyleRef; count: number }>();

  for (const layer of layers) collectStyles(layer, counts);
  const { ids, styles } = assignStyleIds(counts);
  const dedupedNodes = ids.size ? layers.map((layer) => replaceStyles(layer, ids)) : layers;
  const hasStyles = Object.keys(styles).length > 0;

  const full: CompactInspect = {
    colorProfile: opts.colorProfile,
    styles: hasStyles ? styles : undefined,
    nodes: dedupedNodes,
  };

  const fullBytes = byteSize(full);

  if (fullBytes <= budget) return full;

  const sections = sectionPlanOf(layers);

  if (fullBytes > budget * 2 && sections.length > 1) return sectionPage(sections, 0, budget, opts.colorProfile);
  const kb = (fullBytes / 1024).toFixed(1);
  const budgetKb = (budget / 1024).toFixed(0);
  const stripped = layers.map(stripAppearance);

  const layoutOnly: CompactInspect = {
    colorProfile: opts.colorProfile,
    degraded: "layout-only",
    note: `Full output was ${kb} KiB (over ${budgetKb} KiB compact budget). Appearance omitted. Inspect a child with \`figdriver inspect --node <id> ${compactFlag(budget)}\` for colors and styles.`,
    nodes: stripped,
  };

  if (byteSize(layoutOnly) <= budget) return layoutOnly;

  return sectionPage(sections, 0, budget, opts.colorProfile);
}
