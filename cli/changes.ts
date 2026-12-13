import { isDeepStrictEqual } from "node:util";
import type { Layer } from "../src/core/protocol";
import type { LayerChange } from "./result";
import { Problem } from "./shared";

type Entry = { layer: Layer; parent?: string; scopes: readonly string[] };

export function indexLayers(root: Layer, expected?: ReadonlySet<string>) {
  const nodes = new Map<string, Entry>();

  function visit(layer: Layer, parent?: Entry) {
    if (!layer?.id || !layer.type || layer.name == null) throw new Problem("Invalid layer in snapshot.");

    if (nodes.has(layer.id)) throw new Problem(`Duplicate layer id ${layer.id} in snapshot.`);

    if (layer.childCount || (layer.children !== undefined && !Array.isArray(layer.children)))
      throw new Problem(`Incomplete snapshot at ${layer.id}. Capture it again.`);

    const scopes = parent?.scopes ?? [];

    const entry = {
      layer,
      parent: parent?.layer.id,
      scopes: expected?.has(layer.id) ? [...scopes, layer.id] : scopes,
    };

    nodes.set(layer.id, entry);

    for (const child of layer.children ?? []) visit(child, entry);
  }

  visit(root);

  return nodes;
}

function previousSiblings(nodes: Map<string, Entry>, other: Map<string, Entry>) {
  const previous = new Map<string, string>();

  for (const { layer } of nodes.values()) {
    let last = "";

    for (const child of layer.children ?? []) {
      if (other.get(child.id)?.parent !== layer.id) continue;
      previous.set(child.id, last);
      last = child.id;
    }
  }

  return previous;
}

function previews(a: Layer, b: Layer, fields: string[]) {
  const values: NonNullable<LayerChange["values"]> = [];

  if (fields.includes("text")) {
    const before = a.text ?? "";
    const after = b.text ?? "";
    const limit = 140;
    values.push({
      field: "text",
      before: before.slice(0, limit),
      after: after.slice(0, limit),
      truncated: before.length > limit || after.length > limit || undefined,
    });
  }

  for (const field of ["at", "size"] as const) {
    if (fields.includes(field)) values.push({ field, before: a[field] ?? null, after: b[field] ?? null });
  }

  return values.length ? values : undefined;
}

const layoutFields = new Set([
  "at",
  "size",
  "parentId",
  "positioning",
  "parent",
  "order",
  "layout",
  "rotation",
  "constraints",
  "sizing",
  "bounds",
  "clipsContent",
]);

type LayerFields = Record<string, Layer[keyof Layer]>;

function changedFields(left: LayerFields, right: LayerFields) {
  const fields: string[] = [];

  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (key !== "children" && !isDeepStrictEqual(left[key], right[key])) fields.push(key);
  }

  return fields;
}

export function compareLayers(before: Layer, after: Layer, only?: string[]) {
  const unchanged = new Set(only);
  const old = indexLayers(before, unchanged);
  const current = indexLayers(after, unchanged);

  if (before.id !== after.id) throw new Problem("The snapshot and current roots differ.");

  for (const id of unchanged)
    if (!old.has(id))
      throw new Problem(`Layer ${id} is outside the snapshot. Check --only and quote IDs containing semicolons.`);

  const oldOrder = previousSiblings(old, current);
  const newOrder = previousSiblings(current, old);
  const changes: LayerChange[] = [];
  const unexpected: string[] = [];
  const layout: string[] = [];

  for (const id of new Set([...old.keys(), ...current.keys()])) {
    const a = old.get(id);
    const b = current.get(id);
    const fields = a && b ? changedFields(a.layer, b.layer) : [];

    if (a && b) {
      if (a.parent !== b.parent) fields.unshift("parent");
      else if (oldOrder.get(id) !== newOrder.get(id)) fields.unshift("order");

      if (!fields.length) continue;
    }

    const layer = b?.layer ?? a!.layer;
    const kind = !a ? "added" : !b ? "removed" : "changed";
    changes.push({
      id,
      name: layer.name,
      type: layer.type,
      kind,
      fields,
      values: a && b ? previews(a.layer, b.layer, fields) : undefined,
    });

    if (kind !== "changed" || fields.some((key) => layoutFields.has(key))) layout.push(id);

    if (!only) continue;
    let allowed = false;

    for (const scope of a?.scopes ?? b!.scopes) {
      if (!current.has(scope) || (b && !b.scopes.includes(scope))) continue;
      unchanged.delete(scope);
      allowed = true;
    }

    if (!allowed) unexpected.push(id);
  }

  return { changes, unexpected, layout, unchanged: [...unchanged] };
}
