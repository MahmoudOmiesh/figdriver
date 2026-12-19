import { isDeepStrictEqual } from "node:util";
import { textEdit, propertyEdits } from "../src/core/edit";
import type { EditAction, EditedLayer, Layer } from "../src/core/protocol";
import { textSpan } from "../src/core/snapshot";
import { compareLayers, indexLayers } from "./changes";
import type { EditVerification } from "./result";
import { Problem } from "./shared";

function recolor(paints: Layer["fills"], color: string) {
  if (!Array.isArray(paints) || paints.length !== 1 || !("color" in paints[0]) || paints[0].variable)
    throw new Problem("Cannot confirm a single unbound fill in the baseline.");
  paints[0].color = color + paints[0].color.slice(7);
}

function updateLabel(label: Layer, actual: Layer | undefined, value: string, stable: boolean, replace?: string) {
  const before = label.text;

  if (before === undefined) throw new Problem("The original label is missing from the snapshot.");

  if (value === before) return;
  const [start, end] = textSpan(before, { replace });
  const delta = value.length - before.length;
  label.text = value;

  if (label.autoRename && actual?.autoRename) label.name = actual.name;

  if (!before && label.runs?.length === 0 && actual?.runs?.length === 1) {
    const [run] = actual.runs;

    if (
      run.link === undefined &&
      run.decoration === undefined &&
      run.start === 0 &&
      run.end === value.length &&
      (!label.font || isDeepStrictEqual(run.font, label.font)) &&
      (!Array.isArray(label.fills) || isDeepStrictEqual(run.fills, label.fills)) &&
      run.style === label.textStyle
    )
      label.runs = actual.runs;
  }

  function shifted(from: number, to: number): [number, number] | undefined {
    if (to <= start) return [from, to];

    if (from >= end) return [from + delta, to + delta];
    const left = from <= start ? from : end + delta;
    const right = Math.max(end, to) + delta;

    if (right > left) return [left, right];
  }

  if (before && label.runs) {
    label.runs = label.runs.flatMap((run) => {
      const range = shifted(run.start, run.end);

      return range ? [{ ...run, start: range[0], end: range[1] }] : [];
    });
  }

  if (Array.isArray(label.textStyle)) {
    label.textStyle = label.textStyle.flatMap(([from, to, style]) => {
      const range = shifted(from, to);

      return range ? [[...range, style] as const] : [];
    });
  }

  const oldSize = label.size;
  const { size, at } = actual ?? {};

  if (stable || !size || !oldSize || isDeepStrictEqual(oldSize, size)) return;

  if (label.textAutoResize === "NONE" || label.textAutoResize === "TRUNCATE") return;

  if (label.textAutoResize === "HEIGHT" && oldSize[0] !== size[0]) return;

  if (label.at && at && label.positioning === "AUTO") {
    const aligned = label.at.every((original, i) => {
      const shift = at[i] - original;
      const resize = oldSize[i] - size[i];

      return [0, resize / 2, resize].some((x) => Math.abs(shift - x) < 0.02);
    });

    if (aligned) label.at = at;
  }

  label.size = size;
}

type Index = ReturnType<typeof indexLayers>;

function allowReflow(original: Index, expected: Index, actual: Index) {
  const moved = new Set<string>();
  const resized = new Set<string>();

  for (const { layer } of [...expected.values()].reverse()) {
    const { id, layout, children, size } = layer;
    const was = original.get(id)?.layer;

    if (layer.text !== was?.text && !isDeepStrictEqual(size, was?.size)) resized.add(id);

    if (!layout || !children) continue;

    const growth = [0, 0];
    const shrink = [0, 0];

    for (const child of children) {
      if (!resized.has(child.id) || child.positioning === "ABSOLUTE" || !child.size) continue;
      const before = original.get(child.id)?.layer.size;

      if (!before) continue;

      for (const axis of [0, 1]) {
        const change = child.size[axis] - before[axis];
        const limit = change > 0 ? growth : shrink;
        const along = layout.mode === (axis === 0 ? "HORIZONTAL" : "VERTICAL");
        limit[axis] = along ? limit[axis] + Math.abs(change) : Math.max(limit[axis], Math.abs(change));
      }
    }

    if (!growth.some(Boolean) && !shrink.some(Boolean)) continue;

    for (const child of children) {
      const at = actual.get(child.id)?.layer.at;

      if (child.positioning === "ABSOLUTE" || !child.at || !at || isDeepStrictEqual(child.at, at)) continue;

      if (child.at.every((v, i) => Math.abs(v - at[i]) <= growth[i] + shrink[i] + 0.02)) {
        child.at = at;
        moved.add(child.id);
      }
    }

    const next = actual.get(id)?.layer.size;

    if (!size || !next || isDeepStrictEqual(size, next)) continue;

    if (size.every((v, i) => next[i] >= v - shrink[i] - 0.02 && next[i] <= v + growth[i] + 0.02)) {
      layer.size = next;
      moved.add(id);
      resized.add(id);
    }
  }

  return moved;
}

export function verifyEdits(
  before: Layer,
  after: Layer,
  actions: EditAction[],
  edits: EditedLayer[],
  stable = false,
): EditVerification {
  const expected = structuredClone(before);
  const nodes = indexLayers(expected);
  const actual = indexLayers(after);

  if (!edits.length || edits.length !== actions.length || before.type !== "PAGE")
    throw new Problem("Incomplete edit report.");

  for (const [index, action] of actions.entries()) {
    const edit = edits[index];
    const node = nodes.get(edit.node)?.layer;
    const target = nodes.get(edit.target)?.layer;

    if (!node || !target || edit.page.id !== before.id) throw new Problem("Edit target is outside the inspected page.");

    if (action.kind === "fill") {
      recolor(node.fills, action.color);

      for (const run of node.runs ?? []) recolor(run.fills, action.color);
      continue;
    }

    if (action.kind === "text") {
      if (node.text === undefined) throw new Problem("Missing text in the original snapshot.");

      if (action.expect !== undefined && node.text !== action.expect && node.text === textEdit(action.expect, action))
        continue;
      const value = textEdit(node.text, action);

      if (target !== node) {
        const key = node.references?.characters;

        if (!key || !target.properties || target.properties[key] !== node.text)
          throw new Problem("Cannot confirm the original property binding.");
        target.properties[key] = value;
      }

      updateLabel(node, actual.get(node.id)?.layer, value, stable, action.replace);
      continue;
    }

    if (!target.properties) throw new Problem("Missing instance properties in the original snapshot.");

    const props = Object.fromEntries(
      Object.entries(target.properties).map(([key, value]) => [
        key,
        { type: value === true || value === false ? "BOOLEAN" : "TEXT", value },
      ]),
    );

    const updates = propertyEdits(props, action.assignments);

    for (const { field, after: value } of updates) {
      target.properties[field] = value;

      function updateChildren(parent: Layer) {
        for (const child of parent.children ?? []) {
          if (child.references?.characters === field && value !== true && value !== false)
            updateLabel(child, actual.get(child.id)?.layer, value, stable);

          if (child.references?.visible === field) child.visible = value ? undefined : false;

          if (child.type !== "INSTANCE") updateChildren(child);
        }
      }

      updateChildren(target);
    }
  }

  const reflowed = stable ? new Set<string>() : allowReflow(indexLayers(before), nodes, actual);
  const { changes } = compareLayers(before, after);
  const { changes: unexpected } = compareLayers(expected, after);
  const limit = 50;
  const unexpectedIds = new Set(unexpected.map((c) => c.id));
  const reflow = changes.filter((c) => reflowed.has(c.id) && !unexpectedIds.has(c.id));

  return {
    page: before.id,
    checked: nodes.size,
    changes: changes.slice(0, limit),
    total: changes.length,
    unexpected: unexpected.slice(0, limit),
    unexpectedCount: unexpected.length,
    reflow: reflow.slice(0, limit),
    reflowCount: reflow.length,
    truncated: changes.length > limit || unexpected.length > limit || reflow.length > limit,
  };
}
